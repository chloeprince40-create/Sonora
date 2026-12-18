import express from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

const PREVIEW_HOSTS = (process.env.SONORA_PREVIEW_HOSTS || '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

/* ------------------------------------------------------------------ */
/*  Song rules (enforced in app logic, not only in the interface)     */
/* ------------------------------------------------------------------ */

// Every song must be longer than one minute. Songs run from 1:30 to 3:00.
const LENGTHS = [90, 180];
const MIN_SECONDS = 90;
const MAX_SECONDS = 180;
const MIN_SONG_SECONDS = 61;
// From pressing "Create song" to a finished song, never more than 5 minutes.
const GENERATION_LIMIT_MS = 5 * 60 * 1000;
// The cloud fast lane gets a short slice of that budget. After it, the song
// falls back to the unlimited local browser studio.
const CLOUD_BUDGET_MS = 215 * 1000;
const CLOUD_ENABLED = process.env.SONORA_CLOUD !== 'off';

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX = 20;

const DATA_DIR = path.join(ROOT, '.data');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');

/**
 * Free, no-key, no-account public song studios.
 * Each one is an independent host. If one is busy, out of daily time or
 * broken, the next host is tried automatically.
 */
const CLOUD_HOSTS = [
  {
    id: 'boppy',
    kind: 'boppy',
    base: 'https://boppy.me',
    timeoutMs: 40000,
    build(input) {
      const voice = input.instrumental
        ? 'no vocals, purely instrumental arrangement'
        : 'clear expressive lead vocal singing every lyric';
      const caption = `${input.instrumental ? 'instrumental, ' : ''}${input.style}, ${voice}, polished studio mix`.slice(0, 600);
      const body = {
        caption,
        model: 'AceStep_1_5_XL_Turbo_INT8',
        duration: input.seconds,
        bpm: extractBpm(input.style),
        format: 'mp3',
      };
      if (!input.instrumental) body.lyrics = input.lyrics;
      if (input.title) body.title = input.title;
      return body;
    },
  },
  {
    id: 'opensoundbox',
    kind: 'osb',
    base: 'https://opensoundbox.com',
    timeoutMs: 190000,
    vocalsOnly: true,
    build(input) {
      const lower = `${input.style}`.toLowerCase();
      const voice = /\b(duet|male and female|both voices)\b/.test(lower)
        ? 'duet'
        : /\b(female|woman|girl)\b/.test(lower)
          ? 'zhen'
          : /\b(male|man|boy)\b/.test(lower)
            ? 'muzh'
            : /\bshe\b|\bher\b/.test(lower)
              ? 'zhen'
              : /\bhe\b|\bhis\b/.test(lower)
                ? 'muzh'
                : 'avto';
      return {
        lyrics: input.lyrics,
        zhanr: 'svoj',
        golos: voice,
        sekund: String(input.seconds),
        opisanie: input.style,
        svoj: '1',
      };
    },
  },
  {
    id: 'ace-song-maker',
    base: 'https://yuknassty-ace-step-1-5-song-maker.hf.space',
    call: '/gradio_api/call/generate',
    timeoutMs: 50000,
    build(input) {
      const tags = `${input.instrumental ? 'instrumental, no vocals, ' : ''}${input.style}, clear expressive lead vocal singing every lyric, polished studio mix`.slice(0, 600);
      return [
        tags,
        input.instrumental ? '' : input.lyrics,
        input.seconds,
        0,
        true,
        extractBpm(input.style),
        'C major',
        '4',
        'en',
        8,
        3,
        1,
        true,
      ];
    },
  },
  {
    id: 'ace-step-demo',
    base: 'https://frankerrr-ace-step-1-5-demo.hf.space',
    call: '/gradio_api/call/generate',
    timeoutMs: 45000,
    build(input) {
      const prompt = `${input.instrumental ? 'instrumental, no vocals, ' : 'clear expressive lead vocal, '}${input.style}, polished studio mix`.slice(0, 600);
      return [
        prompt,
        input.instrumental ? '' : input.lyrics,
        'en',
        input.seconds,
        -1,
        null,
        'Auto',
        'Auto',
        true,
        0.85,
        8,
        3,
        input.instrumental,
      ];
    },
  },
];

/** @type {Map<string, any>} */
const jobs = new Map();
let saveTimer = null;

function loadJobs() {
  try {
    if (!fs.existsSync(JOBS_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return;
    for (const job of parsed) {
      if (!job || typeof job.id !== 'string') continue;
      if (job.status === 'processing') {
        job.status = 'failed';
        job.errorCode = 'restart';
        job.error = 'The studio restarted before this cloud song finished. Please try again.';
        job.progress = 0;
      }
      jobs.set(job.id, job);
    }
  } catch (error) {
    console.warn('Could not read saved songs:', error.message);
  }
}

function writeJobsNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const list = [...jobs.values()]
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-80);
    fs.writeFileSync(JOBS_FILE, JSON.stringify(list));
  } catch (error) {
    console.warn('Could not save songs:', error.message);
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(writeJobsNow, 150);
}

function cleanTitle(raw) {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function deriveTitle(lyrics, instrumental) {
  const lines = String(lyrics || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^\[.*\]$/.test(line) && !/^\(.*\)$/.test(line));
  if (!lines.length) return instrumental ? 'Instrumental sketch' : 'Untitled song';
  const first = lines[0].replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (!first) return 'Untitled song';
  const short = first.length > 44 ? `${first.slice(0, 43).trimEnd()}…` : first;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

function extractBpm(style) {
  const match = String(style).match(/\b(\d{2,3})\s*bpm\b/i);
  if (!match) return 110;
  const bpm = Number(match[1]);
  return bpm >= 60 && bpm <= 200 ? bpm : 110;
}

function clampSeconds(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw)) return MIN_SECONDS;
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(raw)));
}

