export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect x="10" y="10" width="44" height="44" rx="8" fill="currentColor" />
      <g stroke="currentColor" strokeWidth="4" strokeLinecap="round">
        <path d="M20 4v6M32 4v6M44 4v6M20 54v6M32 54v6M44 54v6M4 20h6M4 32h6M4 44h6M54 20h6M54 32h6M54 44h6" />
      </g>
      <rect x="20" y="20" width="10" height="10" rx="2" fill="#ffbf00" />
      <rect x="34" y="20" width="10" height="10" rx="2" fill="#59c059" />
      <rect x="20" y="34" width="10" height="10" rx="2" fill="#4c97ff" />
      <rect x="34" y="34" width="10" height="10" rx="2" fill="#ff8c1a" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      <span className="logo-text">Fabric</span>
    </span>
  );
}
