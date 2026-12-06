import type { LangCode, TopicInfo } from './types';

/** Colours and lookups lifted from the design's logic class. */
export const C = {
  bg: '#F7F8FC',
  ink: '#0B1F5C',
  blue: '#00209F',
  red: '#D21034',
  redDark: '#B00D2B',
  night: '#081230',
  deep: '#050B22',
  pink: '#FF8A9B',
  slate: '#4A5578',
  muted: '#6B6B6B', // design used #8A8A8A; darkened to pass WCAG AA on light backgrounds
  line: '#E4E8F2',
  chipLine: '#CDD4E6',
  mist: '#C3CCE6',
  haze: '#8E9AC0',
  white: '#FFFFFF',
} as const;

/** The topics at launch: shown while the list managed in the admin loads, or if it can't be loaded. */
export const LAUNCH_TOPICS: readonly TopicInfo[] = [
  { name: 'Haiti', description: 'Politics, security and daily life', color: '#00209F' },
  { name: 'Immigration', description: 'TPS, asylum, parole and deportation', color: '#D21034' },
  { name: 'Politics', description: 'Elections, policy and the diaspora vote', color: '#8A0B24' },
  { name: 'Community', description: 'South Florida neighborhoods and families', color: '#0B1F5C' },
  { name: 'Culture', description: 'Art, music and Haitian identity', color: '#081230' },
  { name: 'Sports', description: 'Athletes, teams and the games we follow', color: '#B00D2B' },
  { name: 'Entertainment', description: 'Film, TV, music and the people behind them', color: '#4A5578' },
];

export const LANG_NAMES: Record<LangCode, string> = { EN: 'English', FR: 'Français', KR: 'Kreyòl', ES: 'Español' };

/** Selected / unselected chip colours on light backgrounds (design `chip()`). */
export function chip(on: boolean) {
  return on
    ? { background: C.ink, color: C.bg, border: `1px solid ${C.ink}` }
    : { background: 'transparent', color: C.ink, border: `1px solid ${C.chipLine}` };
}

/** Selected / unselected tiles on white cards (design `sel()`). */
export function tile(on: boolean) {
  return on
    ? { background: C.ink, color: C.bg, border: `1px solid ${C.ink}` }
    : { background: C.white, color: C.ink, border: `1px solid ${C.chipLine}` };
}

/** Chips on the dark guest-request card (design `dk()`). */
export function darkChip(on: boolean) {
  return on
    ? { background: C.white, color: C.deep, border: `1px solid ${C.white}` }
    : { background: 'transparent', color: C.white, border: '1px solid rgba(247,248,252,0.25)' };
}