function createJobRecord(input) {
  const job = {
    id: randomUUID(),
    provider: 'cloud',
    status: 'processing',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    deadlineAt: Date.now() + GENERATION_LIMIT_MS,
    expectedMs: 38000,
    song: null,
    error: null,
    errorCode: null,
    input,
  };
  jobs.set(job.id, job);
  scheduleSave();
  return job;
}

function progressFor(job) {
  if (job.status === 'succeeded') return 100;
  if (job.status === 'failed') return typeof job.progress === 'number' ? job.progress : 0;
  const elapsed = Date.now() - job.createdAt;
  const ratio = elapsed / Math.max(15000, job.expectedMs || 38000);
  return Math.min(94, Math.max(4, Math.round(ratio * 100)));
}

function publicSong(song) {
  return {
    id: song.id,
    title: song.title,
    style: song.style,
    lyrics: song.lyrics,
    instrumental: song.instrumental,
    seconds: song.seconds,
    createdAt: song.createdAt,
    audioUrl: `/api/audio/${song.id}?v=${song.createdAt}`,
    downloadUrl: `/api/audio/${song.id}?v=${song.createdAt}&download=1`,
    fileName: song.fileName,
    provider: song.provider,
  };
}

function publicJob(job) {
  return {
    id: job.id,
    provider: job.provider,
    status: job.status,
    progress: progressFor(job),
    error: job.error || null,
    errorCode: job.errorCode || null,
    song: job.song ? publicSong(job.song) : null,
    createdAt: job.createdAt,
  };
}

function failJob(job, message, code = 'cloud_error') {
  if (job.status !== 'processing') return;
  job.status = 'failed';
  job.error = message || 'The cloud studio could not finish this song.';
  job.errorCode = code;
  job.progress = progressFor(job);
  job.updatedAt = Date.now();
  scheduleSave();
}

function slugify(raw) {
  return (
    String(raw || 'sonora-song')
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 48) || 'sonora-song'
  );
}

function wavDurationSeconds(buffer) {
  try {
    if (buffer.length < 44) return null;
    if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return null;
    let offset = 12;
    let byteRate = 0;
    let dataSize = 0;
    while (offset + 8 <= buffer.length) {
      const id = buffer.toString('ascii', offset, offset + 4);
      const size = buffer.readUInt32LE(offset + 4);
      if (id === 'fmt ' && offset + 20 <= buffer.length) {
        byteRate = buffer.readUInt32LE(offset + 16);
      } else if (id === 'data') {
        dataSize = Math.min(size, buffer.length - offset - 8);
        break;
      }
      offset += 8 + size + (size % 2);
    }
    if (!byteRate || !dataSize) return null;
    return dataSize / byteRate;
  } catch {
    return null;
  }
}

