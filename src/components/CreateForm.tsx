import { useEffect, useRef } from 'react';
import type { FormEvent } from 'react';
import type { Config, FormState, ModelGroup, StudioStatus } from '../types';
import { SECTION_TAGS, STYLE_IDEAS } from '../data';
import { countLyricWords, formatTime, lyricWordBudget } from '../lib';
import { AlertIcon, PenIcon, ShuffleIcon, SparklesIcon } from './Icons';

function clampDuration(value: number): number {
  if (!Number.isFinite(value)) return 90;
  return Math.min(180, Math.max(61, Math.round(value)));
}

function styleDuration(style: string): number | null {
  const text = String(style || '');
  let match = text.match(/(\d{1,2})\s*:\s*(\d{2})/);
  if (match) return clampDuration(Number(match[1]) * 60 + Number(match[2]));
  match = text.match(/(\d{2,3})\s*(?:seconds|secs|s)\b/i);
  if (match) return clampDuration(Number(match[1]));
  match = text.match(/(\d)\s*(?:minutes|mins|min)\b/i);
  if (match) return clampDuration(Number(match[1]) * 60);
  return null;
}

function estimateDuration(form: FormState): number {
  if (form.instrumental) {
    const fromStyle = styleDuration(form.style);
    if (fromStyle) return fromStyle;
    return 105;
  }
  const text = form.lyrics.trim();
  if (!text) return 90;
  const words = countLyricWords(text);
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^\[.*\]$/.test(line)).length;
  const avgWordsPerLine = words / Math.max(1, lines);
  const secPerWord = avgWordsPerLine < 5 ? 0.55 : avgWordsPerLine < 9 ? 0.42 : 0.32;
  const sectionBreaks = (text.match(/\[[^\]]+\]/g) || []).length;
  const blankBreaks = (text.match(/\n\s*\n/g) || []).length;
  const seconds = words * secPerWord + (sectionBreaks + blankBreaks) * 4 + 12 + 8;
  return clampDuration(seconds);
}

interface CreateFormProps {
  form: FormState;
  config: Config | null;
  studio: StudioStatus;
  busy: boolean;
  error: string | null;
  models: ModelGroup[];
  droppedModels?: { name: string; reason: string }[];
  selectedModel: string;
  onModelChange: (value: string) => void;
  onChange: (patch: Partial<FormState>) => void;
  onSubmit: () => void;
  onSample: () => void;
}

