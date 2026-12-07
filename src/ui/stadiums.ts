export type StadiumId = 'beijing' | 'shanghai' | 'shenzhen' | 'hangzhou' | 'melbourne' | 'xmas';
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
    court: { zh: '西湖晴岚球场', en: 'WEST LAKE PAVILION' },
    tag: { zh: '江南水岸', en: 'MISTY LAKESIDE' },
    mapX: 462,
    mapY: 224,
    skyHex: '#9ed8e8',
    horizonHex: '#e6f2e8',
    turfHex: '#38b27c',
    northEndHex: '#0f766e',
    southEndHex: '#d97706',
    accentHex: '#14b8a6',
    buildingHex: '#4f7a73',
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
  return WORLD_STADIUMS.find((s) => s.id === id) ?? WORLD_STADIUMS[5];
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
