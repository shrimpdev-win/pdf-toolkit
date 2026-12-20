/**
 * One icon set for the whole app: 20×20 grid, 1.5px round strokes, two tones.
 * The sheet uses the text colour, the verb uses `--icon-verb` (cobalt unless a parent overrides it).
 */
import type { SVGProps } from 'react';

/** [sheet strokes, verb strokes] */
const paths = {
  // Tools
  merge: ['M3 3.5h4.5v13H3zM12.5 3.5H17v13h-4.5z', 'M10 2.5v15'],
  compress: ['M5 7.5V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v3.5M5 12.5V16a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3.5', 'M2.5 10h15M8 5.8l2 2 2-2M8 14.2l2-2 2 2'],
  organize: ['M3 3h5v6.5H3zM12 10.5h5V17h-5z', 'M11.5 4.5h2a2 2 0 0 1 2 2v1M13.9 6l1.6 1.6L17.1 6M8.5 15.5h-2a2 2 0 0 1-2-2v-1M6.1 14l-1.6-1.6L2.9 14'],
  split: ['M8 3H4.5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1H8M12 3h3.5a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H12', 'M10 2v2.2M10 6.8V9M10 11v2.2M10 15.8V18'],
  image: ['M11.5 3H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7.5zM11.5 3v4.5H16', 'm4.5 15.5 3.2-3.7 2.3 2.4 1.7-1.7 3.8 3.5'],
  protect: ['M9 17H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h6.5L16 7.5V9M11.5 3v4.5H16', 'M11.5 13h6v4.5h-6zM12.8 13v-1a1.7 1.7 0 0 1 3.4 0v1'],
  // Views
  list: ['M8 5h9M8 10h9M8 15h9', 'M3 3.7h2.2v2.6H3zM3 8.7h2.2v2.6H3zM3 13.7h2.2v2.6H3z'],
  board: ['M3.5 3H8v5.8H3.5zM12 3h4.5v5.8H12zM3.5 11.2H8V17H3.5z', 'M12 11.2h4.5V17H12z'],
  table: ['M3 4h14v12H3zM3 12h14M8 8v8', 'M3 8h14'],
  compare: ['M3 4h5v12H3zM12 4h5v12h-5z', 'M10 2.5v15'],
  // Page actions
  rotateLeft: ['M6.5 10.5h8v6.5h-8z', 'M13.8 7A5.2 5.2 0 0 0 4 7.2M3.4 3.8l.5 3.6 3.6-.6'],
  rotateRight: ['M5.5 10.5h8v6.5h-8z', 'M6.2 7A5.2 5.2 0 0 1 16 7.2M16.6 3.8l-.5 3.6-3.6-.6'],
  exclude: ['M11 3H5.5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1H9M11 3l4 4v2M11 3v4h4', 'M12 12l5 5M17 12l-5 5'],
  restore: ['M11 3H5.5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1H9M11 3l4 4v2M11 3v4h4', 'M14.5 11.8v5.4M11.8 14.5h5.4'],
  move: ['M3 4h5v12H3z', 'M10.5 10H17M14.2 7.2 17 10l-2.8 2.8'],
  zoom: ['M8.8 14.6a5.8 5.8 0 1 0 0-11.6 5.8 5.8 0 0 0 0 11.6zM13 13l4 4', 'M8.8 6.4v4.8M6.4 8.8h4.8'],
  grip: ['', 'M7.5 5h.01M12.5 5h.01M7.5 10h.01M12.5 10h.01M7.5 15h.01M12.5 15h.01'],
  scissors: ['M7 7.2 16.5 14M7 12.8 16.5 6', 'M5.2 8a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2zM5.2 16.2a2.1 2.1 0 1 0 0-4.2 2.1 2.1 0 0 0 0 4.2z'],
  // Files and locks
  file: ['M11.5 3H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7.5z', 'M11.5 3v4.5H16'],
  folder: ['M3 5.5a1 1 0 0 1 1-1h3.6l1.8 2H16a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z', 'M3 9.5h14'],
  lock: ['M5 9h10v8H5z', 'M7 9V6.5a3 3 0 0 1 6 0V9M10 12.2v1.8'],
  unlock: ['M5 9h10v8H5z', 'M7 9V6a3 3 0 0 1 5.8-1M10 12.2v1.8'],
  eye: ['M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5z', 'M10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z'],
  eyeOff: ['M2.5 10S5.2 5 10 5s7.5 5 7.5 5-2.7 5-7.5 5-7.5-5-7.5-5z', 'M4 16 16 4'],
  // Shell
  plus: ['', 'M10 4v12M4 10h12'],
  undo: ['', 'M4 8h8a4.5 4.5 0 0 1 0 9H8M7.2 4.8 4 8l3.2 3.2'],
  search: ['M9 15A6 6 0 1 0 9 3a6 6 0 0 0 0 12z', 'M13.4 13.4 17 17'],
  settings: ['M3 6h6M14 6h3M3 14h3M11 14h6', 'M11.5 8.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM8.5 16.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z'],
  keyboard: ['M2.5 5.5h15v9h-15z', 'M5.5 8.5h.01M8.5 8.5h.01M11.5 8.5h.01M14.5 8.5h.01M7 11.5h6'],
  close: ['M5 5l10 10M15 5 5 15', ''],
  check: ['', 'M4 10.5 8 14.5 16 6'],
  up: ['', 'M10 16V4.5M5.5 9 10 4.5 14.5 9'],
  down: ['', 'M10 4v11.5M5.5 11l4.5 4.5 4.5-4.5'],
  left: ['', 'M12.5 4.5 7 10l5.5 5.5'],
  right: ['', 'M7.5 4.5 13 10l-5.5 5.5'],
  forward: ['', 'M4 10h11.5M11 5.5l4.5 4.5-4.5 4.5'],
  // Status and theme
  ok: ['', 'M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM6.8 10.2l2.2 2.2 4.2-4.6'],
  warn: ['', 'M10 3 2.8 16h14.4zM10 8v3.8M10 13.9h.01'],
  info: ['', 'M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM10 9.2v4.3M10 6.5h.01'],
  shield: ['M10 2.8 16 5v4.5c0 3.6-2.4 6.4-6 7.7-3.6-1.3-6-4.1-6-7.7V5z', 'M7.4 9.8l1.9 1.9 3.4-3.7'],
  system: ['M3 4h14v9.5H3z', 'M7.5 17h5M10 13.5V17'],
  sun: ['M10 13.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M10 2.2v1.6M10 16.2v1.6M2.2 10h1.6M16.2 10h1.6M4.5 4.5l1.1 1.1M14.4 14.4l1.1 1.1M4.5 15.5l1.1-1.1M14.4 5.6l1.1-1.1'],
  moon: ['M16.5 11.8A7 7 0 0 1 8.2 3.5a7 7 0 1 0 8.3 8.3z', ''],
} satisfies Record<string, [string, string]>;

