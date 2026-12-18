import {
  AceStepWebGpu,
  DEFAULT_INSTRUMENTAL_PROMPT,
  type AceStepGenerationResult,
  type WorkerUpdate,
} from 'ai-music-js';
import type { SongInput, StudioStatus } from './types';

/**
 * The unlimited local studio.
 *
 * ACE-Step 1.5 XL Turbo runs inside this browser tab with WebGPU and ONNX
 * Runtime Web (MIT-licensed `ai-music-js`). There is no account, no API key
 * and no server call while a song is made. The first run downloads the model
 * once (about 5.6 GB) and the browser keeps it for later songs.
 */

const ASSET_ROOT = '/ai-music';
const MIN_LYRIC_DURATION_SECONDS = 90;
const ENGINE_READY_BYTES = 5_000_000_000;

export interface StudioProgress {
  percent: number;
  title: string;
  detail: string;
}

export interface StudioSongResult {
  wav: Blob;
  durationSeconds: number;
  sampleRate: number;
  seed: number;
  elapsedMs: number;
}

type UpdateListener = (update: WorkerUpdate) => void;

let runtime: AceStepWebGpu | null = null;
let updateListener: UpdateListener | null = null;

function absolute(path: string): string {
  return new URL(path, window.location.origin).href;
}

function getRuntime(): AceStepWebGpu {
  if (!runtime) {
    runtime = new AceStepWebGpu({
      workerUrl: absolute(`${ASSET_ROOT}/ace-step.worker.js`),
      languageWorkerUrl: absolute(`${ASSET_ROOT}/language.worker.js`),
      wasmUrl: absolute(`${ASSET_ROOT}/wasm/ort-wasm-simd-threaded.asyncify.wasm`),
      wasmModuleUrl: absolute(`${ASSET_ROOT}/wasm/ort-wasm-simd-threaded.asyncify.mjs`),
      onUpdate: (update) => {
        updateListener?.(update);
      },
    });
  }
  return runtime;
}

export function setStudioListener(listener: UpdateListener | null): void {
  updateListener = listener;
}

function hasWebGpu(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator && Boolean(navigator.gpu);
}

function isMobileBrowser(): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/** Check that this device can run the local studio at all. */
export async function checkStudioSupport(): Promise<StudioStatus> {
  if (typeof window === 'undefined' || !window.isSecureContext) {
    return {
      state: 'unsupported',
      message: 'The local studio needs a secure https page in desktop Chrome or Edge.',
    };
  }
  if (isMobileBrowser()) {
    return {
      state: 'unsupported',
      message: 'This device cannot run the bonus studio. Use the free cloud studio.',
    };
  }
  if (!hasWebGpu()) {
    return {
      state: 'unsupported',
      message: 'This browser cannot use your graphics chip for the local studio. Use current desktop Chrome or Edge.',
    };
  }
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      return {
        state: 'unsupported',
        message: 'No usable graphics chip was found for the local studio. Use desktop Chrome or Edge with hardware acceleration on.',
      };
    }
    // Some drivers advertise WebGPU but cannot hold the large model buffers.
    const maxBuffer = adapter.limits?.maxBufferSize ?? 0;
    if (maxBuffer > 0 && maxBuffer < 1_500_000_000) {
      return {
        state: 'unsupported',
        message: 'This graphics chip cannot hold the local studio model. Try a laptop with a dedicated graphics chip.',
      };
    }
  } catch {
    return {
      state: 'unsupported',
      message: 'WebGPU could not be started in this browser. Use current desktop Chrome or Edge.',
    };
  }
  return { state: 'needs-setup' };
}

