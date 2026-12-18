import type { CSSProperties } from 'react';
import { catalogNumber, coverVars } from '../lib';

interface SongCoverProps {
  seed: string;
  title: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

export function SongCover({ seed, title, size = 'md', className = '' }: SongCoverProps) {
  const firstLetter = (title.trim().charAt(0) || 'S').toUpperCase();
  const style = coverVars(seed) as CSSProperties;

  return (
    <div
      className={`cover cover--${size} ${className}`.trim()}
      style={style}
      aria-hidden="true"
    >
      <span className="cover__label">SONORA</span>
      <span className="cover__letter">{firstLetter}</span>
      <span className="cover__cat">S—{catalogNumber(`${seed}${title}`)}</span>
      <span className="cover__rings" />
      <span className="cover__grain" />
    </div>
  );
}
