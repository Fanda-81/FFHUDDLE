export type StadiumId = 'beijing' | 'shanghai' | 'shenzhen' | 'hangzhou' | 'sydney' | 'oregon' | 'melbourne' | 'xmas';
export type UiLang = 'zh' | 'en';

export interface StadiumMeta {
  id: StadiumId;
  featured?: boolean;
  name: Record<UiLang, string>;
  court: Record<UiLang, string>;
  tag: Record<UiLang, string>;
  /** Normalized map coordinates (0..1000 x 0..560 SVG viewBox) for the 5 world-map cities */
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
    name: { zh: '北京', en: 'BEIJING' },
    court: { zh: '红墙天台球场', en: 'RED WALL ROOFTOP' },
    tag: { zh: '京韵街球', en: 'HERITAGE ROOFTOP' },
    mapX: 432,
    mapY: 146,
    skyHex: '#8dc9f5',
    horizonHex: '#f5d9b8',
    turfHex: '#35a97a',
    northEndHex: '#c4312b',
    southEndHex: '#2552b8',
    accentHex: '#e64233',
    buildingHex: '#c95c48',
  },
  {
    id: 'shanghai',
    name: { zh: '上海', en: 'SHANGHAI' },
    court: { zh: '霓虹外滩球场', en: 'BUND NEON COURT' },
    tag: { zh: '赛博江景', en: 'CYBER SKYLINE' },
    mapX: 478,
    mapY: 204,
    skyHex: '#221c47',
    horizonHex: '#673ab7',
    turfHex: '#1f9d8c',
    northEndHex: '#00bcd4',
    southEndHex: '#ec4899',
    accentHex: '#38bdf8',
    buildingHex: '#3730a3',
  },
  {
    id: 'hangzhou',
    name: { zh: '杭州', en: 'HANGZHOU' },
    court: { zh: '钱塘冬日球场', en: 'QIANTANG WINTER' },
    tag: { zh: '江南水岸 · PBR', en: 'WINTER RIVERFRONT' },
    mapX: 462,
    mapY: 224,
    skyHex: '#d5e0ea',
    horizonHex: '#e2ebf2',
    turfHex: '#6b7e43',
    northEndHex: '#4d6134',
    southEndHex: '#d6242c',
    accentHex: '#d6242c',
    buildingHex: '#8ea2b8',
  },
  {
    id: 'sydney',
    name: { zh: '悉尼', en: 'SYDNEY' },
    court: { zh: '盛夏海湾球场', en: 'SYDNEY SUMMER BAY' },
    tag: { zh: '盛夏海湾 · PBR', en: 'SUMMER HARBOUR' },
    mapX: 678,
    mapY: 446,
    skyHex: '#4ea8ef',
    horizonHex: '#bfe1fa',
    turfHex: '#559b2d',
    northEndHex: '#b85d44',
    southEndHex: '#1674c4',
    accentHex: '#df2630',
    buildingHex: '#5c7c99',
  },
  {
    id: 'oregon',
    name: { zh: '俄勒冈', en: 'OREGON' },
    court: { zh: '森林雪季球场', en: 'OREGON SNOW FOREST' },
    tag: { zh: '森林雪季 · PBR', en: 'SNOWY PINES' },
    mapX: 836,
    mapY: 162,
    skyHex: '#bfd0e2',
    horizonHex: '#dde7f0',
    turfHex: '#435e34',
    northEndHex: '#354d2b',
    southEndHex: '#e4edf6',
    accentHex: '#38bdf8',
    buildingHex: '#8f8272',
  },
  {
    id: 'shenzhen',
    name: { zh: '深圳', en: 'SHENZHEN' },
    court: { zh: '湾区科技球场', en: 'TECH BAY ARENA' },
    tag: { zh: '未来滨海', en: 'FUTURE BAY' },
    mapX: 430,
    mapY: 274,
    skyHex: '#63b8ff',
    horizonHex: '#c7ecff',
    turfHex: '#26b08a',
    northEndHex: '#2563eb',
    southEndHex: '#06b6d4',
    accentHex: '#0ea5e9',
    buildingHex: '#64748b',
  },
  {
    id: 'melbourne',
    name: { zh: '墨尔本', en: 'MELBOURNE' },
    court: { zh: '海岸涂鸦球场', en: 'COASTAL GRAFFITI' },
    tag: { zh: '南半球阳光', en: 'SUNLIT STREET' },
    mapX: 642,
    mapY: 462,
    skyHex: '#7cc9fa',
    horizonHex: '#ffe3b3',
    turfHex: '#3ab374',
    northEndHex: '#f97316',
    southEndHex: '#6366f1',
    accentHex: '#f97316',
    buildingHex: '#d97757',
  },
  {
    id: 'xmas',
    featured: true,
    name: { zh: '圣诞特别场', en: 'XMAS SPECIAL' },
    court: { zh: 'FF-HUDDLE 圣诞雪景广场', en: 'XMAS SNOW PLAZA' },
    tag: { zh: '季节限定', en: 'SEASONAL' },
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
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STADIUM_STORAGE_KEY) : null;
    if (raw && WORLD_STADIUMS.some((s) => s.id === raw)) return raw as StadiumId;
  } catch {
    // ignore
  }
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