function mp3DurationSeconds(buffer) {
  try {
    if (buffer.length < 128) return null;
    let offset = 0;
    if (buffer.toString('ascii', 0, 3) === 'ID3' && buffer.length >= 10) {
      const size =
        ((buffer[6] & 0x7f) << 21) |
        ((buffer[7] & 0x7f) << 14) |
        ((buffer[8] & 0x7f) << 7) |
        (buffer[9] & 0x7f);
      offset = Math.min(buffer.length, 10 + size);
    }
    const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
    const MPEG2_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
    const RATES = {
      3: [44100, 48000, 32000, 0],
      2: [22050, 24000, 16000, 0],
      0: [11025, 12000, 8000, 0],
    };
    let seconds = 0;
    let frames = 0;
    while (offset + 4 <= buffer.length && frames < 200000) {
      if (buffer[offset] !== 0xff || (buffer[offset + 1] & 0xe0) !== 0xe0) {
        offset += 1;
        continue;
      }
      const version = (buffer[offset + 1] >> 3) & 3;
      const layer = (buffer[offset + 1] >> 1) & 3;
      if (version === 1 || layer !== 1) {
        offset += 1;
        continue;
      }
      const bitrateIndex = (buffer[offset + 2] >> 4) & 15;
      const rateIndex = (buffer[offset + 2] >> 2) & 3;
      const padding = (buffer[offset + 2] >> 1) & 1;
      const rate = RATES[version]?.[rateIndex] || 0;
      const table = version === 3 ? MPEG1_BITRATES : MPEG2_BITRATES;
      const bitrate = (table[bitrateIndex] || 0) * 1000;
      if (!rate || !bitrate) {
        offset += 1;
        continue;
      }
      const samplesPerFrame = version === 3 ? 1152 : 576;
      const frameLength = Math.floor((samplesPerFrame / 8) * (bitrate / rate)) + padding;
      if (frameLength < 24) {
        offset += 1;
        continue;
      }
      seconds += samplesPerFrame / rate;
      frames += 1;
      offset += frameLength;
    }
    return frames >= 10 ? seconds : null;
  } catch {
    return null;
  }
}

function completeCloudJob(job, { buffer, contentType, actualSeconds }) {
  if (job.status !== 'processing') return;
  let duration = Number.isFinite(actualSeconds) && actualSeconds > 0 ? actualSeconds : null;
  const wavSeconds = wavDurationSeconds(buffer);
  const mp3Seconds = wavSeconds === null ? mp3DurationSeconds(buffer) : null;
  const isWav = wavSeconds !== null || /wav/i.test(contentType || '');
  const measured = wavSeconds ?? mp3Seconds ?? duration ?? job.input.seconds;
  if (measured < MIN_SONG_SECONDS) {
    failJob(
      job,
      `The cloud host returned a ${Math.round(measured)}-second clip. Sonora only keeps songs longer than one minute. Please try again.`,
      'too_short',
    );
    return;
  }

  const ext = isWav ? 'wav' : 'mp3';
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  const filePath = path.join(AUDIO_DIR, `${job.id}.${ext}`);
  fs.writeFileSync(filePath, buffer);

  job.song = {
    id: job.id,
    title: job.input.title || deriveTitle(job.input.lyrics, job.input.instrumental),
    style: job.input.style,
    lyrics: job.input.instrumental ? '' : job.input.lyrics,
    instrumental: job.input.instrumental,
    seconds: Math.round(measured),
    createdAt: Date.now(),
    provider: 'cloud',
    fileName: `${slugify(job.input.title || deriveTitle(job.input.lyrics, job.input.instrumental))}.${ext}`,
    file: `${job.id}.${ext}`,
    contentType: ext === 'wav' ? 'audio/wav' : contentType || 'audio/mpeg',
  };
  job.status = 'succeeded';
  job.error = null;
  job.errorCode = null;
  job.updatedAt = Date.now();
  scheduleSave();
}

/* ------------------------------------------------------------------ */
/*  Cloud fast lane: no-key public ACE-Step 1.5 hosts                 */
/* ------------------------------------------------------------------ */

class HostError extends Error {
  constructor(message, code = 'cloud_error') {
    super(message);
    this.code = code;
  }
}

