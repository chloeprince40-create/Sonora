export type Provider = 'cloud' | 'local';

export type SongStatus = 'processing' | 'succeeded' | 'failed';

export interface Song {
  id: string;
  title: string;
  style: string;
  lyrics: string;
  instrumental: boolean;
  seconds: number;
  requestedSeconds?: number;
  durationAdjusted?: boolean;
  createdAt: number;
  audioUrl: string;
  downloadUrl: string;
  /** Suggested file name for downloads. */
  fileName?: string;
  provider: Provider;
  /** Model or engine that made the song. */
  engine?: string;
  /** Server that made the song. */
  host?: string;
  /** Model or host the user picked that was unavailable. */
  fallbackFrom?: string;
}

export interface Job {
  id: string;
  provider: Provider;
  status: SongStatus;
  progress: number;
  error: string | null;
  errorCode?: string | null;
  song: Song | null;
  createdAt: number;
}

/** What the unlimited local browser studio can do on this device. */
export type StudioState = 'checking' | 'ready' | 'needs-setup' | 'preparing' | 'unsupported';

export interface StudioStatus {
  state: StudioState;
  message?: string;
}

export interface SetupProgress {
  percent: number;
  title: string;
  detail: string;
}

export interface Config {
  lengths: number[];
  minSeconds: number;
  maxSeconds: number;
  minSongSeconds: number;
  generationLimitSeconds: number;
  cloudEnabled: boolean;
}

export interface FormState {
  title: string;
  style: string;
  lyrics: string;
  instrumental: boolean;
  seconds: number;
  language: string;
}

export interface SongInput extends FormState {}

export interface ToastItem {
  id: string;
  kind: 'success' | 'error' | 'info';
  message: string;
}

export interface ActiveJobRecord {
  jobId: string;
  input: SongInput;
}

export interface ModelHost {
  id: string;
  label: string;
  busy?: boolean;
}

export interface ModelGroup {
  key: string;
  name: string;
  note: string;
  quality: number;
  hosts: ModelHost[];
}
