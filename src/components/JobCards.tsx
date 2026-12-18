import type { Job, ToastItem } from '../types';
import { AlertIcon, CheckIcon, InfoIcon, MusicIcon, SparklesIcon } from './Icons';
import { SongCover } from './SongCover';

interface Stage {
  title: string;
  detail: string;
}

function stageFor(job: Job): Stage {
  const progress = job.progress;

  if (job.provider === 'local') {
    if (progress < 18) {
      return {
        title: 'Opening the local studio',
        detail: 'Checking the engine saved in this browser.',
      };
    }
    if (progress < 48) {
      return {
        title: 'Reading your lyrics',
        detail: 'The model is shaping the melody, tempo and arrangement on this device.',
      };
    }
    if (progress < 86) {
      return {
        title: 'Recording vocals and instruments',
        detail: 'ACE-Step 1.5 XL Turbo is rendering the song on your graphics chip. Keep this tab open.',
      };
    }
    return {
      title: 'Mastering the audio',
      detail: 'Turning the finished performance into a WAV file. Almost there.',
    };
  }

  if (progress < 35) {
    return {
      title: 'Finding a free studio',
      detail: 'Trying the free cloud studios. If one is busy, the next one is used automatically.',
    };
  }
  if (progress < 80) {
    return {
      title: 'Recording your song',
      detail: 'The free studio host is singing your lyrics and building the track.',
    };
  }
  return {
    title: 'Finishing the track',
              detail: 'Adding the final polish. If this host fails, the next free studio steps in.',
  };
}

interface ActiveJobCardProps {
  job: Job;
  canRetry: boolean;
  onRetry: () => void;
  onDismiss: () => void;
  onCancel?: () => void;
  cancelLabel?: string;
}

export function ActiveJobCard({
  job,
  canRetry,
  onRetry,
  onDismiss,
  onCancel,
  cancelLabel = 'Stop',
}: ActiveJobCardProps) {
  if (job.status === 'failed') {
    return (
      <article className="job-card job-card--error" role="alert">
        <div className="job-error__icon">
          <AlertIcon size={20} />
        </div>
        <div className="job-error__body">
          <span className="eyebrow">Couldn’t finish that one</span>
          <h3>That song hit a wrong note.</h3>
          <p>{job.error || 'Something went wrong while making this song. Please try again.'}</p>
          <div className="job-error__actions">
            {canRetry && (
              <button type="button" className="btn btn--small" onClick={onRetry}>
                Try again
              </button>
            )}
            <button type="button" className="text-btn" onClick={onDismiss}>
              Dismiss
            </button>
          </div>
        </div>
      </article>
    );
  }

  const stage = stageFor(job);
  return (
    <article className="job-card" role="status" aria-live="polite">
      <div className="job-card__art">
        <SongCover seed={job.id} title="Song" size="md" className="job-card__cover" />
        <span className="job-card__spark" aria-hidden="true">
          <SparklesIcon size={18} />
        </span>
      </div>
      <div className="job-card__body">
        <div className="job-card__row">
          <span className="eyebrow">
            {job.provider === 'local' ? 'Local studio · in your browser' : 'Free cloud studio · no account'}
          </span>
          <span className="job-card__pct">{job.progress}%</span>
        </div>
        <h3>{stage.title}</h3>
        <p>{stage.detail}</p>
        <div
          className="progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={job.progress}
          aria-label="Song progress"
        >
          <span style={{ width: `${Math.max(3, job.progress)}%` }} />
        </div>
        {onCancel && (
          <div className="job-card__actions">
            <button type="button" className="text-btn" onClick={onCancel}>
              {cancelLabel}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

interface SetupCardProps {
  note: string | null;
  busy: boolean;
  onStart: () => void;
  onDismiss: () => void;
}

export function SetupCard({ note, busy, onStart, onDismiss }: SetupCardProps) {
  return (
    <article className="job-card job-card--error job-card--setup" role="status">
      <div className="job-error__icon job-setup__icon">
        <SparklesIcon size={20} />
      </div>
      <div className="job-error__body">
        <span className="eyebrow">Computer only · one-time setup · unlimited songs</span>
        <h3>Unlock the local studio.</h3>
        <p>
          {note ? `${note} ` : ''}
          This bonus studio runs only on a laptop or desktop computer. You can make this song in any
          browser, with no account and no key.
        </p>
        <ul className="setup-list">
          <li>Free and unlimited. Runs on your computer's graphics chip, not a credit balance.</li>
          <li>Cloud songs are quick and free, with daily limits. The local studio has no daily limit.</li>
          <li>First run downloads about 5.6 GB once, then the engine stays saved.</li>
          <li>Needs current desktop Chrome or Edge with WebGPU and a capable graphics chip.</li>
          <li>Not for phones or tablets. On a phone, use the free cloud studio and try again later if it is busy.</li>
          <li>Songs are 1:30 or 2:00. The 5-minute song timer starts after setup.</li>
        </ul>
        <div className="job-error__actions">
          <button type="button" className="btn btn--small btn--primary" onClick={onStart} disabled={busy}>
            Set up on this computer &amp; create
          </button>
          <button type="button" className="text-btn" onClick={onDismiss} disabled={busy}>
            Not now
          </button>
        </div>
      </div>
    </article>
  );
}

interface EmptyStateProps {
  onSample?: () => void;
  compact?: boolean;
}

export function EmptyState({ onSample, compact = false }: EmptyStateProps) {
  return (
    <div className={`empty ${compact ? 'empty--compact' : ''}`}>
      <div className="empty__vinyl" aria-hidden="true">
        <div className="empty__label">
          <MusicIcon size={22} />
        </div>
      </div>
      <h3>No songs yet</h3>
      <p>Your first track will show up here. Fill in the studio and press “Create song”.</p>
      {onSample && (
        <button type="button" className="ghost-btn ghost-btn--solid" onClick={onSample}>
          <SparklesIcon size={15} />
          Try an example
        </button>
      )}
    </div>
  );
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div className="toasts" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast--${toast.kind}`}>
          <span className="toast__icon" aria-hidden="true">
            {toast.kind === 'success' ? (
              <CheckIcon size={16} />
            ) : toast.kind === 'error' ? (
              <AlertIcon size={16} />
            ) : (
              <InfoIcon size={16} />
            )}
          </span>
          <span className="toast__text">{toast.message}</span>
          <button
            type="button"
            className="toast__close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss message"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