function classifyCloudError(raw) {
  const text = String(raw ?? '').trim();
  const lower = text.toLowerCase();
  if (/quota|exceeded|gpu runs limit|zerogpu|daily|burst|sign.?up|sign.?in|nuzhen_vhod|credit|limit|too many requests|rate.?limit|\b429\b|бесплатн|лимит|войд/.test(lower)) {
    return new HostError(
      'The free cloud studios are busy or out of free time right now.',
      'quota',
    );
  }
  if (/queue|busy|overload|capacity|full|too many|try again later|unavailable|starting|boot/i.test(lower)) {
    return new HostError('The free cloud studio is busy right now.', 'busy');
  }
  if (/no audio|without an audio|missing audio|0:00/.test(lower)) {
    return new HostError('The free cloud studio returned no audio.', 'empty');
  }
  if (text) {
    return new HostError(`The free cloud studio refused this song: ${text.slice(0, 200)}`, 'error');
  }
  return new HostError('The free cloud studio could not finish this song.', 'error');
}

function parseSseBlock(block) {
  let event = 'message';
  const dataLines = [];
  for (const line of block.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;
  return { event, data: dataLines.join('\n') };
}

function fileUrlFromItem(item, base) {
  if (typeof item === 'string') {
    const value = item.trim();
    if (!value) return null;
    if (/^https?:\/\//i.test(value)) return value;
    if (/\.(mp3|wav|flac|m4a|ogg)(\?|$)/i.test(value) || value.startsWith('/tmp/')) {
      const filePath = value.startsWith('/') ? value : `/${value}`;
      return encodeURI(`${base}/gradio_api/file=${filePath}`);
    }
    return null;
  }
  if (item && typeof item === 'object') {
    if (typeof item.url === 'string' && item.url) {
      const value = item.url;
      if (/^https?:\/\//i.test(value)) return value;
      if (value.startsWith('/')) return `${base}${value}`;
      return `${base}/${value.replace(/^\/+/, '')}`;
    }
    if (typeof item.path === 'string' && item.path) {
      const filePath = item.path.startsWith('/') ? item.path : `/${item.path}`;
      return encodeURI(`${base}/gradio_api/file=${filePath}`);
    }
  }
  return null;
}

function extractAudioFromPayload(payload, base) {
  const items = Array.isArray(payload) ? payload : [payload];
  for (const item of items) {
    const url = fileUrlFromItem(item, base);
    if (url) return url;
  }
  for (const item of items) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const value of Object.values(item)) {
        const url = fileUrlFromItem(value, base);
        if (url) return url;
      }
    }
  }
  return null;
}