export type IconName = keyof typeof paths;

/** Decorative by default; icon-only buttons carry their own `aria-label`. */
export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  const [sheet, verb] = paths[name];
  return (
    <svg
      className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" strokeWidth={name === 'grip' || size < 18 ? 1.75 : 1.5}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}
    >
      {sheet && <path d={sheet} stroke="currentColor" />}
      {verb && <path d={verb} stroke="var(--icon-verb, var(--accent))" />}
    </svg>
  );
}

/** App mark: a folded sheet over the three-part result strip. Brand colours stay fixed in both themes. */
export function BrandMark({ size = 24 }: { size?: number }) {
  const small = size <= 24;
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
      <rect x="32" y="32" width="960" height="960" rx="216" fill="#1F4BD8" />
      {small ? (
        <>
          <path d="M296 176h420a40 40 0 0 1 40 40v392H256V216a40 40 0 0 1 40-40z" fill="#fff" />
          <path d="M256 664h232v184H296a40 40 0 0 1-40-40z" fill="#5FD3BC" />
          <path d="M536 664h220v144a40 40 0 0 1-40 40H536z" fill="#FFC65C" />
        </>
      ) : (
        <>
          <path d="M296 176h300l160 160v272H256V216a40 40 0 0 1 40-40z" fill="#fff" />
          <path d="M596 176v120a40 40 0 0 0 40 40h120z" fill="#B9C8F7" />
          <path d="M256 664h152v184H296a40 40 0 0 1-40-40z" fill="#5FD3BC" />
          <path d="M436 664h152v184H436z" fill="#FFC65C" />
          <path d="M616 664h140v144a40 40 0 0 1-40 40H616z" fill="#fff" />
        </>
      )}
    </svg>
  );
}

/** Home illustration: a small stack of sheets, the front one folded at the corner. */
export function PaperStack() {
  return (
    <svg className="paper-stack" viewBox="0 0 220 200" aria-hidden="true" focusable="false">
      <g transform="rotate(-9 110 110)"><rect x="52" y="26" width="112" height="150" rx="2" fill="var(--paper-back)" /></g>
      <g transform="rotate(6 110 110)"><rect x="58" y="24" width="112" height="150" rx="2" fill="var(--paper)" stroke="var(--paper-line)" /></g>
      <path d="M54 22h84l30 30v122H54z" fill="var(--paper)" stroke="var(--paper-line)" />
      <path d="M138 22v30h30z" fill="var(--paper-back)" />
      <path d="M72 70h62M72 84h76M72 98h54" stroke="var(--paper-back)" strokeWidth="5" strokeLinecap="round" />
      <path d="M72 146h26" stroke="var(--doc-1)" strokeWidth="8" /><path d="M102 146h20" stroke="var(--doc-2)" strokeWidth="8" />
      <path d="M126 146h24" stroke="var(--accent)" strokeWidth="8" />
    </svg>
  );
}