export function CreateForm({
  form,
  config,
  studio,
  busy,
  error,
  models,
  droppedModels = [],
  selectedModel,
  onModelChange,
  onChange,
  onSubmit,
  onSample,
}: CreateFormProps) {
  const lyricsRef = useRef<HTMLTextAreaElement>(null);
  const estimatedSeconds = estimateDuration(form);

  useEffect(() => {
    if (form.seconds !== estimatedSeconds) {
      onChange({ seconds: estimatedSeconds });
    }
  }, [estimatedSeconds, form.seconds, onChange]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  function addStyle(value: string) {
    const current = form.style.trim();
    if (current.toLowerCase().includes(value.toLowerCase())) return;
    const next = current ? `${current.replace(/,\s*$/, '')}, ${value}` : value;
    onChange({ style: next.slice(0, 600) });
  }

  function insertSection(tag: string) {
    if (form.instrumental) return;
    const current = form.lyrics.replace(/\s+$/, '');
                const next = `${current ? `${current}\n\n` : ''}[${tag}]\n`.slice(0, 3000);
    onChange({ lyrics: next });
    window.requestAnimationFrame(() => {
      const area = lyricsRef.current;
      if (!area) return;
      area.focus();
      const end = area.value.length;
      area.setSelectionRange(end, end);
    });
  }

  const hint =
    studio.state === 'preparing'
      ? 'Preparing the local studio. This can take a few minutes.'
      : studio.state === 'ready'
        ? 'Free · unlimited · made on this device · 5-minute limit'
        : 'Free · no account · no key · length set from your lyrics';

  const words = countLyricWords(form.lyrics);
  const budget = lyricWordBudget(form.seconds);
  const tooLong = !form.instrumental && form.lyrics.trim().length > 0 && words > budget;

  const selectedGroup =
    selectedModel === 'auto'
      ? null
      : models.find((group) =>
          selectedModel === `model:${group.key}` || selectedModel === `host:${group.hosts[0]?.id}` || group.hosts.some((host) => selectedModel === `host:${host.id}`),
        );
  const modelNote =
    selectedModel === 'auto'
      ? 'Auto picks the best available server.'
      : selectedGroup
        ? `${selectedGroup.note}${selectedModel.startsWith('host:') ? ' This server only.' : ''}`
        : '';

  return (
    <form className="composer" onSubmit={handleSubmit} noValidate>
      <div className="composer__head">
        <div>
          <span className="eyebrow">01 — Compose</span>
          <h2>Write the song</h2>
        </div>
        <button type="button" className="ghost-btn" onClick={onSample} disabled={busy}>
          <ShuffleIcon size={15} />
          Shuffle an idea
        </button>
      </div>
      <p className="composer__intro">
        Start from your own words, or shuffle an example to see how it works.
      </p>

      <div className="field">
        <label className="field__label" htmlFor="song-title">
          Title <span className="field__optional">Optional</span>
        </label>
        <input
          id="song-title"
          className="text-input"
          type="text"
          value={form.title}
          maxLength={80}
          onChange={(event) => onChange({ title: event.target.value })}
          placeholder="e.g. Neon on the Kitchen Floor"
          autoComplete="off"
          disabled={busy}
        />
      </div>

      <div className="field">
        <div className="field__top">
          <label className="field__label" htmlFor="style-prompt">
            Style prompt <span className="field__req">Required</span>
          </label>
          <span className="field__count">{form.style.length}/600</span>
        </div>
        <textarea
          id="style-prompt"
          className="text-area text-area--style"
          value={form.style}
          rows={3}
          maxLength={600}
          onChange={(event) => onChange({ style: event.target.value })}
          placeholder="Genre, mood, voice, tempo, instruments…"
          disabled={busy}
        />
        <div className="chips" aria-label="Style ideas">
          {STYLE_IDEAS.map((idea) => {
            const selected = form.style.toLowerCase().includes(idea.value.toLowerCase());
            return (
              <button
                key={idea.label}
                type="button"
                className={`chip ${selected ? 'is-selected' : ''}`}
                onClick={() => addStyle(idea.value)}
                disabled={busy}
                aria-pressed={selected}
              >
                {idea.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className={`field ${form.instrumental ? 'is-muted' : ''}`}>
        <div className="field__top">
          <label className="field__label" htmlFor="lyrics">
            Lyrics <span className="field__optional">Required unless instrumental</span>
          </label>
          <span className="field__count">{form.lyrics.length}/3000</span>
        </div>

        <div className="lyric-tools" aria-label="Add a lyric section">
          <span className="lyric-tools__label">
            <PenIcon size={14} />
            Add section
          </span>
          {SECTION_TAGS.map((tag) => (
            <button
              key={tag}
              type="button"
              className="tag-btn"
              onClick={() => insertSection(tag)}
              disabled={busy || form.instrumental}
            >
              {tag}
            </button>
          ))}
        </div>

        <div className="lyrics-wrap">
          <textarea
            id="lyrics"
            ref={lyricsRef}
            className="text-area text-area--lyrics"
            value={form.lyrics}
            rows={11}
            maxLength={3000}
            onChange={(event) => onChange({ lyrics: event.target.value })}
            placeholder={'[Verse]\nWrite your lines here…\n\n[Chorus]\nMake it sing…'}
            disabled={busy || form.instrumental}
            spellCheck={false}
          />
          {form.instrumental && (
            <div className="lyrics-off">
              <span>Lyrics are off for this instrumental.</span>
            </div>
          )}
        </div>
        <p className={`field__help ${tooLong ? 'field__help--warn' : ''}`}>
          {form.instrumental
            ? 'Instrumental songs have no vocals. A style prompt is all you need.'
            : form.lyrics.trim()
              ? tooLong
                ? `${words} words is a little long for ${formatTime(form.seconds)}. The song will be sung faster or trimmed to fit.`
                : `${words} words. Fits ${formatTime(form.seconds)} well (about ${budget} words fit).`
              : 'Use section tags on their own line to shape the song.'}
        </p>
        {form.lyrics.length >= 2700 && (
          <p className="field__help field__help--warn">
            {form.lyrics.length >= 3000 ? 'You reached the 3000-character limit.' : 'Close to the 3000-character limit.'}
          </p>
        )}
      </div>

      <div className="form-settings">
        <div className="setting">
          <span className="setting__label">Language</span>
          <select
            className="text-input"
            value={form.language || 'auto'}
            onChange={(event) => onChange({ language: event.target.value })}
            disabled={busy}
            aria-label="Vocal language"
          >
            <option value="auto">Auto (detect from lyrics)</option>
            <option value="en">English</option>
            <option value="fr">French</option>
            <option value="es">Spanish</option>
            <option value="de">German</option>
            <option value="it">Italian</option>
            <option value="pt">Portuguese</option>
            <option value="ru">Russian</option>
          </select>
        </div>

        <div className="setting">
          <span className="setting__label">Song length</span>
          <p className="duration-line" aria-live="polite">
            Song length: about {formatTime(form.seconds)}, set from your lyrics.
          </p>
        </div>

        <div className="setting setting--switch">
          <div>
            <span className="setting__label">Instrumental</span>
            <span className="setting__sub">No vocals</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.instrumental}
            aria-label="Instrumental"
            className={`switch ${form.instrumental ? 'is-on' : ''}`}
            onClick={() => onChange({ instrumental: !form.instrumental })}
            disabled={busy}
          >
            <span className="switch__thumb" />
          </button>
        </div>
      </div>

      <div className="field">
        <div className="field__top">
          <label className="field__label" htmlFor="model-select">
            Model <span className="field__optional">Engine</span>
          </label>
        </div>
        <select
          id="model-select"
          className="text-input"
          value={selectedModel}
          onChange={(event) => onModelChange(event.target.value)}
          disabled={busy}
        >
          <option value="auto">Auto (best available)</option>
          {models
            .filter((group) => group.key !== 'auto')
            .map((group) => (
              <optgroup key={group.key} label={group.name}>
                {group.hosts.length > 1 && (
                  <option value={`model:${group.key}`}>{group.name} (all servers)</option>
                )}
                {group.hosts.map((host) => (
                  <option key={host.id} value={`host:${host.id}`} disabled={host.busy}>
                    {host.label}{host.busy ? ' (busy, uses another server)' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
        </select>
        {modelNote && <p className="field__help">{modelNote}</p>}
        {droppedModels.length > 0 && (
          <p className="field__help">
            Dropped: {droppedModels.map((item) => `${item.name} (${item.reason})`).join('; ')}
          </p>
        )}
      </div>

      {error && (
        <div className="form-error" role="alert">
          <AlertIcon size={17} />
          <span>{error}</span>
        </div>
      )}

      <p className="copyright-note">
        These songs are new AI tracks. Free for personal and commercial use, no royalties and no credit needed. Do not paste lyrics from existing songs.
      </p>

      <div className="composer__submit">
        <button type="submit" className="btn btn--create" disabled={busy}>
          {busy ? (
            <>
              <span className="spinner" aria-hidden="true" />
              Creating your song…
            </>
          ) : (
            <>
              <SparklesIcon size={19} />
              Create song
            </>
          )}
        </button>
        <span className="composer__hint">{hint}</span>
      </div>
    </form>
  );
}