async function attemptBoppy(host, job, deadline) {
  const remaining = () => deadline - Date.now();
  if (remaining() <= 1000) throw new HostError('The free cloud studio ran out of time.', 'timeout');
  const startedAt = Date.now();
  const requestTimeout = (cap = 20000) =>
    AbortSignal.timeout(Math.max(1000, Math.min(cap, deadline - Date.now())));
  // Boppy's public web API rejects requests that do not look like they come
  // from its own create page.
  const browserHeaders = {
    Origin: host.base,
    Referer: `${host.base}/create`,
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
  };
  const headers = {
    ...browserHeaders,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  let submitted = null;
  let submitStatus = 0;
  let submitText = '';
  try {
    const response = await fetch(`${host.base}${host.submit || '/api/generate'}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(host.build(job.input)),
      signal: requestTimeout(20000),
    });
    submitStatus = response.status;
    submitText = await response.text();
    try {
      submitted = JSON.parse(submitText);
    } catch {
      submitted = null;
    }
  } catch (error) {
    if (Date.now() >= deadline) throw new HostError('The free cloud studio ran out of time.', 'timeout');
    const message = error instanceof Error ? error.message : '';
    throw new HostError(message ? `Could not reach the free cloud studio: ${message.slice(0, 160)}` : 'Could not reach the free cloud studio.', 'network');
  }

  if (submitStatus < 200 || submitStatus >= 300) {
    const raw = typeof submitted?.error === 'string' ? submitted.error : submitText;
    throw classifyCloudError(submitStatus === 429 ? `${raw} 429` : raw || `The free cloud studio did not accept the request (${submitStatus}).`);
  }

  const jobId = submitted?.jobId || submitted?.job_id || submitted?.id;
  if (!jobId) throw new HostError('The free cloud studio did not return a job.', 'error');

  const jobUrl = `${host.base}${host.job || '/api/generate/jobs'}/${encodeURIComponent(String(jobId))}`;
  const hostDeadline = Math.min(deadline, startedAt + host.timeoutMs);

  while (Date.now() < hostDeadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(1500, Math.max(200, hostDeadline - Date.now() - 800))));
    if (Date.now() >= hostDeadline) break;

    let poll = null;
    let pollText = '';
    let pollJson = null;
    try {
      poll = await fetch(jobUrl, {
        headers: { ...browserHeaders, Accept: 'application/json' },
        signal: requestTimeout(12000),
      });
      pollText = await poll.text();
      try {
        pollJson = JSON.parse(pollText);
      } catch {
        pollJson = null;
      }
    } catch {
      if (Date.now() >= deadline) throw new HostError('The free cloud studio ran out of time.', 'timeout');
      continue;
    }

    if (poll.status === 429 || poll.status === 403) {
      const raw = typeof pollJson?.error === 'string' ? pollJson.error : pollText;
      throw classifyCloudError(`${raw} 429`);
    }
    if (!poll.ok) {
      if (poll.status >= 500) continue;
      throw new HostError(`The free cloud studio closed the job (${poll.status}).`, 'error');
    }

    const status = String(pollJson?.status || '').toLowerCase();
    if (status === 'done' || status === 'succeeded' || status === 'completed') {
      const audioUrl = pollJson?.audioUrl || pollJson?.audio_url || pollJson?.url || pollJson?.resultUrl;
      if (!audioUrl) throw new HostError('The free cloud studio returned no audio.', 'empty');
      const absolute = /^https?:\/\//i.test(audioUrl)
        ? audioUrl
        : `${host.base}${audioUrl.startsWith('/') ? '' : '/'}${audioUrl}`;
      const audioResponse = await fetch(absolute, {
        headers: { ...browserHeaders, Accept: 'audio/*' },
        signal: requestTimeout(20000),
      });
      if (!audioResponse.ok) {
        throw new HostError(`The cloud audio file could not be downloaded (${audioResponse.status}).`, 'error');
      }
      const buffer = Buffer.from(await audioResponse.arrayBuffer());
      if (buffer.length < 50_000) {
        throw new HostError('The free cloud studio returned an empty audio file.', 'empty');
      }
      return {
        buffer,
        contentType: audioResponse.headers.get('content-type') || 'audio/mpeg',
        actualSeconds: typeof pollJson?.duration === 'number' && pollJson.duration > 0 ? pollJson.duration : undefined,
      };
    }
    if (status === 'failed' || status === 'error' || status === 'canceled') {
      const raw = pollJson?.error || pollJson?.message || pollText;
      throw classifyCloudError(typeof raw === 'string' ? raw : JSON.stringify(raw));
    }
  }

  throw new HostError('The free cloud studio ran out of time.', 'timeout');
}

async function attemptOsb(host, job, deadline) {
  const remaining = () => deadline - Date.now();
  if (remaining() <= 1000) throw new HostError('The free cloud studio ran out of time.', 'timeout');
  const startedAt = Date.now();
  const hostDeadline = Math.min(deadline, startedAt + host.timeoutMs);
  const userAgent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
  const baseHeaders = {
    Origin: host.base,
    Referer: `${host.base}/`,
    'User-Agent': userAgent,
  };
  const cookies = {};
  const cookieHeader = () =>
    Object.entries(cookies)
      .map(([key, value]) => `${key}=${value}`)
      .join('; ');

  async function postFields(fields, signal) {
    const form = new FormData();
    form.append('tool_slug', 'pesnya');
    for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
    const cookie = cookieHeader();
    const response = await fetch(`${host.base}/`, {
      method: 'POST',
      headers: { ...baseHeaders, Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: form,
      redirect: 'manual',
      signal,
    });
    for (const raw of response.headers.getSetCookie?.() || []) {
      const pair = raw.split(';')[0];
      const index = pair.indexOf('=');
      if (index > 0) cookies[pair.slice(0, index)] = pair.slice(index + 1);
    }
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { response, text, json };
  }

  let submitted;
  try {
    submitted = await postFields(
      { async_action: 'submit', etap: 'pesnya', ...host.build(job.input) },
      AbortSignal.timeout(Math.max(1000, Math.min(30000, hostDeadline - Date.now()))),
    );
  } catch (error) {
    if (Date.now() >= deadline) throw new HostError('The free cloud studio ran out of time.', 'timeout');
    const message = error instanceof Error ? error.message : '';
    throw new HostError(message ? `Could not reach the free cloud studio: ${message.slice(0, 160)}` : 'Could not reach the free cloud studio.', 'network');
  }

  if (!submitted.response.ok && submitted.response.status !== 302 && submitted.response.status !== 303) {
    throw classifyCloudError(submitted.json?.error || submitted.text || `The free cloud studio did not accept the request (${submitted.response.status}).`);
  }
  if (submitted.json?.nuzhen_vhod) {
    throw new HostError('The free cloud studio needs a sign-in right now (its free daily limit may be used).', 'quota');
  }
  const submitError = submitted.json?.error;
  if (submitError) throw classifyCloudError(String(submitError));

  const taskIds =
    Array.isArray(submitted.json?.varianty) && submitted.json.varianty.length
      ? submitted.json.varianty
      : submitted.json?.task_id
        ? [submitted.json.task_id]
        : [];
  if (!taskIds.length) throw new HostError('The free cloud studio did not return a job.', 'error');

  const taskId = String(taskIds[0]);
  let pause = 1800;
  let lastError = null;
  let lastStatus = 'queued';
  let lastWait = '';

  while (Date.now() < hostDeadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(pause, Math.max(200, hostDeadline - Date.now() - 800))));
    pause = Math.min(Math.round(pause * 1.25), 3500);
    if (Date.now() >= hostDeadline) break;

    let poll;
    try {
      poll = await postFields(
        { async_action: 'poll', task_id: taskId },
        AbortSignal.timeout(Math.max(1000, Math.min(15000, deadline - Date.now()))),
      );
    } catch {
      if (Date.now() >= deadline) throw new HostError('The free cloud studio ran out of time.', 'timeout');
      continue;
    }

    const data = poll.json || {};
    const status = String(data.status || '').toLowerCase();
    if (status && status !== lastStatus) {
      const detail = data.mesto ? ` (queue ${data.mesto})` : '';
      console.log(`[cloud] ${host.id}: ${status}${detail}`);
      lastStatus = status;
    }
    if (typeof data.mesto === 'number') {
      lastWait = ` · queue ${data.mesto}`;
    }

    if (data.nuzhen_vhod) {
      throw new HostError('The free cloud studio needs a sign-in right now (its free daily limit may be used).', 'quota');
    }
    if (status === 'completed') {
      const audioPath = data.skachat || data.audio;
      if (!audioPath) throw new HostError('The free cloud studio returned no audio.', 'empty');
      const absolute = /^https?:\/\//i.test(audioPath)
        ? audioPath
        : `${host.base}${audioPath.startsWith('/') ? '' : '/'}${audioPath}`;
      const cookie = cookieHeader();
      const audioResponse = await fetch(absolute, {
        headers: { ...baseHeaders, Accept: 'audio/*', ...(cookie ? { Cookie: cookie } : {}) },
        signal: AbortSignal.timeout(Math.max(5000, Math.min(30000, deadline - Date.now()))),
      });
      if (!audioResponse.ok) {
        throw new HostError(`The cloud audio file could not be downloaded (${audioResponse.status}).`, 'error');
      }
      const buffer = Buffer.from(await audioResponse.arrayBuffer());
      if (buffer.length < 50_000) {
        throw new HostError('The free cloud studio returned an empty audio file.', 'empty');
      }
      return {
        buffer,
        contentType: audioResponse.headers.get('content-type') || 'audio/mpeg',
        actualSeconds: typeof data.sekund === 'number' && data.sekund > 0 ? data.sekund : undefined,
      };
    }
    if (status === 'failed') {
      lastError = data.error || 'The free cloud studio could not finish this song.';
      throw classifyCloudError(String(lastError));
    }
    if (data.error && !status) {
      throw classifyCloudError(String(data.error));
    }
    // "v_ocheredi" (queued) and "idet" (running) keep polling until the deadline.
  }

  throw new HostError(
    lastError || `The free cloud studio ran out of time (last status: ${lastStatus}${lastWait}).`,
    'timeout',
  );
}

async function attemptHost(host, job, deadline) {
  if (host.kind === 'osb') return attemptOsb(host, job, deadline);
  if (host.kind === 'boppy') return attemptBoppy(host, job, deadline);
  const remaining = deadline - Date.now();
  if (remaining <= 1000) throw new HostError('The free cloud studio ran out of time.', 'timeout');

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Math.min(host.timeoutMs, remaining),
  );
  const aborted = () =>
    new HostError(
      controller.signal.reason === 'deadline'
        ? 'The free cloud studio ran out of time.'
        : 'The free cloud studio did not answer in time.',
      'timeout',
    );
  controller.signal.addEventListener('abort', () => {}, { once: true });

  try {
    const data = host.build(job.input);
    const submit = await fetch(`${host.base}${host.call}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data }),
      signal: controller.signal,
    });
    const submitText = await submit.text();
    let submitted = null;
    try {
      submitted = JSON.parse(submitText);
    } catch {
      submitted = null;
    }
    if (!submit.ok) {
      throw new HostError(
        `The free cloud studio did not accept the request (${submit.status}).`,
        submit.status === 429 ? 'quota' : 'error',
      );
    }
    const eventId = submitted?.event_id;
    if (!eventId) throw new HostError('The free cloud studio did not return a job.', 'error');

    const stream = await fetch(
      `${host.base}${host.call}/${encodeURIComponent(eventId)}`,
      { headers: { Accept: 'text/event-stream' }, signal: controller.signal },
    );
    if (!stream.ok || !stream.body) {
      throw new HostError(`The free cloud studio closed the connection (${stream.status}).`, 'error');
    }

    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let audioUrl = null;

    while (!audioUrl) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');

        const message = parseSseBlock(block);
        if (!message || message.data === 'null') continue;

        if (message.event === 'error') {
          let errorValue = message.data;
          try {
            errorValue = JSON.parse(message.data);
          } catch {
            // Keep the raw text.
          }
          const raw =
            typeof errorValue === 'string'
              ? errorValue
              : errorValue?.error || errorValue?.message || '';
          throw classifyCloudError(raw);
        }

        if (message.event === 'complete') {
          let payload = message.data;
          try {
            payload = JSON.parse(message.data);
          } catch {
            // Keep the raw value.
          }
          audioUrl = extractAudioFromPayload(payload, host.base);
          if (!audioUrl) throw new HostError('The free cloud studio returned no audio.', 'empty');
          controller.abort();
          break;
        }
      }
    }

    if (!audioUrl) {
      if (controller.signal.aborted) throw aborted();
      throw new HostError('The free cloud studio closed the connection before the song finished.', 'error');
    }

    // Fetch the finished audio. The event stream is already closed.
    const audioResponse = await fetch(audioUrl, {
      signal: AbortSignal.timeout(Math.max(5000, Math.min(45000, deadline - Date.now()))),
    });
    if (!audioResponse.ok) {
      throw new HostError(`The cloud audio file could not be downloaded (${audioResponse.status}).`, 'error');
    }
    const audioBytes = Buffer.from(await audioResponse.arrayBuffer());
    if (audioBytes.length < 50_000) {
      throw new HostError('The free cloud studio returned an empty audio file.', 'empty');
    }
    return { buffer: audioBytes, contentType: audioResponse.headers.get('content-type') || '' };
  } catch (error) {
    if (error instanceof HostError) throw error;
    if (controller.signal.aborted) throw aborted();
    const message = error instanceof Error ? error.message : '';
    throw new HostError(message ? `Could not reach the free cloud studio: ${message.slice(0, 160)}` : 'Could not reach the free cloud studio.', 'network');
  } finally {
    clearTimeout(timeout);
  }
}