/** Look in browser storage to see whether the engine is already downloaded. */
export async function inspectStudioCache(): Promise<{ ready: boolean; storedBytes: number }> {
  try {
    const inventory = await getRuntime().listCachedModels();
    const storedBytes = (inventory.models || [])
      .filter((model) => model.complete)
      .reduce((sum, model) => sum + (model.storedBytes || 0), 0);
    return { ready: storedBytes >= ENGINE_READY_BYTES, storedBytes };
  } catch {
    return { ready: false, storedBytes: 0 };
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  return `${Math.round(bytes / 1e6)} MB`;
}

function mapUpdate(update: WorkerUpdate, phase: 'prepare' | 'generate'): Partial<StudioProgress> | null {
  if (update.type === 'download') {
    const total = update.total || 0;
    const loaded = update.loaded || 0;
    const fraction = total > 0 ? Math.min(1, loaded / total) : 0;
    const percent = update.cached ? undefined : Math.round(fraction * 38);
    return {
      ...(percent !== undefined ? { percent } : {}),
      title: update.cached ? 'Opening the saved studio engine' : 'Downloading the studio engine',
      detail: update.cached
        ? `${update.label} is already saved in this browser.`
        : `${update.label} · ${formatBytes(loaded)} of ${formatBytes(total)}${total > 0 ? ` (${Math.round(fraction * 100)}%)` : ''}. This one-time download is about 5.6 GB.`,
    };
  }
  if (update.type === 'progress') {
    const percent = Math.max(1, Math.min(99, Math.round(update.progress * 100)));
    const text = `${update.stage || ''} ${update.detail || ''}`.toLowerCase();
    let title = phase === 'prepare' ? 'Preparing the local studio' : 'Working on your song';
    if (/download|fetch|cache/.test(text)) title = 'Downloading the studio engine';
    else if (/compat|adapter|webgpu|device/.test(text)) title = 'Checking your graphics chip';
    else if (/session|compile|shader|warm|create/.test(text)) title = 'Warming up the studio';
    else if (/text|condition|encod|lyric|token/.test(text)) title = 'Reading your words';
    else if (/sampl|diffus|denois|dit|euler/.test(text)) title = 'Recording vocals and instruments';
    else if (/vae|decod|wav|finish/.test(text)) title = 'Mastering the audio';
    const detail =
      update.detail && update.detail.trim()
        ? update.detail.trim().slice(0, 180)
        : phase === 'prepare'
          ? 'This happens only once. The engine is saved for later songs.'
          : 'Keep this tab open. The song is made on this device.';
    return { percent, title, detail };
  }
  if (update.type === 'stage') {
    const text = `${update.stage || ''} ${update.detail || ''}`.toLowerCase();
    let title = phase === 'prepare' ? 'Preparing the local studio' : 'Working on your song';
    if (/download|fetch|cache/.test(text)) title = 'Downloading the studio engine';
    else if (/compat|adapter|webgpu|device/.test(text)) title = 'Checking your graphics chip';
    else if (/session|compile|shader|warm|create/.test(text)) title = 'Warming up the studio';
    else if (/text|condition|encod|lyric|token/.test(text)) title = 'Reading your words';
    else if (/sampl|diffus|denois|dit|euler/.test(text)) title = 'Recording vocals and instruments';
    else if (/vae|decod|wav|finish/.test(text)) title = 'Mastering the audio';
    return {
      title,
      detail:
        update.detail && update.detail.trim()
          ? update.detail.trim().slice(0, 180)
          : 'Keep this tab open. The song is made on this device.',
    };
  }
  return null;
}

function makeProgressTracker(phase: 'prepare' | 'generate', onProgress: (progress: StudioProgress) => void) {
  let current: StudioProgress = {
    percent: 1,
    title: phase === 'prepare' ? 'Preparing the local studio' : 'Starting the local studio',
    detail:
      phase === 'prepare'
        ? 'The engine downloads once (about 5.6 GB), then stays in this browser.'
        : 'The song is made on this device. Keep this tab open.',
  };
  onProgress(current);
  return (update: WorkerUpdate) => {
    if (update.type === 'error') {
      console.warn('[sonora-studio] worker error:', update.stage, update.message, update.operatorHint || '');
      return;
    }
    if (update.type === 'diagnostic') {
      console.debug(`[sonora-studio] ${update.key}: ${update.value}`);
      return;
    }
    if (update.type === 'complete' || update.type === 'timing' || update.type === 'trace') return;
    const patch = mapUpdate(update, phase);
    if (!patch) return;
    current = {
      percent: Math.max(current.percent, patch.percent ?? current.percent),
      title: patch.title ?? current.title,
      detail: patch.detail ?? current.detail,
    };
    if (phase === 'generate') current.percent = Math.min(98, current.percent);
    onProgress(current);
  };
}

/** A friendly message for engine failures. */
export function friendlyStudioError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  console.warn('[sonora-studio] engine error:', raw);
  const text = raw.toLowerCase();
  if (error instanceof DOMException && error.name === 'AbortError') {
    return 'The song was stopped.';
  }
  if (/out of memory|device (is )?lost|gpulost|dxgi_error|mapasync|bad_alloc|allocation failed/.test(text)) {
    return 'The graphics chip ran out of memory. Close other tabs, pick 1:30, and try again.';
  }
  if (/quota|storage|space|opfs|persist/.test(text)) {
    return 'This browser does not have enough free storage for the 5.6 GB studio engine. Free some disk space (not in a private window) and try again.';
  }
  if (/webgpu|adapter|compatib|shader-f16|not supported/.test(text)) {
    return 'This browser or graphics chip cannot run the local studio. Use current desktop Chrome or Edge with hardware acceleration on.';
  }
  if (/abort|cancel/.test(text)) return 'The song was stopped.';
  if (/network|fetch|failed to load|download/.test(text)) {
    return 'The studio engine could not be downloaded. Check your connection and try again. The browser keeps the parts it already downloaded.';
  }
  return raw ? `The local studio could not finish this song: ${raw.slice(0, 220)}` : 'The local studio could not finish this song. Please try again.';
}

