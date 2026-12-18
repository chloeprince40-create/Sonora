import type { Song } from '../types';
import { formatTime, styleTags } from '../lib';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  MuteIcon,
  PauseIcon,
  PlayIcon,
  VolumeIcon,
} from './Icons';
import { SongCover } from './SongCover';
import { Waveform } from './Waveform';

interface PlayerBarProps {
  song: Song;
  playing: boolean;
  progress: number;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (ratio: number) => void;
  onVolume: (value: number) => void;
  onToggleMute: () => void;
}

export function PlayerBar({
  song,
  playing,
  progress,
  currentTime,
  duration,
  volume,
  muted,
  hasPrev,
  hasNext,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolume,
  onToggleMute,
}: PlayerBarProps) {
  const tags = styleTags(song.style, 2);

  return (
    <footer className="player" aria-label="Now playing">
      <div className="player__inner">
        <div className="player__track">
          <SongCover seed={song.id} title={song.title} size="sm" className="player__cover" />
          <div className="player__meta">
            <strong className="truncate">{song.title}</strong>
            <span className="truncate">
              {song.instrumental ? 'Instrumental' : tags.join(' · ') || 'Original song'}
            </span>
          </div>
        </div>

        <div className="player__center">
          <div className="player__controls">
            <button
              type="button"
              className="player__skip"
              onClick={onPrev}
              disabled={!hasPrev}
              aria-label="Previous song"
            >
              <ChevronLeftIcon size={20} />
            </button>
            <button
              type="button"
              className="player__play"
              onClick={onTogglePlay}
              aria-label={playing ? `Pause ${song.title}` : `Play ${song.title}`}
            >
              {playing ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
            </button>
            <button
              type="button"
              className="player__skip"
              onClick={onNext}
              disabled={!hasNext}
              aria-label="Next song"
            >
              <ChevronRightIcon size={20} />
            </button>
          </div>

          <div className="player__timeline">
            <span className="player__time">{formatTime(currentTime)}</span>
            <Waveform
              seed={song.id}
              progress={progress}
              bars={56}
              onSeek={onSeek}
              label={`Seek in ${song.title}`}
            />
            <span className="player__time">{formatTime(duration || song.seconds)}</span>
          </div>
        </div>

        <div className="player__side">
          <button
            type="button"
            className="player__volume-btn"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute' : 'Mute'}
          >
            {muted || volume === 0 ? <MuteIcon size={19} /> : <VolumeIcon size={19} />}
          </button>
          <input
            className="volume-range"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={muted ? 0 : volume}
            onChange={(event) => onVolume(Number(event.target.value))}
            aria-label="Volume"
          />
          <a
            className="icon-btn player__download"
            href={song.downloadUrl}
            download={song.fileName || ''}
            title="Download song"
            aria-label={`Download ${song.title}`}
          >
            <DownloadIcon size={18} />
          </a>
        </div>
      </div>
    </footer>
  );
}
