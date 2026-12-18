import { useMemo } from 'react';
import { barHeights } from '../lib';

interface WaveformProps {
  seed: string;
  progress?: number;
  bars?: number;
  onSeek?: (ratio: number) => void;
  className?: string;
  label?: string;
}

export function Waveform({
  seed,
  progress = 0,
  bars = 48,
  onSeek,
  className = '',
  label = 'Seek in song',
}: WaveformProps) {
  const heights = useMemo(() => barHeights(seed, bars), [seed, bars]);
  const clamped = Math.min(1, Math.max(0, progress));
  const activeBars = Math.round(clamped * bars);

  return (
    <div className={`wave ${onSeek ? 'wave--interactive' : ''} ${className}`.trim()}>
      {heights.map((height, index) => (
        <span
          key={index}
          className={`wave__bar ${index < activeBars ? 'is-on' : ''}`}
          style={{ height: `${height}%` }}
        />
      ))}
      {onSeek && (
        <input
          className="wave__input"
          type="range"
          min={0}
          max={1000}
          step={1}
          value={Math.round(clamped * 1000)}
          onChange={(event) => onSeek(Number(event.target.value) / 1000)}
          aria-label={label}
        />
      )}
    </div>
  );
}
