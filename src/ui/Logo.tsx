import { useId } from 'react';

export function Logo({ size = 30 }: { size?: number }) {
  const uid = useId().replace(/:/g, '');
  const heat = `logo-heat-${uid}`;
  const bg = `logo-bg-${uid}`;
  const glow = `logo-glow-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={heat} x1="0" y1="1" x2="0.9" y2="0">
          <stop offset="0" stopColor="#ff4d1f" />
          <stop offset="0.5" stopColor="#ff8a2a" />
          <stop offset="0.82" stopColor="#ffd166" />
          <stop offset="1" stopColor="#fff3cf" />
        </linearGradient>
        <linearGradient id={bg} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#182a45" />
          <stop offset="1" stopColor="#060b14" />
        </linearGradient>
        <radialGradient id={glow} cx="0.5" cy="0.42" r="0.55">
          <stop offset="0" stopColor="#ff7b1c" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ff7b1c" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill={`url(#${bg})`} stroke="#2c4568" />
      <circle cx="16" cy="15" r="12" fill={`url(#${glow})`} />
      {/* bow shock arcs */}
      <path d="M5.2 13.6c1.2-3.4 3.8-5.8 7.2-6.9" stroke="#54d6ff" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity="0.9" />
      <path d="M26.8 13.6c-1.2-3.4-3.8-5.8-7.2-6.9" stroke="#54d6ff" strokeWidth="1.5" strokeLinecap="round" fill="none" opacity="0.9" />
      {/* capsule heat shield */}
      <path
        d="M16 7.9c3.7 2.6 5.6 5.8 5.6 9.4 0 3.8-1.9 6.8-5.6 9.2-3.7-2.4-5.6-5.4-5.6-9.2 0-3.6 1.9-6.8 5.6-9.4Z"
        fill={`url(#${heat})`}
      />
      <path
        d="M16 11.6c1.95 1.7 3 3.6 3 5.7 0 2.3-.95 4.2-3 5.8-2.05-1.6-3-3.5-3-5.8 0-2.1 1.05-4 3-5.7Z"
        fill="#20100b"
        opacity="0.55"
      />
      <path d="M16 14.2c.9.9 1.4 1.9 1.4 3.1 0 1.3-.45 2.4-1.4 3.3-.95-.9-1.4-2-1.4-3.3 0-1.2.5-2.2 1.4-3.1Z" fill="#ffd166" opacity="0.9" />
    </svg>
  );
}
