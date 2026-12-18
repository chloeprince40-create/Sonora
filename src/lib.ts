import type { CSSProperties } from 'react';
import type { FormState, Song } from './types';

export function formatTime(value?: number | null): string {
  if (value == null || !Number.isFinite(value) || value < 0) return '0:00';
  const total = Math.floor(value);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function barHeights(seed: string, count: number): number[] {
  const random = mulberry32(hashString(seed || 'sonora'));
  return Array.from({ length: count }, (_, index) => {
    const wave = Math.sin((index / Math.max(1, count - 1)) * Math.PI) * 26;
    return Math.round(Math.min(96, Math.max(16, 22 + wave + random() * 56)));
  });
}

export function styleTags(style: string, limit = 4): string[] {
  return style
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, limit);
}

export function providerHint(provider?: Song['provider']): string {
  return provider === 'local' ? 'Made on this device' : 'Free cloud studio';
}

export function providerShort(provider?: Song['provider']): string {
  return provider === 'local' ? 'Local studio' : 'Cloud studio';
}

export function deriveTitle(lyrics: string, instrumental: boolean): string {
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

export function slugify(raw: string): string {
  return (
    String(raw || 'sonora-song')
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 48) || 'sonora-song'
  );
}

/** The local engine budgets about 7 words for every 6 seconds of song. */
export function lyricWordBudget(seconds: number): number {
  return Math.max(40, Math.round((seconds * 7) / 6));
}

export function countLyricWords(lyrics: string): number {
  const body = String(lyrics || '')
    .split('\n')
    .filter((line) => !/^\s*\[.*\]\s*$/.test(line))
    .join(' ')
    .replace(/\([^)]*\)/g, ' ');
  const words = body.match(/[\p{L}\p{N}']+/gu);
  return words ? words.length : 0;
}

export interface CoverTheme {
  a: string;
  b: string;
  c: string;
  ink: string;
}

export const COVER_THEMES: CoverTheme[] = [
  { a: '#ff7a59', b: '#ffd36b', c: '#33164d', ink: '#180b24' },
  { a: '#72d9ff', b: '#4f7cff', c: '#131a46', ink: '#070e24' },
  { a: '#d7ff5f', b: '#22b59a', c: '#0e2a25', ink: '#061712' },
  { a: '#ff9bd2', b: '#8a5cff', c: '#2a0f4a', ink: '#14062a' },
  { a: '#ffe2b8', b: '#f07a4b', c: '#3a1413', ink: '#1d0d0b' },
  { a: '#b8f2e6', b: '#6c63ff', c: '#11173a', ink: '#070b20' },
  { a: '#ffe169', b: '#ff5f6d', c: '#3b1024', ink: '#200813' },
];

export function coverVars(seed: string): CSSProperties {
  const theme = COVER_THEMES[hashString(seed || 'sonora') % COVER_THEMES.length];
  return {
    '--cover-a': theme.a,
    '--cover-b': theme.b,
    '--cover-c': theme.c,
    '--cover-ink': theme.ink,
  } as CSSProperties;
}

export function catalogNumber(seed: string): string {
  return String((hashString(seed || 'sonora') % 900) + 100);
}

const STORAGE_LIBRARY = 'sonora.library.v2';
const STORAGE_ACTIVE = 'sonora.cloudJob.v1';
const LEGACY_LIBRARY = 'sonora.library.v1';

function isSong(value: unknown): value is Song {
  if (!value || typeof value !== 'object') return false;
  const song = value as Partial<Song>;
  return (
    typeof song.id === 'string' &&
    typeof song.title === 'string' &&
    typeof song.style === 'string' &&
    typeof song.audioUrl === 'string' &&
    (song.provider === 'cloud' || song.provider === 'local')
  );
}

export function loadLibrary(): Song[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_LIBRARY);
    if (!raw) {
      // Drop the old eroq/community library: those songs depended on keys and
      // remote links that are no longer part of the studio.
      window.localStorage.removeItem(LEGACY_LIBRARY);
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSong).slice(0, 40);
  } catch {
    return [];
  }
}

export function saveLibrary(songs: Song[]): void {
  try {
    // Local blob URLs stop working after a reload. Save the stable key instead
    // and let the app re-attach the audio from IndexedDB on the next visit.
    const safe = songs.map((song) =>
      song.provider === 'local' ? { ...song, audioUrl: `local:${song.id}`, downloadUrl: `local:${song.id}` } : song,
    );
    window.localStorage.setItem(STORAGE_LIBRARY, JSON.stringify(safe.slice(0, 40)));
  } catch {
    // Storage can be full or blocked. The app still works for this session.
  }
}

export function loadActiveRecord(): { jobId: string; input: FormState } | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_ACTIVE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { jobId?: unknown; input?: Partial<FormState> };
    if (typeof parsed.jobId !== 'string' || !parsed.input) return null;
    const input = parsed.input;
    return {
      jobId: parsed.jobId,
      input: {
        title: typeof input.title === 'string' ? input.title : '',
        style: typeof input.style === 'string' ? input.style : '',
        lyrics: typeof input.lyrics === 'string' ? input.lyrics : '',
        instrumental: Boolean(input.instrumental),
        seconds: typeof input.seconds === 'number' ? Math.min(180, Math.max(61, Math.round(input.seconds))) : 90,
        language: typeof input.language === 'string' ? input.language : 'auto',
      },
    };
  } catch {
    return null;
  }
}

export function saveActiveRecord(record: { jobId: string; input: FormState } | null): void {
  try {
    if (record) {
      window.localStorage.setItem(STORAGE_ACTIVE, JSON.stringify(record));
    } else {
      window.localStorage.removeItem(STORAGE_ACTIVE);
    }
  } catch {
    // Ignore storage failures.
  }
}