async function runCloudFastLane(job) {
  const started = Date.now();
  const cloudDeadline = Math.min(job.deadlineAt, started + CLOUD_BUDGET_MS);
  let lastError = null;

  for (const host of CLOUD_HOSTS) {
    if (job.status !== 'processing') return;
    if (Date.now() >= cloudDeadline) break;
    if (host.vocalsOnly && job.input.instrumental) continue;
    try {
      const { buffer, contentType } = await attemptHost(host, job, cloudDeadline);
      completeCloudJob(job, { buffer, contentType });
      return;
    } catch (error) {
      lastError = error instanceof HostError ? error : new HostError('The free cloud studio failed.', 'error');
      console.warn(`[cloud] ${host.id}: ${lastError.code} — ${lastError.message}`);
    }
  }

  const code = lastError?.code || 'timeout';
  const base =
    code === 'quota'
      ? 'The free cloud studios are busy or out of free time right now.'
      : code === 'timeout'
        ? 'The free cloud studio took too long to answer.'
        : lastError?.message || 'The free cloud studio is not available right now.';
  failJob(job, base, code === 'quota' ? 'cloud_quota' : code === 'timeout' ? 'cloud_timeout' : 'cloud_unavailable');
}

/* ------------------------------------------------------------------ */
/*  HTTP API                                                          */
/* ------------------------------------------------------------------ */

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

