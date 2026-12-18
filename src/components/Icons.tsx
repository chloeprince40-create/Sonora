import type { ReactNode, SVGProps } from 'react';

interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  size?: number;
}

function Base({ size = 20, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function LogoMark({ size = 34, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true" {...rest}>
      <rect width="40" height="40" rx="12" fill="url(#logo-g)" />
      <rect x="9" y="17" width="4" height="10" rx="2" fill="#101014" />
      <rect x="15" y="9" width="4" height="22" rx="2" fill="#101014" />
      <rect x="21" y="13" width="4" height="16" rx="2" fill="#101014" />
      <rect x="27" y="19" width="4" height="8" rx="2" fill="#101014" />
      <defs>
        <linearGradient id="logo-g" x1="4" y1="2" x2="36" y2="39" gradientUnits="userSpaceOnUse">
          <stop stopColor="#d7ff5f" />
          <stop offset="0.55" stopColor="#ffd36b" />
          <stop offset="1" stopColor="#ff7a59" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function PlayIcon({ size = 20, ...rest }: IconProps) {
  return (
    <Base size={size} {...rest}>
      <path d="M8.2 5.4c0-1 1.1-1.6 1.9-1.1l9.3 6.1c.8.5.8 1.7 0 2.2l-9.3 6.1c-.8.5-1.9-.1-1.9-1.1V5.4Z" fill="currentColor" stroke="none" />
    </Base>
  );
}

export function PauseIcon({ size = 20, ...rest }: IconProps) {
  return (
    <Base size={size} {...rest}>
      <rect x="6.2" y="4.6" width="4.2" height="14.8" rx="1.4" fill="currentColor" stroke="none" />
      <rect x="13.6" y="4.6" width="4.2" height="14.8" rx="1.4" fill="currentColor" stroke="none" />
    </Base>
  );
}

export function SparklesIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18.1l-1.8-5.5L4.7 10.8 10.2 9 12 3.5Z" />
      <path d="m19 15 .7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z" />
      <path d="m5 3 .6 1.9L7.5 5.5 5.6 6.1 5 8l-.6-1.9L2.5 5.5l1.9-.6L5 3Z" />
    </Base>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 5v14M5 12h14" />
    </Base>
  );
}

export function PenIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z" />
    </Base>
  );
}

export function LibraryIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" />
    </Base>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m14.5 6-6 6 6 6" />
    </Base>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m9.5 6 6 6-6 6" />
    </Base>
  );
}

export function ArrowRightIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 12h16M14 6l6 6-6 6" />
    </Base>
  );
}

export function DownloadIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4.5 17v2.2c0 .7.6 1.3 1.3 1.3h12.4c.7 0 1.3-.6 1.3-1.3V17" />
    </Base>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 6.5h16M9.5 6.5V4.8c0-.7.6-1.3 1.3-1.3h2.4c.7 0 1.3.6 1.3 1.3v1.7" />
      <path d="m6.5 6.5.8 12.2c.1.8.7 1.3 1.5 1.3h6.4c.8 0 1.4-.5 1.5-1.3l.8-12.2" />
      <path d="M10 10.5v5.5M14 10.5v5.5" />
    </Base>
  );
}

export function ReuseIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 5.5v5h5" />
      <path d="M5.2 14a7.5 7.5 0 1 0 1.6-7.8L4 8.8" />
    </Base>
  );
}

export function ShuffleIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M3.5 7h3.2c4.8 0 5.8 10 10.6 10h3.2" />
      <path d="m17.5 14 3 3-3 3" />
      <path d="M3.5 17h3.2c1.8 0 3-1.4 4-3.1M13.3 9.6c1-1.6 2.2-2.6 4-2.6h3.2" />
      <path d="m17.5 4 3 3-3 3" />
    </Base>
  );
}

export function VolumeIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 9.5v5h3.2l4.3 3.6V5.9L7.2 9.5H4Z" />
      <path d="M15 9a4.4 4.4 0 0 1 0 6M17.6 6.4a8 8 0 0 1 0 11.2" />
    </Base>
  );
}

export function MuteIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 9.5v5h3.2l4.3 3.6V5.9L7.2 9.5H4Z" />
      <path d="m15.5 9.5 5 5M20.5 9.5l-5 5" />
    </Base>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M12 3.8 2.8 19.4c-.4.7.1 1.6.9 1.6h16.6c.8 0 1.3-.9.9-1.6L12 3.8Z" />
      <path d="M12 9.5v4.5M12 17.2v.1" />
    </Base>
  );
}

export function MusicIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M9 18V6.2l10-2v11.4" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="16.5" cy="15.6" r="2.5" />
    </Base>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Base>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.2M12 7.8v.1" />
    </Base>
  );
}

export function KeyIcon(props: IconProps) {
  return (
    <Base {...props}>
      <circle cx="8" cy="15.5" r="4" />
      <path d="m11 12.6 8.6-8.6M15.3 8.3l2.6 2.6M18.2 5.4l2.2 2.2" />
    </Base>
  );
}

export function ExternalIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M14 4h6v6M20 4l-9.2 9.2" />
      <path d="M10.5 5.5H6.2C5 5.5 4 6.5 4 7.7v10.1C4 19 5 20 6.2 20h10.1c1.2 0 2.2-1 2.2-2.2v-4.3" />
    </Base>
  );
}
