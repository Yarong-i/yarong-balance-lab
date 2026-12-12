/** Minimal line icons (paths from the approved design). */
const P = {
  logo: 'M2 18L8 5h5L7 18z M11 18l6-13h5l-6 13z',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10',
  clock: 'M12 3a9 9 0 1 0 .01 0M12 7v5l4 2',
  target: 'M12 3a9 9 0 1 0 .01 0M12 8a4 4 0 1 0 .01 0M12 12l9-9',
  chart: 'M3 3v18h18M6 15l5-6 4 3 6-8',
  tune: 'M3 6h5m4 0h9M3 17h11m4 0h3M8 3v6h4V3zM14 14v6h4v-6z',
  play: 'M6 4l13 8-13 8z',
  table: 'M3 4h18v16H3zM3 10h18M10 10v10',
  layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5',
  folder: 'M3 6V4h7l2 3h9v13H3zM3 10h18',
  users: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M2 20v-2a7 5 0 0 1 14 0v2M16 4a4 4 0 0 1 0 8M18 15q4 1 4 5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  compare: 'M4 7h16l-4-4M20 17H4l4 4',
  bolt: 'M14 2 4 14h7l-1 8 10-13h-7z',
  check: 'M4 12l6 6L20 6',
  save: 'M4 3h13l4 4v14H3V3zM7 3v7h9V3M7 21v-7h10v7',
  reset: 'M4 4v6h6M4 10a9 9 0 1 1 1 8',
  redo: 'M20 4v6h-6M20 10a9 9 0 1 0-1 8',
  close: 'M5 5l14 14M19 5 5 19',
  edit: 'M4 16 16 4l4 4L8 20H4zM13 7l4 4',
  flag: 'M5 22V3m0 1c5-5 10 5 15 0v10c-5 5-10-5-15 0',
  coin: 'M3 7c0-6 18-6 18 0s-18 6-18 0v10c0 6 18 6 18 0V7M3 12c0 6 18 6 18 0',
  network: 'M3 3h7v7H3zM14 14h7v7h-7zM10 6h7v8M6 10v8h8',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  download: 'M12 3v12m-5-5 5 5 5-5M4 21h16',
  upload: 'M12 21V9m-5 5 5-5 5 5M4 3h16',
  help: 'M12 3a9 9 0 1 0 .01 0M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01',
  warn: 'M12 3 2 20h20zM12 10v4M12 17v.01',
  stop: 'M6 6h12v12H6z',
  fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  sort: 'M3 6h18M6 12h12M9 18h6',
  dice: 'M4 4h16v16H4zM9 9h.01M15 15h.01M15 9h.01M9 15h.01',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  fire: 'M12 2c2 7 9 8 7 15a7 7 0 0 1-14-2c0-3 2-5 4-7l1 5z',
  press: 'M4 3h16v4H4zM12 7v5M7 12h10M4 20h16v-4H4z',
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

export function Ic({ name, tone = '', size = 'md' }: { name: IconName; tone?: '' | 'gray' | 'green'; size?: 'md' | 'sm' }) {
  return (
    <span className={`ic ${tone} ${size === 'sm' ? 'sm' : ''}`}>
      <Icon name={name} size={size === 'sm' ? 15 : 18} />
    </span>
  );
}

/** Icon for a strategy type. */
export const STRATEGY_ICON: Record<string, IconName> = { cheapest: 'coin', efficiency: 'bolt', ordered: 'list', random: 'dice' };