const rateBuckets = new Map();
function allowRequest(ip) {
  const now = Date.now();
  const key = ip || 'unknown';
  const recent = (rateBuckets.get(key) || []).filter((time) => now - time < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > 400) {
    for (const [bucketKey, times] of rateBuckets) {
      if (!times.length || now - times[times.length - 1] > RATE_LIMIT_WINDOW_MS) {
        rateBuckets.delete(bucketKey);
      }
    }
  }
  return true;
}

app.get('/api/config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    lengths: LENGTHS,
    minSeconds: MIN_SECONDS,
    maxSeconds: MAX_SECONDS,
    minSongSeconds: MIN_SONG_SECONDS,
    generationLimitSeconds: GENERATION_LIMIT_MS / 1000,
    cloudEnabled: CLOUD_ENABLED,
  });
});

app.post('/api/generate', (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const style = String(body.style ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const title = cleanTitle(body.title);
  const instrumental = Boolean(body.instrumental);
  const lyrics = String(body.lyrics ?? '').replace(/\r\n/g, '\n').trim().slice(0, 3000);
  const seconds = clampSeconds(body.seconds);

  if (!style) {
    res.status(400).json({ error: 'Add a style prompt so the studio knows how the song should sound.' });
    return;
  }
  if (!instrumental && !lyrics) {
    res.status(400).json({ error: 'Add your lyrics, or turn on Instrumental to make a song without vocals.' });
    return;
  }
  if (!CLOUD_ENABLED) {
    res.status(503).json({
      code: 'cloud_unavailable',
      error: 'The free cloud studio is turned off right now. Use the local studio instead.',
    });
    return;
  }
  if (!allowRequest(req.ip)) {
    res.status(429).json({ error: 'The cloud fast lane is getting a lot of requests. Wait a few minutes, or use the local studio.' });
    return;
  }

  const job = createJobRecord({ style, title, instrumental, lyrics, seconds });
  res.status(202).json(publicJob(job));
  void runCloudFastLane(job);
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'This cloud song is no longer in the studio.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(publicJob(job));
});

const AUDIO_TYPES = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

app.get('/api/audio/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  const song = job?.status === 'succeeded' ? job.song : null;
  if (!job || !song || !song.file) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'Audio not found.' });
    return;
  }

  const filePath = path.join(AUDIO_DIR, path.basename(song.file));
  if (!fs.existsSync(filePath)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'The audio file is not on this server.' });
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.setHeader('Content-Type', song.contentType || AUDIO_TYPES[ext] || 'application/octet-stream');

  if (req.query.download) {
    const rawName = song.title || 'sonora-song';
    const asciiName = slugify(rawName);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiName}${ext}"; filename*=UTF-8''${encodeURIComponent(`${rawName}${ext}`)}`,
    );
  }

  res.sendFile(
    filePath,
    { dotfiles: 'allow', headers: { 'Cache-Control': 'private, max-age=86400' } },
    (error) => {
      if (error && !res.headersSent) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.status(404).json({ error: 'The audio file could not be loaded right now.' });
      }
    },
  );
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

/* ------------------------------------------------------------------ */
/*  Frontend (Vite in development, built files in production)         */
/* ------------------------------------------------------------------ */

if (IS_PROD) {
  const dist = path.join(ROOT, 'dist');
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    res.sendFile(path.join(dist, 'index.html'));
  });
} else {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    root: ROOT,
    server: { middlewareMode: true, allowedHosts: PREVIEW_HOSTS, hmr: false },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

loadJobs();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Sonora is running at http://localhost:${PORT}`);
  console.log('Song rules: songs 90s or 120s, generation limit 300s.');
  console.log(
    CLOUD_ENABLED
      ? `Cloud fast lane: ${CLOUD_HOSTS.map((host) => host.id).join(', ')} (no key).`
      : 'Cloud fast lane: off. Local browser studio only.',
  );
});
