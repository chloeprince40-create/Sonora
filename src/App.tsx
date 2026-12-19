import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Config,
  FormState,
  Job,
  ModelGroup,
  SetupProgress,
  Song,
  SongInput,
  StudioStatus,
  ToastItem,
} from './types';
import { SAMPLE_PRESETS, presetToForm } from './data';
import { checkCopyright } from './copyright';
import { processAudioUrl } from './audioProcess';
import {
  deriveTitle,
  loadActiveRecord,
  loadLibrary,
  saveActiveRecord,
  saveLibrary,
  slugify,
} from './lib';
import { deleteLocalAudio, getLocalAudio, putLocalAudio } from './localAudio';
import {
  checkStudioSupport,
  friendlyStudioError,
  generateLocalSong,
  inspectStudioCache,
  prepareStudio,
} from './studio';
import { CreateForm } from './components/CreateForm';
import { ActiveJobCard, EmptyState, SetupCard, ToastStack } from './components/JobCards';
import { PlayerBar } from './components/PlayerBar';
import { SongRow, SongTile } from './components/SongCard';
import {
  ArrowRightIcon,
  LibraryIcon,
  LogoMark,
  PenIcon,
  PlusIcon,
  SparklesIcon,
} from './components/Icons';

type View = 'create' | 'library';

const DEFAULT_CONFIG: Config = {
  lengths: [90, 180],
  minSeconds: 90,
  maxSeconds: 180,
  minSongSeconds: 61,
  generationLimitSeconds: 300,
  cloudEnabled: true,
};

const BLANK_FORM: FormState = {
  title: '',
  style: '',
  lyrics: '',
  instrumental: false,
  seconds: 90,
  language: 'auto',
};

function nearestLength(seconds: number, lengths: number[]): number {
  return lengths.reduce(
    (best, value) => (Math.abs(value - seconds) < Math.abs(best - seconds) ? value : best),
    lengths[0],
  );
}

