/** The firefly mark: a small firefly whose light is the only bright thing on it. */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <radialGradient id="firefly-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#FFB347" stopOpacity="0.7" />
          <stop offset="1" stopColor="#FFB347" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle className="logo-glow" cx="16" cy="20.5" r="11" fill="url(#firefly-glow)" />
      <path d="M14.6 8.6 12.4 5.4M17.4 8.6l2.2-3.2" stroke="#6A6A78" strokeWidth="0.9" strokeLinecap="round" fill="none" />
      <ellipse cx="9.6" cy="13.4" rx="6.2" ry="2.7" transform="rotate(-32 9.6 13.4)" fill="#fff" fillOpacity="0.14" stroke="#fff" strokeOpacity="0.38" strokeWidth="0.7" />
      <ellipse cx="22.4" cy="13.4" rx="6.2" ry="2.7" transform="rotate(32 22.4 13.4)" fill="#fff" fillOpacity="0.14" stroke="#fff" strokeOpacity="0.38" strokeWidth="0.7" />
      <circle cx="16" cy="11" r="2.9" fill="#5A5A66" />
      <ellipse cx="16" cy="20" rx="3.9" ry="5.6" fill="#FFB347" />
    </svg>
  );
}
