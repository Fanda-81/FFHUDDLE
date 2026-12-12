export type StadiumId = 'beijing' | 'shanghai' | 'shenzhen' | 'montreal' | 'hangzhou' | 'sydney' | 'melbourne' | 'xmas';
export type UiLang = 'zh' | 'en';

export interface StadiumMeta {
  id: StadiumId;
  featured?: boolean;
  locked?: boolean;
  name: Record<UiLang, string>;
  court: Record<UiLang, string>;
  tag: Record<UiLang, string>;
  /** Normalized map coordinates (0..1000 x 0..560 SVG viewBox) for the world-map cities */
  mapX?: number;
  mapY?: number;
  skyHex: string;
  horizonHex: string;
  turfHex: string;
  northEndHex: string;
  southEndHex: string;
  accentHex: string;
  buildingHex: string;
}

export const WORLD_STADIUMS: readonly StadiumMeta[] = [
  {
    id: 'beijing',
    locked: true,
    name: { zh: '北京', en: 'BEIJING' },
    court: { zh: '红墙天台球场', en: 'RED WALL ROOFTOP' },
    tag: { zh: '未开放', en: 'COMING SOON' },
    mapX: 432,
    mapY: 146,
    skyHex: '#8dc9f5',
    horizonHex: '#f5d9b8',
    turfHex: '#35a97a',
    northEndHex: '#c4312b',
    southEndHex: '#2552b8',
    accentHex: '#94a3b8',
    buildingHex: '#c95c48',
  },
  {
    id: 'shanghai',
    locked: true,
    name: { zh: '上海', en: 'SHANGHAI' },
    court: { zh: '霓虹外滩球场', en: 'BUND NEON COURT' },
    tag: { zh: '未开放', en: 'COMING SOON' },
    mapX: 478,
    mapY: 204,
    skyHex: '#221c47',
    horizonHex: '#673ab7',
    turfHex: '#1f9d8c',
    northEndHex: '#00bcd4',
    southEndHex: '#ec4899',
    accentHex: '#94a3b8',
    buildingHex: '#3730a3',
  },
  {
    id: 'hangzhou',
    locked: true,
    name: { zh: '杭州', en: 'HANGZHOU' },
    court: { zh: '钱塘冬日球场', en: 'QIANTANG WINTER' },
    tag: { zh: '未开放', en: 'COMING SOON' },
    mapX: 462,
    mapY: 224,
    skyHex: '#d5e0ea',
    horizonHex: '#e2ebf2',
    turfHex: '#6b7e43',
    northEndHex: '#4d6134',
    southEndHex: '#d6242c',
    accentHex: '#94a3b8',
    buildingHex: '#8ea2b8',
  },
  {
    id: 'sydney',
    locked: true,
    name: { zh: '悉尼', en: 'SYDNEY' },
    court: { zh: '盛夏海湾球场', en: 'SYDNEY SUMMER BAY' },
    tag: { zh: '未开放', en: 'COMING SOON' },
    mapX: 678,
    mapY: 446,
    skyHex: '#4ea8ef',
    horizonHex: '#bfe1fa',
    turfHex: '#559b2d',
    northEndHex: '#b85d44',
    southEndHex: '#1674c4',
    accentHex: '#94a3b8',
    buildingHex: '#5c7c99',
  },
  {
    id: 'shenzhen',
    locked: false,
    name: { zh: '深圳', en: 'SHENZHEN' },
    court: { zh: '深圳湾海滨场', en: 'SHENZHEN BAY' },
    tag: { zh: '当前开放', en: 'OPEN NOW' },
    mapX: 430,
    mapY: 274,
    skyHex: '#7dc6f8',
    horizonHex: '#b7dcf7',
    turfHex: '#93be54',
    northEndHex: '#4a93d8',
    southEndHex: '#4a93d8',
    accentHex: '#94a3b8',
    buildingHex: '#64748b',
  },
  {
    id: 'montreal',
    locked: false,
    name: { zh: '蒙特利尔', en: 'MONTREAL' },
    court: { zh: '雪山公园球场', en: 'SNOWY PARK' },
    tag: { zh: '当前开放', en: 'OPEN NOW' },
    mapX: 256,
    mapY: 168,
    skyHex: '#c9d9e8',
    horizonHex: '#e4eef7',
    turfHex: '#6b7e57',
    northEndHex: '#1e3a62',
    southEndHex: '#1e3a62',
    accentHex: '#ff6b2b',
    buildingHex: '#94a8bd',
  },
  {
    id: 'melbourne',
    locked: true,
    name: { zh: '墨尔本', en: 'MELBOURNE' },
    court: { zh: '海岸涂鸦球场', en: 'COASTAL GRAFFITI' },
    tag: { zh: '未开放', en: 'COMING SOON' },
    mapX: 642,
    mapY: 462,
    skyHex: '#7cc9fa',
    horizonHex: '#ffe3b3',
    turfHex: '#3ab374',
    northEndHex: '#f97316',
    southEndHex: '#6366f1',
    accentHex: '#94a3b8',
    buildingHex: '#d97757',
  },
  {
    id: 'xmas',
    featured: true,
    locked: false,
    name: { zh: '圣诞特别场', en: 'XMAS SPECIAL' },
    court: { zh: 'FF-HUDDLE 圣诞雪景广场', en: 'XMAS SNOW PLAZA' },
    tag: { zh: '当前开放', en: 'OPEN NOW' },
    skyHex: '#9bd6fa',
    horizonHex: '#e8f4ff',
    turfHex: '#30a67c',
    northEndHex: '#2e5ce6',
    southEndHex: '#f45e26',
    accentHex: '#e63946',
    buildingHex: '#dcd0f8',
  },
];

export const CITY_STADIUMS = WORLD_STADIUMS.filter((s) => !s.featured);

export function getStadiumMeta(id: string | null | undefined): StadiumMeta {
  return WORLD_STADIUMS.find((s) => s.id === id) ?? WORLD_STADIUMS[WORLD_STADIUMS.length - 1];
}

const STADIUM_STORAGE_KEY = 'ff_huddle_selected_stadium_v1';
const LANG_STORAGE_KEY = 'ff_huddle_ui_lang_v1';

export function loadSelectedStadium(): StadiumId {
  // Keep the flagship court as the default for first visits and quickplay.
  return 'xmas';
}

export function saveSelectedStadium(id: StadiumId): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STADIUM_STORAGE_KEY, id);
  } catch {
    // ignore
  }
}

export function loadUiLang(): UiLang {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_STORAGE_KEY) : null;
    if (raw === 'en' || raw === 'zh') return raw;
  } catch {
    // ignore
  }
  return 'zh';
}

export function saveUiLang(lang: UiLang): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // ignore
  }
}
