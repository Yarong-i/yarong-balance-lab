/**
 * Line icons drawn for this project (24 × 24 grid, one stroked path each). Redrawn from scratch in P5.3 so every
 * icon has a known origin; `logo` is the project's brand mark (designed for this project by the author with AI help). See THIRD_PARTY_NOTICES.md.
 */
const P = {
  logo: 'M2 18L8 5h5L7 18z M11 18l6-13h5l-6 13z',
  box: 'M12 2.5 20.5 7v10L12 21.5 3.5 17V7z M3.5 7 12 11.5 20.5 7 M12 11.5v10',
  clock: 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z M12 7.5V12l3 2',
  target: 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M12 12h.01',
  chart: 'M4 4v16h16 M7.5 15.5l4-4.5 3 2.5 5-6.5',
  tune: 'M4 7h4M12 7h8M4 17h10M18 17h2M8 4.5v5h4v-5zM14 14.5v5h4v-5z',
  play: 'M7 5v14l11-7z',
  table: 'M4 5h16v14H4zM4 10.5h16M10 10.5V19',
  layers: 'M12 3.5 21 8l-9 4.5L3 8z M3 12.5l9 4.5 9-4.5 M3 16.5 12 21l9-4.5',
  folder: 'M3.5 6.5h6l2 2h9v10h-17z M3.5 11h17',
  users: 'M12.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z M3 19.5c0-3 2.7-5 6-5s6 2 6 5 M15.5 4.8a3.2 3.2 0 0 1 0 6.4 M17.5 14.5c2 .5 3.5 2.2 3.5 5',
  arrow: 'M4.5 12h15M14 6.5l5.5 5.5-5.5 5.5',
  plus: 'M12 4.5v15M4.5 12h15',
  down: 'M6.5 9.5 12 15l5.5-5.5',
  up: 'M6.5 14.5 12 9l5.5 5.5',
  compare: 'M4.5 8h15M15.5 4l4 4-4 4 M19.5 16h-15M8.5 12l-4 4 4 4',
  bolt: 'M13.5 2.5 5.5 13.5h6l-1.5 8 8.5-11.5h-6z',
  check: 'M4.5 12.5l5 5 10-11',
  save: 'M4.5 4.5h12l3 3v12h-15z M8 4.5V9h7V4.5 M7.5 19.5V14h9v5.5',
  reset: 'M4.5 5v5h5 M5 10a8 8 0 1 1 .6 6.5',
  redo: 'M19.5 5v5h-5 M19 10a8 8 0 1 0-.6 6.5',
  close: 'M6 6l12 12M18 6 6 18',
  edit: 'M5 15.5 15.5 5l3.5 3.5L8.5 19H5z M13 7.5l3.5 3.5',
  flag: 'M5.5 21V3.5 M5.5 4.5h12l-2.5 4 2.5 4h-12',
  coin: 'M4 7c0-1.9 3.6-3.5 8-3.5s8 1.6 8 3.5-3.6 3.5-8 3.5S4 8.9 4 7z M4 7v10c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5V7 M4 12c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5',
  network: 'M3.5 3.5h6v6h-6zM14.5 14.5h6v6h-6zM9.5 6.5h8v8M6.5 9.5v8h8',
  trash: 'M4.5 6.5h15M9.5 6.5v-3h5v3M6.5 6.5l1 14h9l1-14M10 10.5v6M14 10.5v6',
  copy: 'M8.5 8.5h11v11h-11z M15.5 8.5v-4h-11v11h4',
  download: 'M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 19.5h15',
  upload: 'M12 20.5v-11M7.5 14l4.5-4.5 4.5 4.5M4.5 4.5h15',
  tray: 'M3.5 14.5v5h17v-5M12 15.5v-12M7.5 8 12 3.5 16.5 8',
  help: 'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z M9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .8-1 1.5v.7 M12 16.8v.2',
  warn: 'M12 3.5 21 19.5H3z M12 9.5V14 M12 16.8v.2',
  stop: 'M6.5 6.5h11v11h-11z',
  fit: 'M4.5 9.5v-5h5M14.5 4.5h5v5M19.5 14.5v5h-5M9.5 19.5h-5v-5',
  sort: 'M4 6.5h16M7 12h10M10 17.5h4',
  dice: 'M4.5 4.5h15v15h-15z M9 9h.01M15 15h.01M15 9h.01M9 15h.01M12 12h.01',
  list: 'M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01',
  fire: 'M12 3c1.5 5 7 6.5 6 12.5a6 6 0 0 1-12 0c0-3 1.5-4.5 3.5-6.5l1 4.5c1.5-2 2.5-5 1.5-10.5z',
  press: 'M4.5 3.5h15v4h-15z M12 7.5V12M7.5 12h9M4.5 20.5h15v-4h-15z',
} as const;

export type IconName = keyof typeof P;

export function Icon({ name, size = 17 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === 'logo' ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={P[name]} />
    </svg>
  );
}

/** Icon for a strategy type. */
export const STRATEGY_ICON: Record<string, IconName> = { cheapest: 'coin', efficiency: 'bolt', ordered: 'list', random: 'dice' };
