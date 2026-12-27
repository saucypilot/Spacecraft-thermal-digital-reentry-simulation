/** Placeholder shell for the Earth / trajectory viewport (real Three.js scene arrives with the visualization phase). */
export function EarthViewport() {
  return (
    <div className="viewport viewport--earth" role="img" aria-label="Earth view — awaiting trajectory">
      <div className="viewport-stage">
        <div className="stage-grid stage-grid--stars" aria-hidden="true" />
        <div className="viewport-empty viewport-empty--earth">
          <svg className="globe-empty" viewBox="0 0 220 208" aria-hidden="true" focusable="false">
            <defs>
              <radialGradient id="ph-globe-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0.62" stopColor="#3f8fe0" stopOpacity="0" />
                <stop offset="0.8" stopColor="#3f8fe0" stopOpacity="0.26" />
                <stop offset="1" stopColor="#3f8fe0" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="ph-globe-fill" cx="34%" cy="30%" r="78%">
                <stop offset="0" stopColor="#2b6f9f" />
                <stop offset="0.32" stopColor="#144066" />
                <stop offset="0.6" stopColor="#0a223a" />
                <stop offset="0.86" stopColor="#05111f" />
                <stop offset="1" stopColor="#030a12" />
              </radialGradient>
              <linearGradient id="ph-arc-flown" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0" stopColor="#54d6ff" />
                <stop offset="0.65" stopColor="#ff9a3d" />
                <stop offset="1" stopColor="#ffe2a3" />
              </linearGradient>
            </defs>
            <circle cx="110" cy="112" r="104" fill="url(#ph-globe-glow)" />
            <circle cx="110" cy="112" r="74" fill="url(#ph-globe-fill)" stroke="rgba(130,190,255,0.35)" strokeWidth="1" />
            <path
              d="M66 82c13-15 34-19 50-11 9 4 7 16-2 23-10 8-25 5-33 13-9 9-23 4-15-25Z"
              fill="rgba(86,178,134,0.3)"
            />
            <path
              d="M118 128c12-9 29-5 35 8 4 11-4 23-17 25-14 2-26-8-24-19 0-6 2-10 6-14Z"
              fill="rgba(86,178,134,0.22)"
            />
            <path
              d="M36 148C70 84 122 34 198 50"
              fill="none"
              stroke="rgba(130,170,210,0.38)"
              strokeWidth="1.5"
              strokeDasharray="3 5"
              strokeLinecap="round"
            />
            <path
              d="M36 148C62 102 96 68 138 52"
              fill="none"
              stroke="url(#ph-arc-flown)"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx="138" cy="52" r="10" fill="rgba(255,150,70,0.16)" />
            <circle cx="138" cy="52" r="5.2" fill="rgba(255,170,90,0.35)" />
            <circle cx="138" cy="52" r="2.8" fill="#ffe2a3" />
          </svg>
          <div className="empty-title">Earth view</div>
          <p className="empty-text">
            The entry arc, travelled and remaining trajectory, and the capsule&rsquo;s position relative to Earth
            appear here.
          </p>
        </div>
        <div className="hud hud--tl">
          <span className="hud-chip">
            <span className="hud-key">Scale</span> Altitude ×12
          </span>
        </div>
        <div className="hud hud--br">
          <span className="hud-chip hud-chip--dim">Marker not to scale</span>
        </div>
      </div>
    </div>
  );
}