/**
 * One-time setup. Runs a discarded 10-second warm-up so the browser downloads
 * and caches the engine and compiles its GPU sessions. No song from this step
 * is shown, saved or offered.
 */
export async function prepareStudio(
  signal: AbortSignal,
  onProgress: (progress: StudioProgress) => void,
): Promise<void> {
  const tracker = makeProgressTracker('prepare', onProgress);
  setStudioListener(tracker);
  try {
    await getRuntime().generate({
      prompt: DEFAULT_INSTRUMENTAL_PROMPT,
      durationSeconds: 10,
      seed: 7,
      sampler: 'euler',
      audioQuality: 'standard',
      plannerQuality: 'turbo',
      signal,
    });
  } finally {
    setStudioListener(null);
  }
}

function vocalPrompt(style: string, instrumental: boolean): string {
  const clean = style.replace(/\s+/g, ' ').trim().slice(0, 560);
  if (instrumental) {
    return `instrumental, no vocals, ${clean}, polished studio mix`.slice(0, 600);
  }
  const hasVoice = /\b(vocal|vocals|voice|singer|singing|sings|choir|rap|rapper|duet)\b/i.test(clean);
  return `${clean}${hasVoice ? '' : ', clear expressive lead vocal singing every line'}, polished studio mix`.slice(0, 600);
}

/**
 * Make a real song in the browser. The caller enforces the 5-minute limit and
 * the over-one-minute rule; this function also refuses to return a short clip.
 */
export async function generateLocalSong(
  input: SongInput,
  signal: AbortSignal,
  onProgress: (progress: StudioProgress) => void,
): Promise<StudioSongResult> {
  const seconds = Math.round(input.seconds);
  if (seconds < MIN_LYRIC_DURATION_SECONDS) {
    throw new Error('Songs must be longer than one minute. Pick 1:30 or 2:00.');
  }
  const tracker = makeProgressTracker('generate', onProgress);
  setStudioListener(tracker);
  const started = performance.now();
  try {
    const result: AceStepGenerationResult = await getRuntime().generate({
      prompt: vocalPrompt(input.style, input.instrumental),
      lyrics: input.instrumental ? undefined : input.lyrics.trim(),
      durationSeconds: seconds,
      seed: Math.floor(Math.random() * 0xffffffff) >>> 0,
      sampler: 'euler',
      audioQuality: 'standard',
      plannerQuality: 'turbo',
      vocalLanguage: 'en',
      signal,
    });
    if (!(result.durationSeconds > 60)) {
      throw new Error(`The studio returned a ${Math.round(result.durationSeconds)}-second clip. Sonora only keeps songs longer than one minute.`);
    }
    return {
      wav: result.wav,
      durationSeconds: result.durationSeconds,
      sampleRate: result.sampleRate,
      seed: result.seed,
      elapsedMs: Math.round(performance.now() - started),
    };
  } finally {
    setStudioListener(null);
  }
}
