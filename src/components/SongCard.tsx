import type { Song } from '../types';
import { formatTime, styleTags } from '../lib';
import { DownloadIcon, PauseIcon, PlayIcon, ReuseIcon, TrashIcon } from './Icons';
import { SongCover } from './SongCover';

interface SongRowProps {
  song: Song;
  active: boolean;
  playing: boolean;
  onPlay: (song: Song) => void;
  onReuse: (song: Song) => void;
}

function Equalizer({ active, playing }: { active: boolean; playing: boolean }) {
  if (!active) return null;
  return (
    <span className={`eq ${playing ? 'is-playing' : ''}`} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

export function SongRow({ song, active, playing, onPlay, onReuse }: SongRowProps) {
  const tags = styleTags(song.style, 2);
  return (
    <article className={`song-row ${active ? 'is-active' : ''}`}>
      <button
        type="button"
        className="song-row__cover"
        onClick={() => onPlay(song)}
        aria-label={active && playing ? `Pause ${song.title}` : `Play ${song.title}`}
      >
        <SongCover seed={song.id} title={song.title} size="sm" />
        <span className="song-row__cover-play">
          {active && playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
        </span>
      </button>

      <button type="button" className="song-row__info" onClick={() => onPlay(song)}>
        <span className="song-row__title">
          <span className="truncate">{song.title}</span>
          <Equalizer active={active} playing={playing} />
        </span>
        <span className="song-row__meta truncate">
          {song.instrumental ? 'Instrumental' : tags.join(' · ') || song.style}
          {song.engine ? ` · ${song.engine}` : ''}{song.host ? ` · ${song.host}` : ''}{song.fallbackFrom ? ` · unavailable: ${song.fallbackFrom}` : ''}
        </span>
      </button>

      <span className="song-row__time" aria-label={`${formatTime(song.seconds)} long`}>
        {formatTime(song.seconds)}
      </span>

      <div className="song-row__actions">
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          onClick={() => onReuse(song)}
          title="Reuse words and style"
          aria-label={`Reuse words and style from ${song.title}`}
        >
          <ReuseIcon size={15} />
        </button>
        <a
          className="icon-btn icon-btn--sm"
          href={song.downloadUrl}
          download={song.fileName || ''}
          title="Download song"
          aria-label={`Download ${song.title}`}
        >
          <DownloadIcon size={15} />
        </a>
      </div>
    </article>
  );
}

interface SongTileProps {
  song: Song;
  active: boolean;
  playing: boolean;
  onPlay: (song: Song) => void;
  onReuse: (song: Song) => void;
  onDelete: (song: Song) => void;
}

export function SongTile({ song, active, playing, onPlay, onReuse, onDelete }: SongTileProps) {
  const tags = styleTags(song.style, 3);
  return (
    <article className={`song-tile ${active ? 'is-active' : ''}`}>
      <div className="song-tile__art">
        <SongCover seed={song.id} title={song.title} size="md" />
        <span className="song-tile__badge">{song.instrumental ? 'Instrumental' : formatTime(song.seconds)}</span>
        <button
          type="button"
          className="song-tile__play"
          onClick={() => onPlay(song)}
          aria-label={active && playing ? `Pause ${song.title}` : `Play ${song.title}`}
        >
          {active && playing ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
        </button>
      </div>

      <div className="song-tile__body">
        <div className="song-tile__text">
          <h3 className="truncate">
            <button type="button" className="song-tile__title-btn" onClick={() => onPlay(song)}>
              {song.title}
            </button>
          </h3>
          <p className="truncate">{tags.join(' · ') || song.style}{song.engine ? ` · ${song.engine}` : ''}{song.host ? ` · ${song.host}` : ''}{song.fallbackFrom ? ` · unavailable: ${song.fallbackFrom}` : ''}</p>
        </div>
        <div className="song-tile__foot">
          <span className="song-tile__length">
            <Equalizer active={active} playing={playing} />
            {formatTime(song.seconds)}
          </span>
          <div className="song-tile__actions">
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => onReuse(song)}
              title="Reuse words and style"
              aria-label={`Reuse words and style from ${song.title}`}
            >
              <ReuseIcon size={15} />
            </button>
            <a
              className="icon-btn icon-btn--sm"
              href={song.downloadUrl}
              download={song.fileName || ''}
              title="Download song"
              aria-label={`Download ${song.title}`}
            >
              <DownloadIcon size={15} />
            </a>
            <button
              type="button"
              className="icon-btn icon-btn--sm icon-btn--danger"
              onClick={() => onDelete(song)}
              title="Remove from library"
              aria-label={`Remove ${song.title} from your library`}
            >
              <TrashIcon size={15} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
