/** The web's line icons, drawn on a 24 px grid. Never the only label. */

const PATHS = {
  inbox: "M4 13l2.5-8h11L20 13v6H4zM4 13h5l1 2.5h4L15 13h5",
  ask: "M4 5h16v11H11l-4 4v-4H4zM8.5 10.5h7",
  review: "M4 6h16M4 12h10M4 18h7M15.5 16.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0",
  split: "M12 20v-7M12 13L6 6M12 13l6-7M6 10V6h4M14 6h4v4",
  log: "M6 4h12v16H6zM9 8.5h6M9 12h6M9 15.5h3",
  key: "M4.5 14.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M10.5 12L19 4.5M15.5 7.5l2.5 2.5",
  account: "M8.5 8.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M5 19.5c1-3.5 3.7-5 7-5s6 1.5 7 5",
  back: "M14.5 5.5L8 12l6.5 6.5",
  go: "M9.5 6l6 6-6 6",
  arrow: "M5 12h13M13 6.5l5.5 5.5-5.5 5.5",
  find: "M5 11a6 6 0 1 0 12 0a6 6 0 1 0-12 0M15.5 15.5L20 20",
  copy: "M8 8h11v11H8zM5 15V5h10",
  done: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  out: "M10 5H5v14h5M13.5 8l4.5 4-4.5 4M18 12H9.5",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg class="icon" aria-hidden="true" width={size} height={size}
      viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
