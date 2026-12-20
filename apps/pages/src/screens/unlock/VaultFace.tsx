import { memo, useId } from "react";

function angles(count: number) {
  return Array.from({ length: count }, (_, i) => (i * 360) / count);
}

/** The moving parts share a centre. Bolts slide along their own local axes,
 * independently of the numbered dial and the handwheel. */
export const VaultFace = memo(function VaultFace() {
  const id = useId();
  const hatch = `url(#${id})`;
  return (
    <svg
      className="vault-face"
      viewBox="-300 -300 600 600"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
    >
      <defs>
        <pattern
          id={id}
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(38)"
        >
          <path d="M0 0V4" stroke="currentColor" strokeWidth="1.3" />
        </pattern>
      </defs>
      <g opacity=".5">
        <circle r="288" strokeDasharray="2 6" />
        <path d="M-300 0H300M0 -300V300" strokeDasharray="16 6 2 6" />
        {angles(4).map((a) => (
          <path
            key={a}
            transform={`rotate(${a})`}
            d="M-270 -246h24v-24 M-246 -246l56 56 M-5 -287h10 M0 -296v18"
          />
        ))}
      </g>
      <circle r="263" fill="var(--steel)" strokeWidth="2" />
      <circle r="258" strokeWidth="5" />
      <circle r="249" />
      <circle r="240" strokeWidth="12" stroke={hatch} />
      {angles(32).map((a) => (
        <g transform={`rotate(${a + 5.625})`} key={a}>
          <circle cy="-240" r="5" fill="var(--steel)" />
          <path d="M-2 -242l4 4" />
        </g>
      ))}
      <circle r="231" />
      <circle r="221" strokeWidth="3" />
      <circle r="215" />
      {angles(12).map((a) => (
        <g key={a} transform={`rotate(${a})`}>
          <g className="vault-face__bolt">
            <path
              fill="var(--steel)"
              strokeWidth="2"
              d="M-13 -245h26l4 4v60h-34v-60Z"
            />
            <path d="M-11 -240v55M10 -240v55M7 -240v55M4 -240v55" />
          </g>
          <path fill="var(--steel)" d="M-22 -214h44v25h-44Z" />
          <path d="M-22 -210h44m0 16h-44M-13 -210v16M13 -210v16" />
          <path d="M-42 -197v18h-30" opacity=".6" />
        </g>
      ))}
      <circle r="185" fill="var(--steel)" strokeWidth="2" />
      <circle r="179" />
      <path d="M-7 -193H7L0 -183Z" fill="currentColor" />
      <g className="vault-face__dial">
        {angles(100).map((a, i) => (
          <path
            key={a}
            transform={`rotate(${a})`}
            d={i % 5 === 0 ? "M0 -176v16" : "M0 -176v7"}
            strokeWidth={i % 5 === 0 ? 2 : 1}
          />
        ))}
        {angles(20).map((a, i) => (
          <text
            key={a}
            transform={`rotate(${a})`}
            y="-145"
            fontSize="13"
            fill="currentColor"
            stroke="none"
            textAnchor="middle"
          >
            {String(i * 5).padStart(2, "0")}
          </text>
        ))}
      </g>
      <circle r="135" />
      <circle r="127" strokeWidth="8" stroke={hatch} />
      <circle r="119" />
      <circle r="99" strokeDasharray="1 5" />
      <Handwheel hatch={hatch} />
    </svg>
  );
});

function Handwheel({ hatch }: { hatch: string }) {
  return (
    <g className="vault-face__wheel">
      {angles(6).map((a) => (
        <g transform={`rotate(${a + 30})`} key={a}>
          <path fill="var(--steel)" strokeWidth="2" d="M-7 -106h14l5 68h-24Z" />
          <path d="M-4 -106l-3 67M4 -106l3 67" />
          <circle cy="-112" r="13" fill="var(--steel)" strokeWidth="2" />
          <circle cy="-112" r="8" fill={hatch} />
        </g>
      ))}
      <circle r="51" fill="var(--steel)" strokeWidth="3" />
      <circle r="45" />
      <circle r="37" fill="currentColor" />
      <path
        fill="var(--steel)"
        stroke="none"
        d="M-17 -17h24v34h-24ZM12.4 -17H17V17H12.4Z"
        fillRule="evenodd"
      />
    </g>
  );
}
