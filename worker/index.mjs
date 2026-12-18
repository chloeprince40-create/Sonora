/**
 * Sonora public studio (Cloudflare Worker).
 *
 * Serves the built React app and runs the free cloud song lane:
 * no account, no API key. Jobs and audio live in the FILES (R2) bucket.
 * Each client poll advances the job by one host step, so one Worker
 * invocation stays short while the whole song may take a few minutes.
 */

const MIN_SECONDS = 90;
const MAX_SECONDS = 180;
const LENGTHS = [90, 180];
const MIN_SONG_SECONDS = 61;
const GENERATION_LIMIT_MS = 5 * 60 * 1000;
// Leave a 60-second buffer for the audio download and the reply, so a cloud
// song can never run past the five-minute promise.
const CLOUD_BUDGET_MS = 270 * 1000;
const EXPECTED_MS = 45000;
const RATE_WINDOW_MS = 5 * 60 * 1000;
const RATE_MAX = 40;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';

/**
 * Free, no-key public song studios. The order is the rotation order:
 * fast hosts first, then the longer queue, then Hugging Face Spaces.
 */
const HOSTS = [
  {
    id: 'boppy',
    kind: 'boppy',
    label: 'Boppy',
    base: 'https://boppy.me',
    timeoutMs: 40000,
    maxSeconds: 120,
    build(input) {
      const voice = input.instrumental
        ? 'no vocals, purely instrumental arrangement'
        : 'clear expressive lead vocal singing every lyric';
      const caption = `${input.instrumental ? 'instrumental, ' : ''}${input.prompt}, ${voice}, polished studio mix`.slice(0, 600);
      const body = {
        caption,
        model: 'AceStep_1_5_XL_Turbo_INT8',
        duration: input.seconds,
        bpm: extractBpm(input.prompt),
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
    label: 'OpenSoundBox',
    base: 'https://opensoundbox.com',
    timeoutMs: 120000,
    maxSeconds: 180,
    maxLyrics: 3000,
    vocalsOnly: true,
  },
  {
    id: 'opensoundbox-ru',
    kind: 'osb',
    label: 'OpenSoundBox (RU)',
    base: 'https://opensoundbox.ru',
    timeoutMs: 120000,
    maxSeconds: 180,
    maxLyrics: 3000,
    vocalsOnly: true,
  },
  {
    id: 'aisearch',
    kind: 'aisearch',
    label: 'AI Search Music',
    base: 'https://aisearch.ru',
    timeoutMs: 180000,
    maxSeconds: 180,
  },
  {
    id: 'hf-ace-v15-jam',
    kind: 'hf',
    label: 'ACE-Step 1.5 Jam (Hugging Face)',
    base: 'https://victor-ace-step-jam.hf.space',
    call: '/gradio_api/call/generate',
    timeoutMs: 50000,
    build(input) {
      const tags = `${input.instrumental ? 'instrumental, no vocals, ' : ''}${input.prompt}, clear expressive lead vocal singing every lyric, polished studio mix`.slice(0, 600);
      return [tags, input.instrumental ? '' : input.lyrics, input.seconds, 30, 7, -1, '', 0.8];
    },
  },
  {
    id: 'hf-ace-v15-turbo',
    kind: 'hf',
    label: 'ACE-Step Turbo (Hugging Face)',
    base: 'https://timefractal-ace-step-turbo-music-gen.hf.space',
    call: '/gradio_api/call/generate_music',
    timeoutMs: 50000,
    build(input) {
      const tags = `${input.instrumental ? 'instrumental, no vocals, ' : ''}${input.prompt}, clear expressive lead vocal, polished studio mix`.slice(0, 600);
      return [tags, input.instrumental ? '' : input.lyrics, input.seconds, Math.floor(Math.random() * 1000000), 12];
    },
  },
  {
    id: 'ace-song-maker',
    kind: 'hf',
    label: 'ACE-Step Song Maker (Hugging Face)',
    base: 'https://yuknassty-ace-step-1-5-song-maker.hf.space',
    call: '/gradio_api/call/generate',
    timeoutMs: 50000,
    build(input) {
      const tags = `${input.instrumental ? 'instrumental, no vocals, ' : ''}${input.prompt}, clear expressive lead vocal singing every lyric, polished studio mix`.slice(0, 600);
      return [
        tags,
        input.instrumental ? '' : input.lyrics,
        input.seconds,
        0,
        true,
        extractBpm(input.prompt),
        'C major',
        '4',
        input.language || 'en',
        30,
        3,
        1,
        true,
      ];
    },
  },
  {
    id: 'ace-step-demo',
    kind: 'hf',
    label: 'ACE-Step 1.5 Demo (Hugging Face)',
    base: 'https://frankerrr-ace-step-1-5-demo.hf.space',
    call: '/gradio_api/call/generate',
    timeoutMs: 45000,
    build(input) {
      const prompt = `${input.instrumental ? 'instrumental, no vocals, ' : 'clear expressive lead vocal, '}${input.prompt}, polished studio mix`.slice(0, 600);
      return [
        prompt,
        input.instrumental ? '' : input.lyrics,
        input.language || 'en',
        input.seconds,
        -1,
        null,
        'Auto',
        'Auto',
        true,
        0.85,
        30,
        3,
        input.instrumental,
      ];
    },
  },
  {
    id: 'hf-kiku-15',
    kind: 'hf',
    label: 'Kiku ACE-Step 1.5 (Hugging Face)',
    base: 'https://reubencf-kiku-ace-step-15.hf.space',
    call: '/gradio_api/call/song',
    timeoutMs: 45000,
    build(input) {
      return [input.prompt.slice(0, 600), input.instrumental ? '' : input.lyrics, input.seconds, -1, ''];
    },
  },
  {
    id: 'hf-kiku-v1',
    kind: 'hf',
    label: 'Kiku ACE-Step (Hugging Face)',
    base: 'https://reubencf-kiku-ace-step.hf.space',
    call: '/gradio_api/call/generate',
    timeoutMs: 180000,
    maxSeconds: 180,
    build(input) {
      const prompt = `${input.instrumental ? 'instrumental, no vocals, ' : 'clear expressive lead vocal, '}${input.prompt}, polished studio mix`.slice(0, 600);
      return [prompt, input.instrumental ? '' : input.lyrics, input.seconds, 30, 7, -1];
    },
  },
];
const HF_ORDER = ['hf-kiku-v1', 'hf-kiku-15', 'ace-song-maker', 'hf-ace-v15-jam', 'hf-ace-v15-turbo', 'ace-step-demo'];
const HOST_COOLDOWNS = new Map();
const COOLDOWN_MS = 10 * 60 * 1000;
const MANUAL_HOST_MAX_ATTEMPTS = 2;
function manualHostMaxAttempts(host) {
  // Slow hosts get one attempt to leave room for fallback; fast hosts get two.
  return host && host.timeoutMs > 150000 ? 1 : MANUAL_HOST_MAX_ATTEMPTS;
}

const firstHfIndex = HOSTS.findIndex((host) => host.kind === 'hf');
if (firstHfIndex >= 0) {
  const hfHosts = HOSTS.filter((host) => host.kind === 'hf').sort(
    (a, b) => HF_ORDER.indexOf(a.id) - HF_ORDER.indexOf(b.id),
  );
  HOSTS.splice(firstHfIndex, hfHosts.length, ...hfHosts);
}

const HOST_META = {
  boppy: { model: 'ace-step-1.5-xl-turbo', modelName: 'ACE-Step 1.5 XL Turbo' },
  opensoundbox: { model: 'opensoundbox', modelName: 'OpenSoundBox' },
  'opensoundbox-ru': { model: 'opensoundbox', modelName: 'OpenSoundBox' },
  aisearch: { model: 'aisearch', modelName: 'AI Search Music' },
  'hf-ace-v15-jam': { model: 'ace-step-1.5', modelName: 'ACE-Step 1.5' },
  'hf-ace-v15-turbo': { model: 'ace-step-1.5-turbo', modelName: 'ACE-Step 1.5 Turbo' },
  'ace-song-maker': { model: 'ace-step-1.5', modelName: 'ACE-Step 1.5' },
  'ace-step-demo': { model: 'ace-step-1.5-turbo', modelName: 'ACE-Step 1.5 Turbo' },
  'hf-kiku-15': { model: 'ace-step-1.5', modelName: 'ACE-Step 1.5' },
  'hf-kiku-v1': { model: 'ace-step-1.5', modelName: 'ACE-Step 1.5' },
};
for (const host of HOSTS) {
  const meta = HOST_META[host.id] || { model: host.id, modelName: host.label };
  host.model = meta.model;
  host.modelName = meta.modelName;
  host.quality = 50;
  if (!host.maxSeconds) host.maxSeconds = 120;
  if (!host.maxLyrics) host.maxLyrics = 3000;
  host.suspect = false;
}
const HOST_FAILURES = new Map();
const DROPPED_HOSTS = new Map([
  ['boppy', { reason: 'Failed real generation (timed out).', droppedAt: 0 }],
  ['hf-ace-v15-turbo', { reason: 'Failed real generation (timed out).', droppedAt: 0 }],
  ['ace-step-demo', { reason: 'Failed real generation (timed out).', droppedAt: 0 }],
  ['hf-kiku-15', { reason: 'Failed real generation (timed out).', droppedAt: 0 }],
  ['ace-song-maker', { reason: 'Failed real generation (timed out).', droppedAt: 0 }],
  ['hf-ace-v15-jam', { reason: 'Failed real generation (timed out).', droppedAt: 0 }],
]);
const PROBE_INTERVAL_MS = 15 * 60 * 1000;
function droppedInfo(hostId) {
  const value = DROPPED_HOSTS.get(hostId);
  if (!value) return null;
  return typeof value === 'string' ? { reason: value, droppedAt: 0 } : value;
}
function isHostDropped(hostId) {
  return DROPPED_HOSTS.has(hostId);
}
function dropHost(hostId, reason) {
  DROPPED_HOSTS.set(hostId, { reason: reason || 'Failed real generation.', droppedAt: Date.now() });
  const host = HOSTS.find((item) => item.id === hostId);
  if (host) host.suspect = true;
}
function reviveHost(hostId) {
  DROPPED_HOSTS.delete(hostId);
  HOST_FAILURES.delete(hostId);
  HOST_COOLDOWNS.delete(hostId);
  const host = HOSTS.find((item) => item.id === hostId);
  if (host) host.suspect = false;
}
function recordHostFailure(hostId, code) {
  const isHard = code && !['quota', 'busy'].includes(code);
  if (!isHard) {
    // Quota/busy: cooldown only, never drop.
    HOST_COOLDOWNS.set(hostId, Date.now() + COOLDOWN_MS);
    return;
  }
  const count = (HOST_FAILURES.get(hostId) || 0) + 1;
  HOST_FAILURES.set(hostId, count);
  const host = HOSTS.find((item) => item.id === hostId);
  if (count >= 5) {
    if (host) host.suspect = true;
    dropHost(hostId, 'Failed real generation (5 tries).');
  }
}
function recordHostSuccess(hostId) {
  HOST_FAILURES.delete(hostId);
  reviveHost(hostId);
}
function hostDroppedAndNotDue(hostId) {
  const info = droppedInfo(hostId);
  if (!info) return false;
  // Allow a single probe after the interval.
  return Date.now() - (info.droppedAt || 0) < PROBE_INTERVAL_MS;
}
function hostBusy(host) {
  const cooldownUntil = HOST_COOLDOWNS.get(host.id);
  if (cooldownUntil && Date.now() < cooldownUntil) return true;
  if (host.suspect && !isHostDropped(host.id)) return true;
  if ((HOST_FAILURES.get(host.id) || 0) >= 3) return true;
  return false;
}
// Keep HOSTS in Auto order: fast proven hosts first, then Hugging Face Spaces.

/* ------------------------------------------------------------------ */
/*  Small helpers                                                     */
/* ------------------------------------------------------------------ */

class HostError extends Error {
  constructor(message, code = 'cloud_error') {
    super(message);
    this.code = code;
  }
}

function asHostError(error) {
  if (error instanceof HostError) return error;
  const message = error instanceof Error ? error.message : String(error || '');
  return new HostError(
    message ? `Could not reach the free cloud studio: ${message.slice(0, 160)}` : 'Could not reach the free cloud studio.',
    'network',
  );
}

function classifyCloudError(raw, status = 0) {
  const text = String(raw ?? '').trim();
  const lower = text.toLowerCase();
  if (
    status === 429 ||
    /quota|exceeded|gpu runs limit|zerogpu|daily|burst|sign.?up|sign.?in|nuzhen_vhod|credit|limit|too many requests|rate.?limit|\b429\b|бесплатн|лимит|войд|популярн/.test(lower)
  ) {
    return new HostError('The free cloud studios are busy or out of free time right now.', 'quota');
  }
  if (/queue|busy|overload|capacity|full|too many|try again later|unavailable|starting|boot|недоступ|очередь|занят|подожд/i.test(lower)) {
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

function cleanTitle(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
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
  if (!Number.isFinite(raw)) return 90;
  return Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(raw)));
}

function truncateLyrics(lyrics, maxChars) {
  const text = String(lyrics || '');
  const limit = Number(maxChars) || text.length;
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastBreak = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'));
  if (lastBreak > limit * 0.6) return cut.slice(0, lastBreak + 1).trim();
  return cut.trim();
}

function hostInput(job, host) {
  const seconds = Math.min(job.input.seconds, host?.maxSeconds || job.input.seconds);
  const lyrics = job.input.instrumental ? job.input.lyrics : truncateLyrics(job.input.lyrics, host?.maxLyrics || 3000);
  return { ...job.input, seconds, lyrics };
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

function hasCyrillic(text) {
  return /[\u0400-\u04FF]/.test(String(text || ''));
}

function voiceHint(style) {
  const lower = String(style || '').toLowerCase();
  if (/\b(duet|male and female|both voices)\b/.test(lower)) return 'duet';
  if (/\b(female|woman|girl)\b/.test(lower)) return 'zhen';
  if (/\b(male|man|boy)\b/.test(lower)) return 'muzh';
  if (/\bshe\b/.test(lower)) return 'zhen';
  if (/\bher\b/.test(lower)) return 'zhen';
  if (/\bhe\b/.test(lower)) return 'muzh';
  if (/\bhis\b/.test(lower)) return 'muzh';
  return 'avto';
}

function voiceText(style) {
  const voice = voiceHint(style);
  if (voice === 'zhen') return 'clear expressive female lead vocal';
  if (voice === 'muzh') return 'clear expressive male lead vocal';
  if (voice === 'duet') return 'expressive male and female duet vocals';
  return 'clear expressive lead vocal';
}

function detectLanguage(lyrics, style) {
  const text = `${lyrics || ''} ${style || ''}`.toLowerCase();
  // Check the most specific scripts first so French (ç, é) does not win
  // over Spanish (ñ, ¿, ¡) or Portuguese (ã, õ).
  if (/[ñ¿¡]/.test(text)) return 'es';
  if (/[ãõ]/.test(text)) return 'pt';
  if (/[äöüß]/.test(text)) return 'de';
  if (/[àâçéèêëîïôûùüÿœ]/.test(text)) return 'fr';
  if (/[áéíóú]/.test(text) && !/[ñ¿¡]/.test(text) && !/[ãõ]/.test(text)) return 'es';
  if (/[àèìòù]/.test(text)) return 'it';
  if (/[ç]/.test(text) && /[ãõ]/.test(text)) return 'pt';
  // Word-based fallbacks: Portuguese before Spanish.
  if (/\b(não|você|voces|está|estao|são|também|ação|coração|obrigado|obrigada|olá)\b/.test(text)) return 'pt';
  if (/\b(el|la|los|las|que|por|para|con|son|una|un|del|al)\b/.test(text)) return 'es';
  if (/\b(je|tu|nous|vous|les|des|une|pas|pour|dans|avec|elle|ils)\b/.test(text)) return 'fr';
  if (/\b(der|die|das|und|nicht|mit|eine)\b/.test(text)) return 'de';
  if (/\b(il|di|che|non|per|con|sono)\b/.test(text)) return 'it';
  return 'en';
}

function enhanceStyle(style, instrumental, lyrics) {
  const base = String(style || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const lower = base.toLowerCase();
  const additions = [];
  if (/\b(synth|electro|dream|neon|wave)\b/.test(lower)) additions.push('polished synth production, shimmering pads, gated drums, wide stereo');
  else if (/\b(rock|guitar|band)\b/.test(lower)) additions.push('tight drums, electric guitar, bass, live band feel, punchy mix');
  else if (/\b(hip|rap|trap|drill)\b/.test(lower)) additions.push('heavy 808 bass, crisp hi-hats, rhythmic flow, punchy mix');
  else if (/\b(r&b|rnb|soul)\b/.test(lower)) additions.push('warm bass, smooth keys, groove, lush harmonies');
  else if (/\b(country|folk|acoustic)\b/.test(lower)) additions.push('acoustic guitar, warm bass, natural room, gentle drums');
  else if (/\b(jazz|lounge)\b/.test(lower)) additions.push('upright bass, brushed drums, piano, warm room');
  else if (/\b(cinematic|orchestral|film)\b/.test(lower)) additions.push('strings, cinematic drums, wide mix, epic build');
  else if (/\b(lo-?fi|chill)\b/.test(lower)) additions.push('soft drums, warm chords, tape hiss, gentle groove');
  else additions.push('polished studio production, balanced mix');
  if (!/\b\d{2,3}\s*bpm\b/.test(lower)) additions.push('110 bpm');
  if (!/mix|master|production/.test(lower)) additions.push('radio-ready mix');
  const vocalDir = instrumental ? 'instrumental, no vocals' : `${voiceText(base)}, singing every lyric clearly, natural phrasing, harmonies on the chorus`;
  return `${instrumental ? 'instrumental, no vocals, ' : ''}${base}, ${vocalDir}, ${additions.join(', ')}`.slice(0, 600);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

function timedFetch(url, options = {}, ms = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, ms));
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function saveCookies(response, jar) {
  let list = [];
  try {
    if (typeof response.headers.getSetCookie === 'function') list = response.headers.getSetCookie();
  } catch {
    list = [];
  }
  if (!list.length) {
    const raw = response.headers.get('set-cookie');
    if (raw) list = [raw];
  }
  for (const raw of list || []) {
    const pair = String(raw).split(';')[0];
    const index = pair.indexOf('=');
    if (index > 0) jar[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
  }
}

function cookieHeader(jar) {
  return Object.entries(jar || {})
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

/* ------------------------------------------------------------------ */
/*  Song length check (WAV and MP3, no Node APIs)                     */
/* ------------------------------------------------------------------ */

function ascii(bytes, start, end) {
  let out = '';
  for (let i = start; i < end && i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

function wavDurationSeconds(bytes) {
  try {
    if (!bytes || bytes.length < 44) return null;
    if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 12) !== 'WAVE') return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 12;
    let byteRate = 0;
    let dataSize = 0;
    while (offset + 8 <= bytes.length) {
      const id = ascii(bytes, offset, offset + 4);
      const size = view.getUint32(offset + 4, true);
      if (id === 'fmt ' && offset + 20 <= bytes.length) {
        byteRate = view.getUint32(offset + 16, true);
      } else if (id === 'data') {
        dataSize = Math.min(size, bytes.length - offset - 8);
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

function mp3DurationSeconds(bytes) {
  try {
    if (!bytes || bytes.length < 128) return null;
    let offset = 0;
    if (ascii(bytes, 0, 3) === 'ID3' && bytes.length >= 10) {
      const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
      offset = Math.min(bytes.length, 10 + size);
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
    while (offset + 4 <= bytes.length && frames < 200000) {
      if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) {
        offset += 1;
        continue;
      }
      const version = (bytes[offset + 1] >> 3) & 3;
      const layer = (bytes[offset + 1] >> 1) & 3;
      if (version === 1 || layer !== 1) {
        offset += 1;
        continue;
      }
      const bitrateIndex = (bytes[offset + 2] >> 4) & 15;
      const rateIndex = (bytes[offset + 2] >> 2) & 3;
      const padding = (bytes[offset + 2] >> 1) & 1;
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
      offset += frameLength;
      frames += 1;
    }
    return frames >= 10 ? seconds : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*  Gradio (Hugging Face Spaces) helpers                              */
/* ------------------------------------------------------------------ */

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
    if (/^data:audio\//i.test(value)) return value;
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

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function bytesFromAudioUrl(url, headers, ms = 30000) {
  if (/^data:audio\//i.test(url)) {
    const comma = url.indexOf(',');
    if (comma < 0) throw new HostError('The free cloud studio returned no audio.', 'empty');
    const meta = url.slice(0, comma);
    const body = url.slice(comma + 1);
    const contentType = (meta.match(/^data:([^;,]+)/i) || [])[1] || 'audio/wav';
    const bytes = /;base64/i.test(meta) ? base64ToBytes(body) : new TextEncoder().encode(decodeURIComponent(body));
    return { bytes, contentType };
  }
  const response = await timedFetch(url, { headers: { 'User-Agent': BROWSER_UA, Accept: 'audio/*', ...headers } }, ms);
  if (!response.ok) {
    throw new HostError(`The cloud audio file could not be downloaded (${response.status}).`, 'error');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { bytes, contentType: response.headers.get('content-type') || 'audio/mpeg' };
}

/* ------------------------------------------------------------------ */
/*  Host steps                                                        */
/* ------------------------------------------------------------------ */

async function boppySubmit(job, host, deadline) {
  const headers = {
    Origin: host.base,
    Referer: `${host.base}/create`,
    'User-Agent': BROWSER_UA,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  let response;
  let text = '';
  try {
    response = await timedFetch(
      `${host.base}/api/generate`,
      { method: 'POST', headers, body: JSON.stringify(host.build(hostInput(job, host))) },
      Math.min(10000, deadline - Date.now()),
    );
    text = await response.text();
  } catch (error) {
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    throw new HostError(`Could not reach the free cloud studio: ${(error?.message || '').slice(0, 160)}`, 'network');
  }
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!response.ok) throw classifyCloudError(data?.error || text, response.status);
  const jobId = data?.jobId || data?.job_id || data?.id;
  if (!jobId) throw new HostError('The free cloud studio did not return a job.', 'error');
  return { hostId: host.id, kind: host.kind, jobId: String(jobId) };
}

async function boppyPoll(state, host, deadline) {
  const headers = {
    Origin: host.base,
    Referer: `${host.base}/create`,
    'User-Agent': BROWSER_UA,
    Accept: 'application/json',
  };
  let response;
  let text = '';
  try {
    response = await timedFetch(
      `${host.base}/api/generate/jobs/${encodeURIComponent(state.jobId)}`,
      { headers },
      Math.min(10000, Math.max(1000, deadline - Date.now())),
    );
    text = await response.text();
  } catch (error) {
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    return { pending: true };
  }
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (response.status === 429 || response.status === 403) {
    throw classifyCloudError(data?.error || text || 'quota', 429);
  }
  if (!response.ok) {
    if (response.status >= 500) return { pending: true };
    throw classifyCloudError(data?.error || text || `closed the job (${response.status})`);
  }
  const status = String(data?.status || '').toLowerCase();
  if (status === 'done' || status === 'succeeded' || status === 'completed') {
    const audioUrl = data?.audioUrl || data?.audio_url || data?.url || data?.resultUrl;
    if (!audioUrl) throw new HostError('The free cloud studio returned no audio.', 'empty');
    const absolute = /^https?:\/\//i.test(audioUrl) ? audioUrl : `${host.base}${audioUrl.startsWith('/') ? '' : '/'}${audioUrl}`;
    const audio = await bytesFromAudioUrl(absolute, { Origin: host.base, Referer: `${host.base}/create` }, 20000);
    if (audio.bytes.length < 50_000) throw new HostError('The free cloud studio returned an empty audio file.', 'empty');
    return {
      done: true,
      bytes: audio.bytes,
      contentType: audio.contentType,
      actualSeconds: typeof data?.duration === 'number' && data.duration > 0 ? data.duration : undefined,
    };
  }
  if (status === 'failed' || status === 'error' || status === 'canceled') {
    throw classifyCloudError(typeof data?.error === 'string' ? data.error : data?.message || text || 'failed');
  }
  return { pending: true };
}

function osbBuild(job, host) {
  const input = hostInput(job, host);
  const voice = voiceHint(input.prompt);
  return {
    tool_slug: 'pesnya',
    lyrics: input.instrumental ? '' : input.lyrics,
    zhanr: 'svoj',
    golos: voice,
    sekund: String(input.seconds),
    opisanie: input.prompt,
    svoj: '1',
  };
}

async function osbPost(host, state, fields, timeoutMs) {
  const form = new FormData();
  form.append('tool_slug', 'pesnya');
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value));
  const headers = {
    Origin: host.base,
    Referer: `${host.base}/`,
    'User-Agent': BROWSER_UA,
    Accept: 'application/json',
  };
  const cookie = cookieHeader(state.cookies);
  if (cookie) headers.Cookie = cookie;
  const response = await timedFetch(
    `${host.base}/`,
    { method: 'POST', headers, body: form, redirect: 'manual' },
    timeoutMs,
  );
  saveCookies(response, state.cookies);
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { response, text, data };
}

async function osbSubmit(job, host, deadline) {
  const state = { hostId: host.id, kind: host.kind, cookies: {} };
  let result;
  try {
    result = await osbPost(host, state,       { async_action: 'submit', etap: 'pesnya', ...osbBuild(job, host) }, Math.min(10000, deadline - Date.now()));
  } catch (error) {
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    throw new HostError(`Could not reach the free cloud studio: ${(error?.message || '').slice(0, 160)}`, 'network');
  }
  const { response, text, data } = result;
  if (!response.ok && response.status !== 302 && response.status !== 303) {
    throw classifyCloudError(data?.error || text, response.status);
  }
  if (data?.nuzhen_vhod) {
    throw new HostError('The free cloud studio needs a sign-in right now (its free daily limit may be used).', 'quota');
  }
  if (data?.error) throw classifyCloudError(String(data.error));
  const taskId = Array.isArray(data?.varianty) && data.varianty.length ? data.varianty[0] : data?.task_id;
  if (!taskId) throw new HostError('The free cloud studio did not return a job.', 'error');
  state.taskId = String(taskId);
  return state;
}

async function osbPoll(state, host, deadline) {
  let result;
  try {
    result = await osbPost(
      host,
      state,
      { async_action: 'poll', etap: 'pesnya', task_id: state.taskId },
      Math.min(10000, Math.max(1000, deadline - Date.now())),
    );
  } catch (error) {
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    return { pending: true };
  }
  const data = result.data || {};
  const status = String(data.status || '').toLowerCase();
  if (data.nuzhen_vhod) {
    throw new HostError('The free cloud studio needs a sign-in right now (its free daily limit may be used).', 'quota');
  }
  if (status === 'completed') {
    const audioPath = data.skachat || data.audio;
    if (!audioPath) throw new HostError('The free cloud studio returned no audio.', 'empty');
    const absolute = /^https?:\/\//i.test(audioPath) ? audioPath : `${host.base}${audioPath.startsWith('/') ? '' : '/'}${audioPath}`;
    const cookie = cookieHeader(state.cookies);
    const headers = { Origin: host.base, Referer: `${host.base}/`, 'User-Agent': BROWSER_UA };
    if (cookie) headers.Cookie = cookie;
    const audio = await bytesFromAudioUrl(absolute, headers, Math.min(30000, Math.max(5000, deadline - Date.now())));
    if (audio.bytes.length < 50_000) throw new HostError('The free cloud studio returned an empty audio file.', 'empty');
    return {
      done: true,
      bytes: audio.bytes,
      contentType: audio.contentType,
      actualSeconds: typeof data.sekund === 'number' && data.sekund > 0 ? data.sekund : undefined,
    };
  }
  if (status === 'failed') {
    throw classifyCloudError(String(data.error || 'The free cloud studio could not finish this song.'));
  }
  if (data.error && !status) throw classifyCloudError(String(data.error));
  return { pending: true };
}

function aisearchHeaders(state, extra = {}) {
  const headers = {
    'User-Agent': BROWSER_UA,
    Accept: 'application/json, text/plain, */*',
    Origin: 'https://aisearch.ru',
    Referer: 'https://aisearch.ru/aimedia/music',
    ...extra,
  };
  const cookie = cookieHeader(state.cookies);
  if (cookie) headers.Cookie = cookie;
  return headers;
}

async function aisearchSubmit(job, host, deadline) {
  const state = { hostId: host.id, kind: host.kind, cookies: {} };
  const input = hostInput(job, host);
  try {
    // Visitor cookie: the job file download is tied to this session.
    const page = await timedFetch(`${host.base}/aimedia/music`, { headers: { 'User-Agent': BROWSER_UA } }, Math.min(10000, Math.max(2000, deadline - Date.now())));
    await page.text();
    saveCookies(page, state.cookies);

    const statusResponse = await timedFetch(
      `${host.base}/api/music/generations/status`,
      { headers: aisearchHeaders(state) },
      Math.min(10000, Math.max(1000, deadline - Date.now())),
    );
    const status = await statusResponse.json().catch(() => null);
    if (status && status.available === false) {
      throw new HostError('The free cloud studio is busy right now.', 'busy');
    }
    if (status && typeof status.eta_sec === 'number' && status.eta_sec > 175) {
      throw new HostError('The free cloud studio is busy right now.', 'busy');
    }

    const caption = `${input.instrumental ? 'instrumental, no vocals, ' : ''}${input.prompt}, ${voiceText(input.prompt)}`.slice(0, 500);
    const payload = {
      caption,
      lyrics: input.instrumental ? '' : input.lyrics,
      instrumental: input.instrumental,
      vocal_language: input.language && input.language !== 'auto' ? input.language : hasCyrillic(input.lyrics) ? 'ru' : 'en',
      duration_sec: input.seconds,
      variants: 1,
      format: 'mp3',
    };
    const response = await timedFetch(
      `${host.base}/api/music/generations`,
      { method: 'POST', headers: aisearchHeaders(state, { 'Content-Type': 'application/json' }), body: JSON.stringify(payload) },
      Math.min(10000, Math.max(1000, deadline - Date.now())),
    );
    saveCookies(response, state.cookies);
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!response.ok) {
      const raw = data?.error || text;
      if (/limit|лимит|доступ|законч|популярн|очеред/i.test(String(raw))) {
        throw new HostError('The free cloud studio is busy or out of free time right now.', 'quota');
      }
      throw classifyCloudError(raw, response.status);
    }
    if (!data?.job_id) throw classifyCloudError(data?.error || text || 'no job');
    state.jobId = String(data.job_id);
    return state;
  } catch (error) {
    if (error instanceof HostError) throw error;
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    throw new HostError(`Could not reach the free cloud studio: ${(error?.message || '').slice(0, 160)}`, 'network');
  }
}

async function aisearchPoll(state, host, deadline) {
  let response;
  let text = '';
  try {
    response = await timedFetch(
      `${host.base}/api/music/generations/${encodeURIComponent(state.jobId)}`,
      { headers: aisearchHeaders(state, { Accept: '*/*' }) },
      Math.min(10000, Math.max(1000, deadline - Date.now())),
    );
    text = await response.text();
  } catch (error) {
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    return { pending: true };
  }
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (response.status === 404) {
    throw new HostError('The free cloud studio closed the job (404).', 'error');
  }
  if (!response.ok) {
    if (response.status >= 500) return { pending: true };
    throw classifyCloudError(data?.error || text, response.status);
  }
  const status = String(data?.status || '').toLowerCase();
  if (status === 'done') {
    const result = Array.isArray(data.results) && data.results.length ? data.results[0] : null;
    if (!result) throw new HostError('The free cloud studio returned no audio.', 'empty');
    const url = `${host.base}/api/music/generations/${encodeURIComponent(state.jobId)}/file?v=${encodeURIComponent(String(result.variant))}`;
    const audio = await bytesFromAudioUrl(
      url,
      { Referer: 'https://aisearch.ru/aimedia/music', Cookie: cookieHeader(state.cookies) },
      Math.min(30000, Math.max(5000, deadline - Date.now())),
    );
    if (audio.bytes.length < 50_000) throw new HostError('The free cloud studio returned an empty audio file.', 'empty');
    return {
      done: true,
      bytes: audio.bytes,
      contentType: audio.contentType || 'audio/mpeg',
      actualSeconds: typeof result.duration_sec === 'number' && result.duration_sec > 0 ? result.duration_sec : undefined,
    };
  }
  if (status === 'failed' || status === 'error') {
    throw classifyCloudError(String(data?.error || 'The free cloud studio could not finish this song.'));
  }
  return { pending: true };
}

async function hfRun(job, host, deadline) {
  const remaining = () => deadline - Date.now();
  const data = host.build(hostInput(job, host));
  let submit;
  let submitText = '';
  try {
    submit = await timedFetch(
      `${host.base}${host.call}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': BROWSER_UA }, body: JSON.stringify({ data }) },
      Math.min(8000, Math.max(1000, remaining())),
    );
    submitText = await submit.text();
  } catch (error) {
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    throw new HostError(`Could not reach the free cloud studio: ${(error?.message || '').slice(0, 160)}`, 'network');
  }
  let submitted = null;
  try {
    submitted = JSON.parse(submitText);
  } catch {
    submitted = null;
  }
  if (!submit.ok) {
    throw classifyCloudError(submitted?.error || submitText || `HTTP ${submit.status}`, submit.status);
  }
  if (submitted?.error) throw classifyCloudError(String(submitted.error));
  const eventId = submitted?.event_id;
  if (!eventId) throw new HostError('The free cloud studio did not return a job.', 'error');

  const controller = new AbortController();
  // Keep one public poll under the platform's request time limit. If a Space
  // is still busy after 20 seconds, the next host gets its turn.
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Math.min(30000, remaining())));
  try {
    const stream = await fetch(`${host.base}${host.call}/${encodeURIComponent(eventId)}`, {
      headers: { Accept: 'text/event-stream', 'User-Agent': BROWSER_UA },
      signal: controller.signal,
    });
    if (!stream.ok || !stream.body) {
      throw new HostError(`The free cloud studio closed the connection (${stream.status}).`, 'error');
    }
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let audioUrl = null;
    let lastError = null;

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
        if (!message) continue;
        if (message.event === 'error') {
          const raw = message.data === 'null' ? '' : message.data;
          lastError = raw;
          try {
            const parsed = JSON.parse(raw);
            lastError = typeof parsed === 'string' ? parsed : parsed?.error || parsed?.message || '';
          } catch {
            // Keep raw text.
          }
          audioUrl = null;
          if (!controller.signal.aborted) controller.abort();
          break;
        }
        if (message.event === 'complete') {
          if (message.data === 'null') continue;
          let payload = message.data;
          try {
            payload = JSON.parse(message.data);
          } catch {
            // Keep the string payload.
          }
          audioUrl = extractAudioFromPayload(payload, host.base);
          if (!audioUrl) throw new HostError('The free cloud studio returned no audio.', 'empty');
          controller.abort();
          break;
        }
      }
    }

    if (lastError !== null) {
      throw lastError
        ? classifyCloudError(lastError)
        : new HostError('The free cloud studio is busy or out of free time right now.', 'quota');
    }
    if (!audioUrl) {
      if (controller.signal.aborted) throw new HostError('The free cloud studio did not answer in time.', 'timeout');
      throw new HostError('The free cloud studio closed the connection before the song finished.', 'error');
    }
    try {
      await reader.cancel();
    } catch {
      // Stream is already closed.
    }
    const audio = await bytesFromAudioUrl(audioUrl, { Referer: `${host.base}/` }, Math.min(30000, Math.max(5000, remaining())));
    if (audio.bytes.length < 50_000) throw new HostError('The free cloud studio returned an empty audio file.', 'empty');
    return { done: true, bytes: audio.bytes, contentType: audio.contentType || 'audio/mpeg' };
  } catch (error) {
    if (error instanceof HostError) throw error;
    if (controller.signal.aborted) {
      throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    }
    if (error?.name === 'AbortError') throw new HostError('The free cloud studio did not answer in time.', 'timeout');
    throw new HostError(`Could not reach the free cloud studio: ${(error?.message || '').slice(0, 160)}`, 'network');
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/*  Job lifecycle                                                     */
/* ------------------------------------------------------------------ */

function jobKey(id) {
  return `jobs/${id}.json`;
}

async function loadJob(env, id) {
  const object = await env.FILES.get(jobKey(id));
  if (!object) return null;
  try {
    return await object.json();
  } catch {
    return null;
  }
}

async function saveJob(env, job) {
  job.updatedAt = Date.now();
  await env.FILES.put(jobKey(job.id), JSON.stringify(job));
}

function progressFor(job) {
  if (job.status === 'succeeded') return 100;
  if (job.status === 'failed') return typeof job.progress === 'number' ? job.progress : 0;
  const elapsed = Date.now() - job.createdAt;
  const ratio = elapsed / Math.max(15000, job.expectedMs || EXPECTED_MS);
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
    requestedSeconds: song.requestedSeconds,
    durationAdjusted: song.durationAdjusted,
    createdAt: song.createdAt,
    audioUrl: `/api/audio/${song.id}?v=${song.createdAt}`,
    downloadUrl: `/api/audio/${song.id}?v=${song.createdAt}&download=1`,
    fileName: song.fileName,
    provider: song.provider,
    engine: song.engine,
    host: song.host,
    fallbackFrom: song.fallbackFrom,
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
    host: job.hostUsed || null,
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
  job.hostState = null;
}

function failFromLastError(job) {
  const code = job.busySeen === true ? 'busy' : (job.lastError?.code || 'timeout');
  const base =
    code === 'quota' || code === 'busy'
      ? 'All free studios are busy right now. Try again in a minute, or pick another model.'
      : code === 'timeout' || code === 'deadline'
        ? 'All free studios took too long to answer. Try again in a minute, or pick another model.'
        : 'All free studios could not finish this song. Try again in a minute, or pick another model.';
  failJob(job, base, code === 'quota' || code === 'busy' ? 'cloud_quota' : code === 'timeout' || code === 'deadline' ? 'cloud_timeout' : 'cloud_unavailable');
}

async function completeJob(env, job, { bytes, contentType, actualSeconds }) {
  if (job.status !== 'processing') return;
  const wavSeconds = wavDurationSeconds(bytes);
  const mp3Seconds = wavSeconds === null ? mp3DurationSeconds(bytes) : null;
  const isWav = wavSeconds !== null || /wav/i.test(contentType || '');
  const stated = Number.isFinite(actualSeconds) && actualSeconds > 0 ? actualSeconds : null;
  const measured = wavSeconds ?? mp3Seconds ?? stated ?? job.input.seconds;
  if (measured < MIN_SONG_SECONDS) {
    throw new HostError(
      `The free cloud studio returned a ${Math.round(measured)}-second clip. Sonora only keeps songs longer than one minute.`,
      'too_short',
    );
  }
  const ext = isWav ? 'wav' : 'mp3';
  const file = `${job.id}.${ext}`;
  const title = job.input.title || deriveTitle(job.input.lyrics, job.input.instrumental);
  const type = ext === 'wav' ? 'audio/wav' : /mpeg|mp3/i.test(contentType || '') ? 'audio/mpeg' : contentType || 'audio/mpeg';
  const usedHost = HOSTS.find((item) => item.id === job.hostUsed);
  const engineName = usedHost?.modelName || usedHost?.label || job.hostUsed || 'cloud';
  try {
    await env.FILES.put(`audio/${file}`, bytes, { httpMetadata: { contentType: type } });
  } catch (error) {
    failJob(job, 'The song was made, but it could not be saved. Please try again.', 'storage');
    console.warn('[sonora] audio save failed:', error?.message || error);
    return;
  }
  job.song = {
    id: job.id,
    title,
    style: job.input.prompt,
    lyrics: job.input.instrumental ? '' : job.input.lyrics,
    instrumental: job.input.instrumental,
    seconds: Math.round(measured),
    requestedSeconds: job.input.seconds,
    durationAdjusted: Math.round(measured) < job.input.seconds - 10,
    createdAt: Date.now(),
    provider: 'cloud',
    engine: engineName,
    host: usedHost?.label || job.hostUsed || 'cloud',
    fallbackFrom: job.fallbackFrom || undefined,
    fileName: `${slugify(title)}.${ext}`,
    file,
    contentType: type,
  };
  job.status = 'succeeded';
  job.error = null;
  job.errorCode = null;
  job.hostState = null;
}

function enableFallback(job) {
  job.hostIndex = 0;
  if (!job.fallbackFrom && (job.input.hostFilter || job.input.modelFilter)) {
    const requested =
      job.input.requestedLabel ||
      (job.input.hostFilter
        ? HOSTS.find((host) => host.id === job.input.hostFilter)?.label || job.input.hostFilter
        : null) ||
      (job.input.modelFilter
        ? HOSTS.find((host) => host.model === job.input.modelFilter)?.modelName || job.input.modelFilter
        : null);
    job.fallbackFrom = requested || 'your chosen model';
  }
  job.input.hostFilter = null;
  job.input.modelFilter = null;
}

function nextEligibleHost(job) {
  while (job.hostIndex < HOSTS.length) {
    const host = HOSTS[job.hostIndex];
    if (job.input.hostFilter && host.id !== job.input.hostFilter) {
      job.hostIndex += 1;
      continue;
    }
    if (job.input.modelFilter && host.model !== job.input.modelFilter) {
      job.hostIndex += 1;
      continue;
    }
    // Manual picks retry a host a limited number of times before moving on.
    if ((job.input.hostFilter || job.input.modelFilter) && job.triedHosts && (job.triedHosts[host.id] || 0) >= manualHostMaxAttempts(host)) {
      job.hostIndex += 1;
      continue;
    }
    if (isHostDropped(host.id) && hostDroppedAndNotDue(host.id)) {
      job.hostIndex += 1;
      continue;
    }
    if (host.maxSeconds && job.input.seconds && host.maxSeconds < job.input.seconds) {
      job.hostIndex += 1;
      continue;
    }
    if (host.vocalsOnly && job.input.instrumental) {
      job.hostIndex += 1;
      continue;
    }
    if (host.instrumentalOnly && !job.input.instrumental) {
      job.hostIndex += 1;
      continue;
    }
    const cooldownUntil = HOST_COOLDOWNS.get(host.id);
    if (cooldownUntil && Date.now() < cooldownUntil) {
      job.hostIndex += 1;
      continue;
    }
    return host;
  }
  return null;
}

function getHostStates(job) {
  if (Array.isArray(job.hostStates)) return job.hostStates;
  if (job.hostState) return [job.hostState];
  return [];
}

function setHostStates(job, states) {
  job.hostStates = states;
  job.hostState = states.length ? states[0] : null;
}

function takeEligibleHosts(job, count) {
  const taken = [];
  for (let i = 0; i < count; i += 1) {
    const host = nextEligibleHost(job);
    if (!host) break;
    taken.push(host);
    job.hostIndex += 1;
  }
  return taken;
}

async function advanceJob(env, job) {
  if (job.status !== 'processing') return false;
  const invocationStart = Date.now();
  if (invocationStart >= job.deadlineAt) {
    failJob(job, 'The song took longer than the 5-minute limit and was stopped.', 'deadline');
    return true;
  }
  if (invocationStart >= job.cloudDeadlineAt) {
    failFromLastError(job);
    return true;
  }
  let changed = false;

  for (let guard = 0; guard < 12; guard += 1) {
    if (job.status !== 'processing') break;
    if (Date.now() >= job.deadlineAt) {
      failJob(job, 'The song took longer than the 5-minute limit and was stopped.', 'deadline');
      changed = true;
      break;
    }
    if (Date.now() >= job.cloudDeadlineAt) {
      failFromLastError(job);
      changed = true;
      break;
    }

    const states = getHostStates(job);

    if (states.length === 0) {
      // Start one host at a time. A second host starts only if the first
      // shows no progress after about 25 seconds (see polling branch).
      // Manual picks: always scan from the first host so mirrors and retries
      // are considered before we give up on the chosen model.
      if (job.input.hostFilter || job.input.modelFilter) job.hostIndex = 0;
      let hosts = takeEligibleHosts(job, 1);
      if (hosts.length === 0 && (job.input.hostFilter || job.input.modelFilter)) {
        enableFallback(job);
        hosts = takeEligibleHosts(job, 1);
      }
      if (hosts.length === 0) {
        if (job.input.hostFilter || job.input.modelFilter) {
          enableFallback(job);
          changed = true;
          if (Date.now() - invocationStart > 22000) break;
          continue;
        }
        failFromLastError(job);
        changed = true;
        break;
      }
      const startedAt = Date.now();
      const submissions = await Promise.allSettled(
        hosts.map(async (host) => {
          const hostDeadline = Math.min(job.cloudDeadlineAt, startedAt + host.timeoutMs);
          let result;
          if (host.kind === 'boppy') result = { state: await boppySubmit(job, host, hostDeadline) };
          else if (host.kind === 'osb') result = { state: await osbSubmit(job, host, hostDeadline) };
          else if (host.kind === 'aisearch') result = { state: await aisearchSubmit(job, host, hostDeadline) };
          else result = await hfRun(job, host, hostDeadline);
          return { host, result, startedAt, hostDeadline };
        }),
      );

      const newStates = [];
      let completed = false;
      for (let i = 0; i < submissions.length; i += 1) {
        const sub = submissions[i];
        const host = hosts[i];
        if (sub.status === 'rejected') {
          const hostError = asHostError(sub.reason);
          console.warn(`[sonora] ${host.id}: ${hostError.code} - ${hostError.message}`);
          job.lastError = { code: hostError.code, message: hostError.message };
          if (hostError.code === 'quota' || hostError.code === 'busy') HOST_COOLDOWNS.set(host.id, Date.now() + COOLDOWN_MS); if (hostError.code === 'quota' || hostError.code === 'busy') job.busySeen = true;
          recordHostFailure(host.id, hostError.code);
          if (job.triedHosts) job.triedHosts[host.id] = (job.triedHosts[host.id] || 0) + 1;
          continue;
        }
        const { result, startedAt: sa } = sub.value;
        if (result.done) {
          job.hostUsed = host.id;
          try {
            await completeJob(env, job, result);
          } catch (error) {
            const hostError = asHostError(error);
            console.warn(`[sonora] ${host.id}: ${hostError.code} - ${hostError.message}`);
            job.lastError = { code: hostError.code, message: hostError.message };
            if (hostError.code === 'quota' || hostError.code === 'busy') HOST_COOLDOWNS.set(host.id, Date.now() + COOLDOWN_MS); if (hostError.code === 'quota' || hostError.code === 'busy') job.busySeen = true;
            recordHostFailure(host.id, hostError.code);
            if (hostError.code !== 'storage' && job.triedHosts) job.triedHosts[host.id] = (job.triedHosts[host.id] || 0) + 1;
            if (job.status === 'failed') {
              completed = true;
              newStates.length = 0;
              break;
            }
            continue;
          }
          if (job.status === 'succeeded') {
            recordHostSuccess(host.id);
            completed = true;
            newStates.length = 0;
            break;
          }
          if (job.status === 'failed') {
            completed = true;
            newStates.length = 0;
            break;
          }
          continue;
        }
        newStates.push({ ...result.state, hostId: host.id, startedAt: sa, timeoutMs: host.timeoutMs });
      }
      if (completed) {
        setHostStates(job, []);
        changed = true;
        break;
      }
      // cooldown handling for rejected: need host id; recompute from submissions? We lost. Handle cooldowns by host from a parallel array.
      // Apply cooldowns for rejected submissions by matching hosts list.
      // (Already advanced hostIndex; just set cooldowns here based on hosts that threw.)
      // We'll handle cooldowns in a second pass below.
      setHostStates(job, newStates);
      changed = true;
      if (newStates.length === 0) {
        if (Date.now() - invocationStart > 22000) break;
        continue;
      }
      break;
    }

    // Poll all in-flight hosts.
    const hostObjects = states.map((st) => HOSTS.find((h) => h.id === st.hostId)).filter(Boolean);
    const pollResults = await Promise.allSettled(
      states.map(async (st) => {
        const host = HOSTS.find((h) => h.id === st.hostId);
        if (!host) return { state: st, outcome: 'skip' };
        const hostDeadline = Math.min(job.cloudDeadlineAt, st.startedAt + (st.timeoutMs || host.timeoutMs));
        if (Date.now() >= hostDeadline) return { state: st, host, outcome: 'timeout' };
        let result;
        if (host.kind === 'boppy') result = await boppyPoll(st, host, hostDeadline);
        else if (host.kind === 'osb') result = await osbPoll(st, host, hostDeadline);
        else if (host.kind === 'aisearch') result = await aisearchPoll(st, host, hostDeadline);
        else return { state: st, host, outcome: 'skip' };
        return { state: st, host, result, outcome: 'polled' };
      }),
    );

    let completed = false;
    const remainingStates = [];
    for (let i = 0; i < pollResults.length; i += 1) {
      const pr = pollResults[i];
      const st = states[i];
      if (pr.status === 'rejected') {
        const host = HOSTS.find((h) => h.id === st.hostId);
        const hostError = asHostError(pr.reason);
        console.warn(`[sonora] ${st.hostId}: ${hostError.code} - ${hostError.message}`);
        job.lastError = { code: hostError.code, message: hostError.message };
        if (host && (hostError.code === 'quota' || hostError.code === 'busy')) HOST_COOLDOWNS.set(host.id, Date.now() + COOLDOWN_MS); if (hostError.code === 'quota' || hostError.code === 'busy') job.busySeen = true;
        if (host) {
          recordHostFailure(host.id, hostError.code);
          if (job.triedHosts) job.triedHosts[host.id] = (job.triedHosts[host.id] || 0) + 1;
        }
        continue;
      }
      const value = pr.value;
      if (value.outcome === 'skip') continue;
      if (value.outcome === 'timeout') {
        job.lastError = { code: 'timeout', message: 'The free cloud studio ran out of time.' };
        recordHostFailure(st.hostId, 'timeout');
        if (job.triedHosts) job.triedHosts[st.hostId] = (job.triedHosts[st.hostId] || 0) + 1;
        continue;
      }
      const host = value.host;
      const result = value.result;
      if (result.done) {
        job.hostUsed = host.id;
        try {
          await completeJob(env, job, result);
        } catch (error) {
          const hostError = asHostError(error);
          console.warn(`[sonora] ${host.id}: ${hostError.code} - ${hostError.message}`);
          job.lastError = { code: hostError.code, message: hostError.message };
          if (hostError.code === 'quota' || hostError.code === 'busy') HOST_COOLDOWNS.set(host.id, Date.now() + COOLDOWN_MS); if (hostError.code === 'quota' || hostError.code === 'busy') job.busySeen = true;
          recordHostFailure(host.id, hostError.code);
          if (job.triedHosts && hostError.code !== 'storage') job.triedHosts[host.id] = (job.triedHosts[host.id] || 0) + 1;
          if ((job.input.hostFilter || job.input.modelFilter) && hostError.code !== 'storage') {
            const savedIndex = job.hostIndex;
            job.hostIndex = 0;
            const next = nextEligibleHost(job);
            job.hostIndex = savedIndex;
            if (!next) enableFallback(job);
          }
          if (job.status === 'failed') {
            completed = true;
            remainingStates.length = 0;
            break;
          }
          continue;
        }
        if (job.status === 'succeeded') recordHostSuccess(host.id);
        if (job.status === 'succeeded' || job.status === 'failed') {
          completed = true;
          remainingStates.length = 0;
          break;
        }
        continue;
      }
      if (result.state) {
        remainingStates.push({ ...result.state, hostId: host.id, startedAt: st.startedAt, timeoutMs: st.timeoutMs });
      } else {
        remainingStates.push(st);
      }
    }
    // Start a second host only if the first has shown no progress after
    // about 25 seconds. This avoids doubling free quota on every song.
    if (!completed && remainingStates.length === 1 && !(job.input.modelFilter || job.input.hostFilter) && job.status === 'processing') {
      const firstState = remainingStates[0];
      if (Date.now() - (firstState.startedAt || 0) > 12000) {
        const extraHost = nextEligibleHost(job);
        if (extraHost) {
          job.hostIndex += 1;
          const startedAt = Date.now();
          const hostDeadline = Math.min(job.cloudDeadlineAt, startedAt + (extraHost.timeoutMs || 30000));
          try {
            let result;
            if (extraHost.kind === 'boppy') result = { state: await boppySubmit(job, extraHost, hostDeadline) };
            else if (extraHost.kind === 'osb') result = { state: await osbSubmit(job, extraHost, hostDeadline) };
            else if (extraHost.kind === 'aisearch') result = { state: await aisearchSubmit(job, extraHost, hostDeadline) };
            else result = await hfRun(job, extraHost, hostDeadline);
            if (result.done) {
              job.hostUsed = extraHost.id;
              try {
                await completeJob(env, job, result);
              } catch (error) {
                const hostError = asHostError(error);
                job.lastError = { code: hostError.code, message: hostError.message };
                if (hostError.code === 'quota' || hostError.code === 'busy') HOST_COOLDOWNS.set(extraHost.id, Date.now() + COOLDOWN_MS); if (hostError.code === 'quota' || hostError.code === 'busy') job.busySeen = true;
                recordHostFailure(extraHost.id, hostError.code);
                if (job.status === 'failed') {
                  completed = true;
                  remainingStates.length = 0;
                }
              }
              if (!completed && job.status === 'succeeded') {
                recordHostSuccess(extraHost.id);
                completed = true;
                remainingStates.length = 0;
              }
            } else if (result.state) {
              remainingStates.push({ ...result.state, hostId: extraHost.id, startedAt, timeoutMs: extraHost.timeoutMs });
            }
          } catch (error) {
            const hostError = asHostError(error);
            job.lastError = { code: hostError.code, message: hostError.message };
            if (hostError.code === 'quota' || hostError.code === 'busy') HOST_COOLDOWNS.set(extraHost.id, Date.now() + COOLDOWN_MS); if (hostError.code === 'quota' || hostError.code === 'busy') job.busySeen = true;
            recordHostFailure(extraHost.id, hostError.code);
          }
        }
      }
    }
    if (completed) {
      setHostStates(job, []);
      changed = true;
      break;
    }
    setHostStates(job, remainingStates);
    changed = true;
    if (remainingStates.length === 0) {
      // Fall back to Auto only when no host/retry remains for the manual pick.
      if (job.input.hostFilter || job.input.modelFilter) {
        const savedIndex = job.hostIndex;
        job.hostIndex = 0;
        const next = nextEligibleHost(job);
        job.hostIndex = savedIndex;
        if (!next) enableFallback(job);
      }
      if (Date.now() - invocationStart > 22000) break;
      continue;
    }
    break;
  }

  return changed;
}

/* ------------------------------------------------------------------ */
/*  HTTP                                                              */
/* ------------------------------------------------------------------ */

const rateBuckets = new Map();

function allowRequest(ip) {
  const now = Date.now();
  const key = ip || 'unknown';
  const recent = (rateBuckets.get(key) || []).filter((time) => now - time < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > 2000) {
    for (const [bucketKey, times] of rateBuckets) {
      if (!times.length || now - times[times.length - 1] > RATE_WINDOW_MS) rateBuckets.delete(bucketKey);
    }
  }
  return true;
}

async function handleGenerate(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Send a JSON body.' }, 400);
  }
  const source = body && typeof body === 'object' ? body : {};
  const style = String(source.style ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const title = cleanTitle(source.title);
  const instrumental = Boolean(source.instrumental);
  const lyrics = String(source.lyrics ?? '').replace(/\r\n/g, '\n').trim().slice(0, 3000);
  const seconds = clampSeconds(source.seconds);
  const prompt = enhanceStyle(style, instrumental, lyrics);
  const requestedLanguage = String(source.language ?? source.vocal_language ?? 'auto').trim().toLowerCase();
  const language = requestedLanguage && requestedLanguage !== 'auto' ? requestedLanguage : detectLanguage(lyrics, style);

  const requestedModel = String(source.model ?? 'auto').trim();
  let modelFilter = null;
  let hostFilter = null;
  if (requestedModel && requestedModel !== 'auto') {
    if (requestedModel.startsWith('host:')) hostFilter = requestedModel.slice(5);
    else if (requestedModel.startsWith('model:')) modelFilter = requestedModel.slice(6);
    else if (HOSTS.some((host) => host.id === requestedModel)) hostFilter = requestedModel;
    else modelFilter = requestedModel;
  }
  const requestedLabel = hostFilter
    ? HOSTS.find((host) => host.id === hostFilter)?.label || hostFilter
    : modelFilter
      ? HOSTS.find((host) => host.model === modelFilter)?.modelName || modelFilter
      : null;

  if (!style) return json({ error: 'Add a style prompt so the studio knows how the song should sound.' }, 400);
  if (!instrumental && !lyrics) {
    return json({ error: 'Add your lyrics, or turn on Instrumental to make a song without vocals.' }, 400);
  }
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!allowRequest(ip)) {
    return json({ error: 'The cloud fast lane is getting a lot of requests. Wait a few minutes, or use the local studio.' }, 429);
  }

  const now = Date.now();
  const job = {
    id: crypto.randomUUID(),
    provider: 'cloud',
    status: 'processing',
    createdAt: now,
    updatedAt: now,
    deadlineAt: now + GENERATION_LIMIT_MS,
    cloudDeadlineAt: now + CLOUD_BUDGET_MS,
    expectedMs: EXPECTED_MS,
    hostIndex: 0,
    hostState: null,
    hostStates: [],
    lastError: null,
    busySeen: false,
    triedHosts: {},
    song: null,
    error: null,
    errorCode: null,
    input: { style, prompt, language, title, instrumental, lyrics, seconds, modelFilter, hostFilter, requestedLabel },
  };
  // Diagnostics: start the rotation at a named host (for example a Hugging
  // Face Space). Only honored when the admin secret header is present.
  let debugIndex = -1;
  if (source.debugHost && env?.SONORA_ADMIN_SECRET && request.headers.get('X-Sonora-Admin') === env.SONORA_ADMIN_SECRET) {
    debugIndex = HOSTS.findIndex((host) => host.id === source.debugHost);
  }
  if (debugIndex > 0) job.hostIndex = debugIndex;
  await saveJob(env, job);
  return json(publicJob(job), 202);
}

const JOB_LOCKS = new Set();

async function handleJob(env, id) {
  const job = await loadJob(env, id);
  if (!job) return json({ error: 'This cloud song is no longer in the studio.' }, 404);
  if (job.busySeen === undefined) job.busySeen = false;
  if (!job.triedHosts) job.triedHosts = {};
  if (job.status === 'processing') {
    if (JOB_LOCKS.has(id)) {
      return json(publicJob(job));
    }
    JOB_LOCKS.add(id);
    let changed = false;
    try {
      changed = await advanceJob(env, job);
    } catch (error) {
      console.warn('[sonora] advance failed:', error?.message || error);
      job.lastError = { code: 'error', message: 'The free cloud studio failed.' };
      setHostStates(job, []);
      job.hostIndex += 1;
      changed = true;
    } finally {
      // Always release the lock, even if saveJob throws.
      JOB_LOCKS.delete(id);
    }
    if (changed) await saveJob(env, job);
  }
  return json(publicJob(job));
}

function parseRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return null;
  const startRaw = match[1];
  const endRaw = match[2];
  if (startRaw === '' && endRaw === '') return null;
  let start;
  let end;
  if (startRaw === '') {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw === '' ? size - 1 : Math.min(Number(endRaw), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end };
}

async function handleAudio(request, env, id) {
  const job = await loadJob(env, id);
  const song = job?.status === 'succeeded' ? job.song : null;
  if (!job || !song || !song.file) return json({ error: 'Audio not found.' }, 404);
  const key = `audio/${job.id}.${song.file.split('.').pop()}`;
  const rangeHeader = request.headers.get('range');
  const size = Number((await env.FILES.head(key))?.size || 0);
  if (!size) return json({ error: 'The audio file is not on this server.' }, 404);

  const baseHeaders = {
    'Content-Type': song.contentType || 'audio/mpeg',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=86400',
  };
  if (request.url.includes('download=1')) {
    const ext = `.${song.file.split('.').pop()}`;
    const rawName = song.title || 'sonora-song';
    baseHeaders['Content-Disposition'] = `attachment; filename="${slugify(rawName)}${ext}"; filename*=UTF-8''${encodeURIComponent(`${rawName}${ext}`)}`;
  }

  let object;
  if (rangeHeader) {
    const range = parseRange(rangeHeader, size);
    if (!range) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' } });
    }
    object = await env.FILES.get(key, { range: { offset: range.start, length: range.end - range.start + 1 } });
    if (!object) return json({ error: 'The audio file is not on this server.' }, 404);
    const headers = {
      ...baseHeaders,
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      'Content-Length': String(range.end - range.start + 1),
    };
    return new Response(request.method === 'HEAD' ? null : object.body, { status: 206, headers });
  }

  object = await env.FILES.get(key);
  if (!object) return json({ error: 'The audio file is not on this server.' }, 404);
  const headers = { ...baseHeaders, 'Content-Length': String(object.size || size) };
  return new Response(request.method === 'HEAD' ? null : object.body, { status: 200, headers });
}

async function handleDiag(env) {
  const results = {};
  const probes = HOSTS.map(async (host) => {
    const started = Date.now();
    try {
      let status = 0;
      if (host.kind === 'boppy' || host.kind === 'osb') {
        const r = await timedFetch(host.base + '/', { headers: { 'User-Agent': BROWSER_UA } }, 12000);
        status = r.status;
        await r.body?.cancel();
      } else if (host.kind === 'aisearch') {
        const r = await timedFetch(host.base + '/api/music/generations/status', { headers: { 'User-Agent': BROWSER_UA, Referer: host.base + '/aimedia/music' } }, 12000);
        status = r.status;
        const text = await r.text();
        results[host.id] = { ok: r.ok, status, ms: Date.now() - started, info: text.slice(0, 160) };
        return;
      } else {
        const r = await timedFetch(host.base + '/gradio_api/info', { headers: { 'User-Agent': BROWSER_UA } }, 12000);
        status = r.status;
        await r.body?.cancel();
      }
      results[host.id] = { ok: status >= 200 && status < 400, status, ms: Date.now() - started };
    } catch (error) {
      results[host.id] = { ok: false, ms: Date.now() - started, error: String(error?.message || error).slice(0, 120) };
    }
  });
  await Promise.all(probes);
  const ok = Object.values(results).filter((item) => item.ok).length;
  return json({ ok, hosts: results, now: new Date().toISOString() });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/models') {
      const MODEL_NOTES = {
        heartmula: 'Full songs with vocals, many languages. Apache 2.0.',
        'ace-step-1.5': 'Full-quality songs with vocals. MIT.',
        'ace-step-1.5-xl-turbo': 'Fast full-length songs. MIT.',
        'ace-step-1.5-turbo': 'Fast songs. MIT.',
        opensoundbox: 'Full songs with vocals. Free service.',
        aisearch: 'Full songs with vocals. Free service.',
      };
      const groups = new Map();
      for (const host of HOSTS) {
        if (isHostDropped(host.id)) continue;
        if ((host.maxSeconds || 0) < MAX_SECONDS) continue;
        if (!groups.has(host.model)) {
          groups.set(host.model, {
            key: host.model,
            name: host.modelName,
            note: MODEL_NOTES[host.model] || 'Free song model.',
            quality: host.quality,
            hosts: [],
          });
        }
        groups.get(host.model).hosts.push({ id: host.id, label: host.label, busy: hostBusy(host) });
      }
      const list = [
        { key: 'auto', name: 'Auto (best available)', note: 'Tries the fast servers first, then the rest. Skips any that are slow or busy.', quality: 999, hosts: [] },
        ...Array.from(groups.values()).sort((a, b) => b.quality - a.quality),
      ];
      const dropped = [
        { name: 'YuE 2', reason: 'CC BY-NC 4.0 (non-commercial).' },
        ...Array.from(DROPPED_HOSTS.entries()).map(([id, value]) => {
          const host = HOSTS.find((item) => item.id === id);
          const reason = typeof value === 'string' ? value : value?.reason || 'Failed real generation.';
          return { name: host?.label || id, reason };
        }),
      ];
      return json({ models: list, dropped });
    }
    if (path === '/api/config') {
      return json({
        lengths: LENGTHS,
        minSeconds: MIN_SECONDS,
        maxSeconds: MAX_SECONDS,
        minSongSeconds: MIN_SONG_SECONDS,
        generationLimitSeconds: GENERATION_LIMIT_MS / 1000,
        cloudEnabled: true,
      });
    }
    const adminSecret = env?.SONORA_ADMIN_SECRET;
    const isAdmin = !!adminSecret && request.headers.get('X-Sonora-Admin') === adminSecret;
    if (path === '/api/diag' && request.method === 'GET') {
      if (!isAdmin) return json({ error: 'Not found.' }, 404);
      return handleDiag(env);
    }
    const retestMatch = /^\/api\/retest(?:\/([^/]+))?$/.exec(path);
    if (retestMatch && request.method === 'POST') {
      if (!isAdmin) return json({ error: 'Not found.' }, 404);
      const hostId = decodeURIComponent(retestMatch[1] || url.searchParams.get('host') || '');
      if (!hostId || !HOSTS.some((host) => host.id === hostId)) {
        return json({ error: 'Unknown host.' }, 404);
      }
      reviveHost(hostId);
      return json({ ok: true, host: hostId, message: 'Host revived for re-testing. Pick it in the model list or use Auto.' });
    }
    if (path === '/api/generate' && request.method === 'POST') {
      return handleGenerate(request, env);
    }
    const jobMatch = /^\/api\/jobs\/([^/]+)$/.exec(path);
    if (jobMatch && request.method === 'GET') {
      return handleJob(env, decodeURIComponent(jobMatch[1]));
    }
    const audioMatch = /^\/api\/audio\/([^/]+)$/.exec(path);
    if (audioMatch && (request.method === 'GET' || request.method === 'HEAD')) {
      return handleAudio(request, env, decodeURIComponent(audioMatch[1]));
    }
    if (path.startsWith('/api/')) {
      return json({ error: 'Not found.' }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};