function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  } catch {
    // Fall through to the timestamp id.
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function App() {
  const [view, setView] = useState<View>('create');
  const [songs, setSongs] = useState<Song[]>(() => loadLibrary());
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try {
      return localStorage.getItem('sonora-model') || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [modelGroups, setModelGroups] = useState<ModelGroup[]>([]);
  const [droppedModels, setDroppedModels] = useState<{ name: string; reason: string }[]>([]);
  const [form, setForm] = useState<FormState>(() => presetToForm(SAMPLE_PRESETS[0]));
  const [sampleIndex, setSampleIndex] = useState(0);
  const [config, setConfig] = useState<Config | null>(null);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [localJob, setLocalJob] = useState<Job | null>(null);
  const [pendingInput, setPendingInput] = useState<SongInput | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [studio, setStudio] = useState<StudioStatus>({ state: 'checking' });
  const [setupProgress, setSetupProgress] = useState<SetupProgress | null>(null);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [setupNote, setSetupNote] = useState<string | null>(null);

  const [currentId, setCurrentId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [progress, setProgress] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [muted, setMuted] = useState(false);

  const audioRef = useRef<HTMLAudioElement>(null);
  const pollTimerRef = useRef<number | null>(null);
  const autoplayRef = useRef(false);
  const lastAudioErrorRef = useRef<string | null>(null);
  const localAbortRef = useRef<AbortController | null>(null);
  const studioRef = useRef<StudioStatus>(studio);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  const currentSong = useMemo(
    () => songs.find((song) => song.id === currentId) ?? null,
    [songs, currentId],
  );

  const updateStudio = useCallback((next: StudioStatus) => {
    studioRef.current = next;
    setStudio(next);
  }, []);

  const setBusyBoth = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  }, []);

  const showToast = useCallback((message: string, kind: ToastItem['kind'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((previous) => [...previous.slice(-2), { id, kind, message }]);
    window.setTimeout(
      () => {
        setToasts((previous) => previous.filter((toast) => toast.id !== id));
      },
      kind === 'error' ? 8000 : 4500,
    );
  }, []);

  function dismissToast(id: string) {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }

  function stopPolling() {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }

  function finishWithSong(job: Job) {
    const song = job.song;
    if (!song) return;
    setSongs((previous) => [song, ...previous.filter((item) => item.id !== song.id)].slice(0, 40));
    autoplayRef.current = true;
    setCurrentId(song.id);
    setActiveJob(null);
    setLocalJob(null);
    setPendingInput(null);
    setSetupNeeded(false);
    setSetupNote(null);
    setSetupProgress(null);
    setBusyBoth(false);
    saveActiveRecord(null);
    showToast(`“${song.title}” is ready`, 'success');
    if (song.fallbackFrom) {
      showToast(`Your chosen model was unavailable; made with ${song.host || 'another server'} instead.`, 'info');
    }

    // Post-process in the browser: trim silence, normalise loudness, limit.
    // Local songs are rendered as WAV; cloud songs keep their original format
    // (usually MP3) so the saved file matches what the studio returned.
    void (async () => {
      try {
        const url = song.downloadUrl || song.audioUrl;
        if (!url) return;
        let blob: Blob;
        let nextFileName = song.fileName;
        if (song.provider === 'local') {
          blob = await processAudioUrl(url);
          nextFileName = `${song.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'sonora-song'}.wav`;
        } else {
          const response = await fetch(url, { cache: 'no-store' });
          if (!response.ok) throw new Error('audio fetch failed');
          blob = await response.blob();
          const type = (blob.type || '').toLowerCase();
          let ext = 'mp3';
          if (type.includes('wav')) ext = 'wav';
          else if (type.includes('mpeg') || type.includes('mp3')) ext = 'mp3';
          else if (song.fileName && /\.(wav|mp3)$/i.test(song.fileName)) {
            ext = song.fileName.toLowerCase().endsWith('.wav') ? 'wav' : 'mp3';
          }
          if (!nextFileName || !/\.(wav|mp3)$/i.test(nextFileName)) {
            nextFileName = `${(song.title || 'sonora-song').replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'sonora-song'}.${ext}`;
          } else {
            // keep the API's own fileName (with its extension) when present
            nextFileName = song.fileName;
          }
        }
        if (!mountedRef.current) return;
        await putLocalAudio(song.id, blob);
        if (!mountedRef.current) return;
        const objectUrl = URL.createObjectURL(blob);
        setSongs((previous) =>
          previous.map((item) =>
            item.id === song.id
              ? { ...item, audioUrl: objectUrl, downloadUrl: objectUrl, fileName: nextFileName || item.fileName }
              : item,
          ),
        );
      } catch (error) {
        console.warn('audio post-processing failed', error);
      }
    })();
  }

  /* ---------------------------------------------------------------- */
  /*  Cloud fast lane (free public studios, no account)               */
  /* ---------------------------------------------------------------- */

  function pollCloudJob(jobId: string, deadline: number): Promise<{ job?: Job; error?: string }> {
    return new Promise((resolve) => {
      let misses = 0;
      let settled = false;
      const finish = (result: { job?: Job; error?: string }) => {
        if (settled) return;
        settled = true;
        stopPolling();
        resolve(result);
      };

      const tick = async () => {
        if (!mountedRef.current) {
          finish({ error: 'The page was closed.' });
          return;
        }
        if (Date.now() > deadline) {
          finish({ error: 'The free cloud studio took too long to answer.' });
          return;
        }
        try {
          const response = await fetch(`/api/jobs/${jobId}`, { cache: 'no-store' });
          if (response.status === 404) {
            finish({ error: 'This cloud song is no longer in the studio.' });
            return;
          }
          if (!response.ok) throw new Error('Request failed');
          const job = (await response.json()) as Job;
          misses = 0;
          setActiveJob(job);

          if (job.status === 'succeeded' && job.song) {
            finish({ job });
            return;
          }
          if (job.status === 'failed') {
            finish({ job, error: job.error || 'The free cloud studio could not finish this song.' });
            return;
          }
          pollTimerRef.current = window.setTimeout(tick, 1400);
        } catch {
          misses += 1;
          if (misses >= 6) {
            finish({ error: 'Lost contact with the cloud studio.' });
            return;
          }
          pollTimerRef.current = window.setTimeout(tick, 2000);
        }
      };

      void tick();
    });
  }

  async function runCloudFastLane(input: SongInput, deadline: number): Promise<{ job?: Job; error?: string }> {
    try {
      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: input.title.trim(),
          style: input.style.trim(),
          lyrics: input.instrumental ? '' : input.lyrics.trim(),
          instrumental: input.instrumental,
          seconds: input.seconds,
          language: input.language || 'auto',
          model: selectedModel,
        }),
      });
      const data = (await response.json().catch(() => null)) as (Job & { error?: string }) | null;
      if (!response.ok || !data || typeof data.id !== 'string') {
        return { error: data?.error || 'The free cloud studio could not start this song.' };
      }
      setActiveJob(data);
      return await pollCloudJob(data.id, deadline);
    } catch {
      return { error: 'The free cloud studio could not be reached.' };
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Local unlimited studio (ACE-Step 1.5 XL Turbo in this browser)  */
  /* ---------------------------------------------------------------- */

  async function generateLocal(input: SongInput, deadline: number) {
    const limitSeconds = config?.generationLimitSeconds ?? DEFAULT_CONFIG.generationLimitSeconds;
    setActiveJob(null);
    setSetupNeeded(false);
    setSetupNote(null);
    setBusyBoth(true);

    const jobId = `local-${Date.now()}`;
    const startedAt = Date.now();
    setLocalJob({
      id: jobId,
      provider: 'local',
      status: 'processing',
      progress: 2,
      error: null,
      song: null,
      createdAt: startedAt,
    });

    const controller = new AbortController();
    localAbortRef.current = controller;
    let timedOut = false;
    const remaining = Math.max(1000, deadline - Date.now());
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, remaining);

    try {
      const result = await generateLocalSong(input, controller.signal, (update) => {
        setLocalJob((previous) =>
          previous && previous.id === jobId
            ? { ...previous, progress: Math.max(previous.progress, Math.min(98, update.percent)) }
            : previous,
        );
      });

      // The over-one-minute rule is enforced here as well as in the engine.
      if (!(result.durationSeconds > 60)) {
        throw new Error('The studio returned a clip shorter than one minute. It was not kept.');
      }
      if (Date.now() - startedAt > limitSeconds * 1000) {
        throw new Error(`This song took longer than ${Math.round(limitSeconds / 60)} minutes. It was not kept.`);
      }

      const title = input.title.trim() || deriveTitle(input.lyrics, input.instrumental);
      const songId = newId();
      const fileName = `${slugify(title)}.wav`;
      try {
        await putLocalAudio(songId, result.wav);
      } catch {
        // The song still plays and downloads for this session.
        showToast('This browser could not save the song for later. Download it now to keep it.', 'info');
      }
      const url = URL.createObjectURL(result.wav);
      const song: Song = {
        id: songId,
        title,
        style: input.style.trim(),
        lyrics: input.instrumental ? '' : input.lyrics.trim(),
        instrumental: input.instrumental,
        seconds: Math.round(result.durationSeconds),
        createdAt: Date.now(),
        audioUrl: url,
        downloadUrl: url,
        fileName,
        provider: 'local',
      };
      finishWithSong({
        id: jobId,
        provider: 'local',
        status: 'succeeded',
        progress: 100,
        error: null,
        song,
        createdAt: song.createdAt,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      let message: string;
      if (timedOut) {
        message = `This song reached the ${Math.round(limitSeconds / 60)}-minute limit and was stopped. Try 1:30, close other tabs, or use a computer with a stronger graphics chip.`;
      } else if (aborted) {
        message = 'The song was stopped.';
      } else {
        message = friendlyStudioError(error);
      }
      setLocalJob({
        id: jobId,
        provider: 'local',
        status: 'failed',
        progress: 0,
        error: message,
        song: null,
        createdAt: Date.now(),
      });
      setBusyBoth(false);
      showToast(message, 'error');
    } finally {
      window.clearTimeout(timer);
      localAbortRef.current = null;
    }
  }

  async function fallBackToLocal(input: SongInput, cloudError: string, deadline: number) {
    const current = studioRef.current;
    if (current.state === 'unsupported') {
      const message =
        cloudError || 'All free studios are busy right now. Try again in a minute, or pick another model.';
      setActiveJob({
        id: 'cloud-unavailable',
        provider: 'cloud',
        status: 'failed',
        progress: 0,
        error: message,
        song: null,
        createdAt: Date.now(),
      });
      setBusyBoth(false);
      showToast(message, 'error');
      return;
    }

    const remaining = deadline - Date.now();
    if (current.state === 'ready' && remaining > 8000) {
      await generateLocal(input, deadline);
      return;
    }

    // The local studio needs its one-time setup. Ask before downloading 5.6 GB.
    setActiveJob(null);
    setSetupNote(cloudError);
    setSetupNeeded(true);
    setPendingInput(input);
    setBusyBoth(false);
  }

  async function generateSong(input: SongInput) {
    if (busyRef.current) return;
    setFormError(null);

    if (!input.style.trim()) {
      setFormError('Add a style prompt so the studio knows how the song should sound.');
      return;
    }
    if (!input.instrumental && !input.lyrics.trim()) {
      setFormError('Add your lyrics, or turn on Instrumental to make a song without vocals.');
      return;
    }

    const cfg = config ?? DEFAULT_CONFIG;
    const seconds = input.seconds < 105 ? cfg.minSeconds : cfg.maxSeconds;
    if (!(seconds > 60)) {
      setFormError('Songs must be longer than one minute.');
      return;
    }
    const safety = checkCopyright(input.style, input.lyrics, input.instrumental);
    if (!safety.ok) {
      setFormError(safety.message || 'Please use your own words and lyrics.');
      return;
    }
    const safeStyle = safety.rewrittenStyle ?? input.style;
    if (safety.styleChanged) {
      showToast('Artist name changed to plain style words.', 'info');
    }
    const cleanInput: SongInput = { ...input, style: safeStyle, seconds };

    setBusyBoth(true);
    setActiveJob(null);
    setLocalJob(null);
    setSetupNeeded(false);
    setSetupNote(null);
    setPendingInput(cleanInput);
    const deadline = Date.now() + cfg.generationLimitSeconds * 1000;

    // 1. Free cloud fast lane. No account and no key.
    let cloudError = '';
    if (cfg.cloudEnabled) {
      const cloud = await runCloudFastLane(cleanInput, deadline);
      if (!mountedRef.current) return;
      if (cloud.job?.status === 'succeeded' && cloud.job.song) {
        finishWithSong(cloud.job);
        return;
      }
      cloudError = cloud.error || 'The free cloud studios are not available right now.';
    }

    // 2. Automatic fallback to the unlimited local studio.
    await fallBackToLocal(cleanInput, cloudError, deadline);
  }

  async function setUpAndCreate() {
    if (busyRef.current || !pendingInput) return;
    const input = pendingInput;
    const limitMs = (config?.generationLimitSeconds ?? DEFAULT_CONFIG.generationLimitSeconds) * 1000;
    const previousState = studioRef.current.state;

    setBusyBoth(true);
    setSetupNeeded(false);
    setSetupNote(null);
    setFormError(null);
    setActiveJob(null);
    updateStudio({ state: 'preparing' });
    setSetupProgress({
      percent: 1,
      title: 'Preparing the local studio',
      detail: 'The engine downloads once (about 5.6 GB), then stays in this browser.',
    });
    const jobId = `setup-${Date.now()}`;
    setLocalJob({
      id: jobId,
      provider: 'local',
      status: 'processing',
      progress: 1,
      error: null,
      song: null,
      createdAt: Date.now(),
    });

    const controller = new AbortController();
    localAbortRef.current = controller;
    try {
      await prepareStudio(controller.signal, (update) => {
        setSetupProgress(update);
        setLocalJob((previous) =>
          previous && previous.id === jobId
            ? { ...previous, progress: Math.max(previous.progress, Math.min(99, update.percent)) }
            : previous,
        );
      });
      if (!mountedRef.current) return;
      setSetupProgress(null);
      setLocalJob(null);
      updateStudio({ state: 'ready' });
      // The 5-minute song limit starts when generation starts, after the
      // one-time setup has finished.
      await generateLocal(input, Date.now() + limitMs);
    } catch (error) {
      if (!mountedRef.current) return;
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      const message = aborted ? 'Setup was stopped. The parts already downloaded stay saved.' : friendlyStudioError(error);
      setSetupProgress(null);
      setLocalJob(null);
      updateStudio({ state: previousState === 'ready' ? 'ready' : 'needs-setup' });
      setSetupNeeded(true);
      setSetupNote(message);
      setBusyBoth(false);
      if (aborted) showToast(message, 'info');
      else showToast(message, 'error');
    } finally {
      localAbortRef.current = null;
    }
  }

  function cancelLocalWork() {
    localAbortRef.current?.abort();
  }

  /* ---------------------------------------------------------------- */
  /*  Lifecycle: config, library audio, studio check, resume cloud job */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    mountedRef.current = true;

    fetch('/api/config')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: Config | null) => {
        if (mountedRef.current && data) {
          setConfig({
            ...DEFAULT_CONFIG,
            ...data,
            lengths: Array.isArray(data.lengths) && data.lengths.length ? data.lengths : DEFAULT_CONFIG.lengths,
          });
        }
      })
      .catch(() => {
        // The form still works with the default rules if config fails.
      });

    fetch('/api/models')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: any) => {
        if (!mountedRef.current || !data) return;
        if (Array.isArray(data)) {
          setModelGroups(data);
        } else if (Array.isArray(data.models)) {
          setModelGroups(data.models);
          if (Array.isArray(data.dropped)) setDroppedModels(data.dropped);
        }
      })
      .catch(() => {
        // The picker falls back to Auto.
      });

    // Re-attach audio for songs whose processed audio is cached locally.
    (async () => {
      const cachedSongs = loadLibrary();
      if (!cachedSongs.length) return;
      const updates = new Map<string, string>();
      const missing: string[] = [];
      for (const song of cachedSongs) {
        try {
          const blob = await getLocalAudio(song.id);
          if (blob) updates.set(song.id, URL.createObjectURL(blob));
          else if (song.provider === 'local') missing.push(song.id);
        } catch {
          if (song.provider === 'local') missing.push(song.id);
        }
      }
      if (!mountedRef.current) return;
      if (updates.size || missing.length) {
        setSongs((previous) =>
          previous
            .filter((song) => !missing.includes(song.id))
            .map((song) => {
              const url = updates.get(song.id);
              return url ? { ...song, audioUrl: url, downloadUrl: url } : song;
            }),
        );
      }
    })();

    // Check whether the unlimited local studio can run here and is cached.
    (async () => {
      try {
        const support = await checkStudioSupport();
        if (!mountedRef.current) return;
        if (support.state !== 'needs-setup') {
          updateStudio(support);
          return;
        }
        const cache = await inspectStudioCache();
        if (!mountedRef.current) return;
        updateStudio(cache.ready ? { state: 'ready' } : { state: 'needs-setup' });
      } catch {
        if (mountedRef.current) updateStudio({ state: 'needs-setup' });
      }
    })();

    // Resume a cloud song that was being made before a refresh.
    const saved = loadActiveRecord();
    if (saved) {
      setPendingInput(saved.input);
      (async () => {
        try {
          const response = await fetch(`/api/jobs/${saved.jobId}`, { cache: 'no-store' });
          if (!mountedRef.current) return;
          if (response.status === 404) {
            saveActiveRecord(null);
            setPendingInput(null);
            return;
          }
          if (!response.ok) return;
          const job = (await response.json()) as Job;
          if (!mountedRef.current) return;
          if (job.status === 'succeeded' && job.song) {
            const song = job.song;
            setSongs((previous) => [song, ...previous.filter((item) => item.id !== song.id)].slice(0, 40));
            setActiveJob(null);
            setPendingInput(null);
            setBusyBoth(false);
            saveActiveRecord(null);
          } else if (job.status === 'processing') {
            setActiveJob(job);
            setBusyBoth(true);
            const deadline = Date.now() + (DEFAULT_CONFIG.generationLimitSeconds - 60) * 1000;
            const result = await pollCloudJob(job.id, deadline);
            if (!mountedRef.current) return;
            if (result.job?.status === 'succeeded' && result.job.song) {
              finishWithSong(result.job);
            } else {
              setBusyBoth(false);
              saveActiveRecord(null);
              setActiveJob(
                result.job ?? {
                  id: saved.jobId,
                  provider: 'cloud',
                  status: 'failed',
                  progress: 0,
                  error: result.error || 'The cloud song did not finish.',
                  song: null,
                  createdAt: Date.now(),
                },
              );
              setPendingInput(saved.input);
            }
          } else {
            setActiveJob(job);
            setBusyBoth(false);
            saveActiveRecord(null);
          }
        } catch {
          // Keep the form useful; the user can try again.
        }
      })();
    }

    return () => {
      mountedRef.current = false;
      stopPolling();
      localAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    saveLibrary(songs);
  }, [songs]);

  useEffect(() => {
    try {
      localStorage.setItem('sonora-model', selectedModel);
    } catch {
      // Ignore storage errors.
    }
  }, [selectedModel]);

  // Point the audio element at the selected song.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    lastAudioErrorRef.current = null;
    setCurrentTime(0);
    setProgress(0);

    if (!currentSong) {
      autoplayRef.current = false;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      setIsPlaying(false);
      setDuration(0);
      return;
    }

    const shouldAutoplay = autoplayRef.current;
    autoplayRef.current = false;
    audio.src = currentSong.audioUrl;
    audio.load();
    audio.volume = volume;
    audio.muted = muted;
    setDuration(currentSong.seconds);

    if (shouldAutoplay) {
      const playPromise = audio.play();
      if (playPromise) {
        playPromise
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      }
    } else {
      setIsPlaying(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSong?.id]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [volume, muted]);

  function neighborSong(step: 1 | -1): Song | null {
    if (!currentId || songs.length < 2) return null;
    const index = songs.findIndex((song) => song.id === currentId);
    if (index < 0) return null;
    return songs[(index + step + songs.length) % songs.length];
  }

  function playSong(song: Song) {
    if (song.id === currentId) {
      togglePlayback();
      return;
    }
    autoplayRef.current = true;
    setCurrentId(song.id);
  }

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio || !currentSong) return;
    if (audio.paused || audio.ended) {
      if (audio.ended) audio.currentTime = 0;
      const playPromise = audio.play();
      if (playPromise) {
        playPromise.catch(() => {
          setIsPlaying(false);
          showToast('Playback could not start. Press play once more.', 'error');
        });
      }
    } else {
      audio.pause();
    }
  }

  function playNeighbor(step: 1 | -1) {
    const next = neighborSong(step);
    if (!next) return;
    autoplayRef.current = true;
    setCurrentId(next.id);
  }

  function seek(ratio: number) {
    const audio = audioRef.current;
    if (!audio || !currentSong) return;
    const total = duration > 0 ? duration : currentSong.seconds;
    const target = Math.min(1, Math.max(0, ratio)) * total;
    if (!Number.isFinite(target)) return;
    try {
      audio.currentTime = target;
    } catch {
      // Seeking is available once the audio metadata loads.
    }
    setCurrentTime(target);
    setProgress(total > 0 ? target / total : 0);
  }

  function handleTimeUpdate() {
    const audio = audioRef.current;
    if (!audio) return;
    const time = audio.currentTime || 0;
    setCurrentTime(time);
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      setDuration(audio.duration);
      setProgress(Math.min(1, time / audio.duration));
    }
  }

  function handleLoadedMetadata() {
    const audio = audioRef.current;
    if (!audio) return;
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      setDuration(audio.duration);
    }
  }

  function handleEnded() {
    const next = neighborSong(-1);
    if (next) {
      autoplayRef.current = true;
      setCurrentId(next.id);
      return;
    }
    const audio = audioRef.current;
    setIsPlaying(false);
    setCurrentTime(0);
    setProgress(0);
    if (audio) {
      try {
        audio.currentTime = 0;
      } catch {
        // Ignore.
      }
    }
  }

  function handleAudioError() {
    const audio = audioRef.current;
    if (!audio || !audio.getAttribute('src') || !currentId) return;
    setIsPlaying(false);
    if (lastAudioErrorRef.current === currentId) return;
    lastAudioErrorRef.current = currentId;
    showToast(
      'This track could not play. Its audio may be missing from this browser. Make it again to bring it back.',
      'error',
    );
  }

  function changeVolume(value: number) {
    setVolume(value);
    if (value > 0) setMuted(false);
  }

  function handleFormChange(patch: Partial<FormState>) {
    setForm((previous) => ({ ...previous, ...patch }));
    if (formError) setFormError(null);
  }

  function handleSample() {
    const next = (sampleIndex + 1) % SAMPLE_PRESETS.length;
    setSampleIndex(next);
    setForm(presetToForm(SAMPLE_PRESETS[next]));
    setFormError(null);
  }

  function handleNewSong() {
    setForm({ ...BLANK_FORM });
    setFormError(null);
    setView('create');
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      document.getElementById('style-prompt')?.focus({ preventScroll: true });
    });
  }

  function handleSampleFromLibrary() {
    handleSample();
    setView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleReuse(song: Song) {
    const lengths = config?.lengths ?? DEFAULT_CONFIG.lengths;
    setForm({
      title: song.title,
      style: song.style,
      lyrics: song.lyrics || '',
      instrumental: song.instrumental,
      seconds: nearestLength(song.seconds, lengths),
      language: 'auto',
    });
    setFormError(null);
    setView('create');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast('Words and style loaded into the studio.', 'info');
  }

  function handleDelete(song: Song) {
    const remaining = songs.filter((item) => item.id !== song.id);
    if (song.id === currentId) {
      const index = songs.findIndex((item) => item.id === song.id);
      const next = remaining[Math.min(index, remaining.length - 1)] ?? null;
      autoplayRef.current = false;
      setCurrentId(next?.id ?? null);
    }
    setSongs(remaining);
    if (song.provider === 'local') {
      void deleteLocalAudio(song.id);
      if (song.audioUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(song.audioUrl);
        } catch {
          // Ignore.
        }
      }
    }
    showToast(`Removed “${song.title}” from your library.`, 'info');
  }

  function retryPending() {
    if (!pendingInput) return;
    setActiveJob(null);
    setLocalJob(null);
    setSetupNeeded(false);
    void generateSong(pendingInput);
  }

  function dismissFailed() {
    setActiveJob(null);
    setLocalJob(null);
    setPendingInput(null);
    setSetupNeeded(false);
    setSetupNote(null);
    saveActiveRecord(null);
  }

  function dismissSetup() {
    setSetupNeeded(false);
    setSetupNote(null);
    setPendingInput(null);
  }

  /* ---------------------------------------------------------------- */
  /*  Copy for the interface                                          */
  /* ---------------------------------------------------------------- */

  const studioReady = studio.state === 'ready';
  const studioUnsupported = studio.state === 'unsupported';
  const preparing = studio.state === 'preparing';

  const modeCopy = studioReady
    ? {
        pill: 'Local studio ready · unlimited songs',
        cardTitle: 'Local studio ready',
        cardText: 'Unlimited songs, made on this device. No key, no account.',
      }
    : preparing
      ? {
          pill: 'Preparing the local studio…',
          cardTitle: 'Preparing your studio',
          cardText: 'One-time engine download. Songs then run in this browser.',
        }
      : studioUnsupported
        ? {
            pill: 'Free cloud studio · no account',
            cardTitle: 'Cloud studio only',
            cardText: 'The local studio is for computers only. On this device, free cloud songs work with no account or key.',
          }
        : {
            pill: 'Free · no account · no key',
            cardTitle: 'Free song studio',
            cardText: 'Free cloud songs on any device, plus a computer-only local studio for unlimited songs. No sign-up, no key.',
          };

  const hasPlayer = currentSong !== null;
  const recentSongs = songs.slice(0, 6);
  const activeLocalJob = localJob && localJob.status === 'processing' ? localJob : null;
  const failedLocalJob = localJob && localJob.status === 'failed' ? localJob : null;

  return (
    <div className={`app ${hasPlayer ? 'has-player' : ''}`}>
      <aside className="sidebar">
        <button type="button" className="brand" onClick={() => setView('create')} aria-label="Sonora home">
          <LogoMark size={38} />
          <span className="brand__name">
            sonora<span>.</span>
          </span>
        </button>

        <button type="button" className="side-new" onClick={handleNewSong}>
          <PlusIcon size={18} />
          New song
        </button>

        <nav className="side-nav" aria-label="Main">
          <button
            type="button"
            className={`nav-item ${view === 'create' ? 'is-active' : ''}`}
            onClick={() => setView('create')}
            aria-current={view === 'create' ? 'page' : undefined}
          >
            <PenIcon size={18} />
            <span>Create</span>
          </button>
          <button
            type="button"
            className={`nav-item ${view === 'library' ? 'is-active' : ''}`}
            onClick={() => setView('library')}
            aria-current={view === 'library' ? 'page' : undefined}
          >
            <LibraryIcon size={18} />
            <span>My songs</span>
            {songs.length > 0 && <span className="nav-item__count">{songs.length}</span>}
          </button>
        </nav>

        <div className="side-spacer" />

        <div className="mode-card">
          <span className="mode-card__icon" aria-hidden="true">
            <SparklesIcon size={15} />
          </span>
          <div>
            <strong>{modeCopy.cardTitle}</strong>
            <p>{modeCopy.cardText}</p>
          </div>
        </div>
        <p className="side-foot">Made for the love of music.</p>
      </aside>

      <main className={`main ${view === 'library' ? 'main--library' : ''}`}>
        {view === 'create' ? (
          <>
            <section className="hero">
              <div className="hero__copy">
                <div className="hero__eyebrow">
                  <span className="hero__pill">
                    <SparklesIcon size={13} />
                    AI SONG STUDIO
                  </span>
                  <span className="hero__mode">
                    <span className="hero__dot" aria-hidden="true" />
                    {modeCopy.pill}
                  </span>
                </div>
                <h1>
                  Turn your words into a <em>song.</em>
                </h1>
                <p className="hero__lead">
                  Paste your lyrics, describe the sound, and let AI sing it. Free, with no account and no
                  key. Every song is over one minute and finished within five.
                </p>
              </div>

              <div className="hero__art" aria-hidden="true">
                <div className="hero__disc">
                  <span className="hero__disc-label" />
                </div>
                <div className="hero__sleeve">
                  <span className="hero__sleeve-top">SONORA — SINGLE</span>
                  <span className="hero__sleeve-letter">S</span>
                  <span className="hero__sleeve-caption">
                    your words,
                    <br />
                    <em>in song.</em>
                  </span>
                </div>
                <span className="hero__float hero__float--top">106 bpm</span>
                <span className="hero__float hero__float--bottom">side A</span>
              </div>
            </section>

            <div className="studio-grid">
              <CreateForm
                form={form}
                config={config}
                studio={studio}
                busy={busy}
                error={formError}
                models={modelGroups}
                droppedModels={droppedModels}
                selectedModel={selectedModel}
                onModelChange={setSelectedModel}
                onChange={handleFormChange}
                onSubmit={() => {
                  void generateSong(form);
                }}
                onSample={handleSample}
              />

              <aside className="queue" id="recent-panel" aria-label="Recent songs">
                <div className="queue__head">
                  <div>
                    <span className="eyebrow">02 — Listen</span>
                    <h2>Recent songs</h2>
                  </div>
                  {songs.length > 0 && (
                    <button type="button" className="text-btn text-btn--accent" onClick={() => setView('library')}>
                      View all
                      <ArrowRightIcon size={15} />
                    </button>
                  )}
                </div>

                <div className="queue__body">
                  {activeLocalJob && (
                    <ActiveJobCard
                      job={activeLocalJob}
                      canRetry={false}
                      onRetry={retryPending}
                      onDismiss={dismissFailed}
                      onCancel={cancelLocalWork}
                      cancelLabel={preparing ? 'Stop setup' : 'Stop song'}
                    />
                  )}

                  {!activeLocalJob && activeJob && activeJob.status !== 'succeeded' && (
                    <ActiveJobCard
                      job={activeJob}
                      canRetry={Boolean(pendingInput) && !busy}
                      onRetry={retryPending}
                      onDismiss={dismissFailed}
                    />
                  )}

                  {!activeLocalJob && failedLocalJob && !setupNeeded && (
                    <ActiveJobCard
                      job={failedLocalJob}
                      canRetry={Boolean(pendingInput) && !busy}
                      onRetry={retryPending}
                      onDismiss={dismissFailed}
                    />
                  )}

                  {setupNeeded && !busy && !activeLocalJob && (
                    <SetupCard
                      note={setupNote}
                      busy={busy}
                      onStart={() => {
                        void setUpAndCreate();
                      }}
                      onDismiss={dismissSetup}
                    />
                  )}

                  {songs.length === 0 && !activeJob && !activeLocalJob && !failedLocalJob && !setupNeeded && (
                    <EmptyState onSample={handleSample} compact />
                  )}

                  {recentSongs.map((song) => (
                    <SongRow
                      key={song.id}
                      song={song}
                      active={song.id === currentId}
                      playing={song.id === currentId && isPlaying}
                      onPlay={playSong}
                      onReuse={handleReuse}
                    />
                  ))}
                </div>

                {songs.length > recentSongs.length && (
                  <button type="button" className="queue__more" onClick={() => setView('library')}>
                    See all {songs.length} songs
                    <ArrowRightIcon size={15} />
                  </button>
                )}
              </aside>
            </div>

            <footer className="page-foot">
              <span>Sonora — AI song studio</span>
              <span>No account. No key. Songs stay in this browser.</span>
            </footer>
          </>
        ) : (
          <section className="library-view">
            <div className="library-view__head">
              <div>
                <span className="eyebrow">YOUR COLLECTION</span>
                <h1>My songs</h1>
                <p>
                  {songs.length > 0
                    ? `${songs.length} ${songs.length === 1 ? 'track' : 'tracks'} saved in this browser.`
                    : 'Every song you make will live here.'}
                </p>
              </div>
              <button type="button" className="btn btn--primary" onClick={handleNewSong}>
                <PlusIcon size={18} />
                New song
              </button>
            </div>

            {songs.length === 0 ? (
              <div className="library-empty">
                <EmptyState onSample={handleSampleFromLibrary} />
              </div>
            ) : (
              <>
                <p className="copyright-note">
                  Downloaded songs are AI-generated and free to use for personal and commercial projects. No royalties, no credit needed.
                  Download a song to keep it; saved songs may be removed after about 30 days.
                </p>
                <div className="tile-grid">
                {songs.map((song) => (
                  <SongTile
                    key={song.id}
                    song={song}
                    active={song.id === currentId}
                    playing={song.id === currentId && isPlaying}
                    onPlay={playSong}
                    onReuse={handleReuse}
                    onDelete={handleDelete}
                  />
                ))}
              </div>
              </>
            )}
          </section>
        )}
      </main>

      {currentSong && (
        <PlayerBar
          song={currentSong}
          playing={isPlaying}
          progress={progress}
          currentTime={currentTime}
          duration={duration || currentSong.seconds}
          volume={volume}
          muted={muted}
          hasPrev={songs.length > 1}
          hasNext={songs.length > 1}
          onTogglePlay={togglePlayback}
          onPrev={() => playNeighbor(1)}
          onNext={() => playNeighbor(-1)}
          onSeek={seek}
          onVolume={changeVolume}
          onToggleMute={() => setMuted((previous) => !previous)}
        />
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />

      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
        onDurationChange={handleLoadedMetadata}
        onEnded={handleEnded}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={handleAudioError}
      />
    </div>
  );
}
