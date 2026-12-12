import {
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import {createGLTFLoader} from './gltf_loader';

export type PlayerGender = 'male' | 'female';
export type TopStyle = 'short_sleeve' | 'vest';
export type BottomStyle = 'pants' | 'shorts_long' | 'shorts_ankle';

export interface PlayerLook {
  gender: PlayerGender;
  hairStyle: number;
  hairColor: number;
  face: number;
  headgear: number;
  topStyle: TopStyle;
  bottomStyle: BottomStyle;
  shoeStyle: number;
  gloveStyle: number;
  outfit: number;
  number: number;
}

export interface HairStyleOption {
  id: string;
  label: string;
  mesh?: string;
  santaHat?: 'classic' | 'emerald';
}

/** Male built-in hairstyles from male model + realistic Santa hats (zero hair underneath hat = zero clipping). */
export const MALE_HAIR_STYLES: readonly HairStyleOption[] = [
  { id: 'male_h1', label: '潮流短发', mesh: 'WD_MaleHair1' },
  { id: 'male_h2', label: '街头蓬松卷', mesh: 'WD_MaleHair2' },
  { id: 'male_h3', label: '利落侧分', mesh: 'WD_MaleHair3' },
  { id: 'male_h4', label: '层次微卷', mesh: 'WD_MaleHair4' },
  { id: 'male_h5', label: '时尚背头', mesh: 'WD_MaleHair5' },
  { id: 'male_h6', label: '动感刺猬', mesh: 'WD_MaleHair6' },
  { id: 'native_short', label: '原生寸头' },
  { id: 'santa_classic', label: '圣诞帽 · 经典红', santaHat: 'classic' },
  { id: 'santa_emerald', label: '圣诞帽 · 圣诞绿', santaHat: 'emerald' },
];

/** Female built-in hairstyles from female wardrobe.blend + realistic Santa hats (NO bald option; bald under hat prevents clipping). */
export const FEMALE_HAIR_STYLES: readonly HairStyleOption[] = [
  { id: 'bob', label: '短卷发', mesh: 'WD_HairBob' },
  { id: 'fluffy', label: '半扎丸子头', mesh: 'WD_HairFluffy' },
  { id: 'wave', label: '中短卷发', mesh: 'WD_HairWave' },
  { id: 'ponytail', label: '高马尾', mesh: 'WD_HairPonytail' },
  { id: 'long', label: '飘逸长发', mesh: 'WD_HairLong' },
  { id: 'santa_classic', label: '圣诞帽 · 经典红', santaHat: 'classic' },
  { id: 'santa_emerald', label: '圣诞帽 · 圣诞绿', santaHat: 'emerald' },
];

export function hairStylesForGender(gender: PlayerGender): readonly HairStyleOption[] {
  return gender === 'female' ? FEMALE_HAIR_STYLES : MALE_HAIR_STYLES;
}

/** Expanded 14 natural + street neon hair colors. */
export const HAIR_COLORS = [
  { name: '墨黑', hex: '#1d1824' },
  { name: '深棕', hex: '#3e271c' },
  { name: '栗棕', hex: '#6e3f24' },
  { name: '奶茶棕', hex: '#a67b5b' },
  { name: '亚麻金', hex: '#d8b46a' },
  { name: '铂金', hex: '#f4e095' },
  { name: '霜雪银', hex: '#dce5f2' },
  { name: '酒红', hex: '#7f1d3a' },
  { name: '烈焰红', hex: '#e63946' },
  { name: '樱花粉', hex: '#f472b6' },
  { name: '电光蓝', hex: '#2e7cf6' },
  { name: '薄荷青', hex: '#2dd4bf' },
  { name: '霓虹紫', hex: '#a855f7' },
  { name: '日落橙', hex: '#f97316' },
] as const;

export const TOP_STYLES: readonly { id: TopStyle; label: string }[] = [
  { id: 'short_sleeve', label: '短袖' },
  { id: 'vest', label: '背心' },
];

export const BOTTOM_STYLES: readonly { id: BottomStyle; label: string }[] = [
  { id: 'pants', label: '长裤' },
  { id: 'shorts_long', label: '短裤 + 长袜' },
  { id: 'shorts_ankle', label: '短裤 + 超短袜' },
];

export interface RosterFacePreset {
  id: string;
  name: string;
  gender: PlayerGender | 'any';
  textureUrl: string | null;
  toneTint: string;
}

/** Real GPT-baked male & female player face textures (WD_Head_D matching player-runtime & player-female-runtime PhotoUV). */
export const MALE_ROSTER_FACES: readonly RosterFacePreset[] = [
  { id: 'orig_male', name: '经典男球员', gender: 'male', textureUrl: null, toneTint: '#ffffff' },
  { id: 'roster_guo_tiejun', name: '郭铁军', gender: 'male', textureUrl: '/assets/faces/roster_guo_tiejun.jpg', toneTint: '#ffffff' },
  { id: 'roster_jiasi', name: '加斯', gender: 'male', textureUrl: '/assets/faces/roster_jiasi.jpg', toneTint: '#ffffff' },
  { id: 'roster_paluote', name: '帕罗特', gender: 'male', textureUrl: '/assets/faces/roster_paluote.jpg', toneTint: '#ffffff' },
  { id: 'roster_zhang_mingyang', name: '张铭扬', gender: 'male', textureUrl: '/assets/faces/roster_zhang_mingyang.jpg', toneTint: '#ffffff' },
  { id: 'roster_xu_lin', name: '徐林', gender: 'male', textureUrl: '/assets/faces/roster_xu_lin.jpg', toneTint: '#ffffff' },
  { id: 'roster_luo_zhen', name: '罗臻', gender: 'male', textureUrl: '/assets/faces/roster_luo_zhen.jpg', toneTint: '#ffffff' },
  { id: 'roster_mike', name: '麦克', gender: 'male', textureUrl: '/assets/faces/roster_mike.jpg', toneTint: '#ffffff' },
  { id: 'roster_noah', name: '诺亚', gender: 'male', textureUrl: '/assets/faces/roster_noah.jpg', toneTint: '#ffffff' },
];

export const FEMALE_ROSTER_FACES: readonly RosterFacePreset[] = [
  { id: 'orig_female', name: '经典女球员', gender: 'female', textureUrl: null, toneTint: '#ffffff' },
  { id: 'roster_li_yan', name: '李燕', gender: 'female', textureUrl: '/assets/faces/roster_li_yan.jpg', toneTint: '#ffffff' },
  { id: 'roster_wu_mulan', name: '吴沐岚', gender: 'female', textureUrl: '/assets/faces/roster_wu_mulan.jpg', toneTint: '#ffffff' },
  { id: 'roster_lin_xueer', name: '林雪儿', gender: 'female', textureUrl: '/assets/faces/roster_lin_xueer.jpg', toneTint: '#ffffff' },
  { id: 'roster_wang_xinyi', name: '王心依', gender: 'female', textureUrl: '/assets/faces/roster_wang_xinyi.jpg', toneTint: '#ffffff' },
  { id: 'roster_mary', name: '玛丽', gender: 'female', textureUrl: '/assets/faces/roster_mary.jpg', toneTint: '#ffffff' },
];

export function rosterFacesForGender(gender: PlayerGender): readonly RosterFacePreset[] {
  return gender === 'female' ? FEMALE_ROSTER_FACES : MALE_ROSTER_FACES;
}

/** Legacy alias preserved for compatibility. */
export const FACE_PRESETS = MALE_ROSTER_FACES;

/** Flag-football open-top protective headband (防撞头套) multi-color options. */
export const HEADGEAR_STYLES = [
  { id: 'none', name: '无头套', shellColor: null as string | null, trimColor: '#eef1f5', strapColor: '#1a1e26', swatch: 'transparent' },
  { id: 'halo_classic', name: '经典黑白', shellColor: '#14171d', trimColor: '#eef1f5', strapColor: '#1d222b', swatch: '#eef1f5' },
  { id: 'halo_crimson', name: '烈焰红黑', shellColor: '#16181f', trimColor: '#ef4444', strapColor: '#991b1b', swatch: '#ef4444' },
  { id: 'halo_stealth', name: '极光冰蓝', shellColor: '#10192b', trimColor: '#38bdf8', strapColor: '#0284c7', swatch: '#38bdf8' },
  { id: 'halo_neon', name: '荧光绿黑', shellColor: '#141c14', trimColor: '#a3e635', strapColor: '#3f6212', swatch: '#a3e635' },
  { id: 'halo_gold', name: '冠军黑金', shellColor: '#171412', trimColor: '#facc15', strapColor: '#854d0e', swatch: '#facc15' },
  { id: 'halo_violet', name: '电光紫黑', shellColor: '#1a122b', trimColor: '#c084fc', strapColor: '#6b21a8', swatch: '#c084fc' },
  { id: 'halo_pink', name: '樱花粉白', shellColor: '#fdf2f8', trimColor: '#f472b6', strapColor: '#db2777', swatch: '#f472b6' },
  { id: 'halo_navy', name: '藏青雪白', shellColor: '#172554', trimColor: '#f8fafc', strapColor: '#0f172a', swatch: '#1e3a8a' },
] as const;

/** 6 styled cleat options + classic baked model shoes (with reserved custom texture slots). */
export const SHOE_STYLES = [

  { id: 'original', name: '经典球鞋', tint: null as string | null, accent: '#e2e8f0', textureUrl: null as string | null },
  { id: 'cleat_01', name: '烈焰红白', tint: '#e11d48', accent: '#e11d48', textureUrl: '/assets/shoes/shoe_01.png' },
  { id: 'cleat_02', name: '极光冰蓝', tint: '#2563eb', accent: '#38bdf8', textureUrl: '/assets/shoes/shoe_02.png' },
  { id: 'cleat_03', name: '暗黑金钉', tint: '#27272a', accent: '#facc15', textureUrl: '/assets/shoes/shoe_03.png' },
  { id: 'cleat_04', name: '荧光霓虹', tint: '#84cc16', accent: '#a3e635', textureUrl: '/assets/shoes/shoe_04.png' },
  { id: 'cleat_05', name: '樱花粉白', tint: '#f472b6', accent: '#f472b6', textureUrl: '/assets/shoes/shoe_05.png' },
  { id: 'cleat_06', name: '冠军白金', tint: '#f8fafc', accent: '#eab308', textureUrl: '/assets/shoes/shoe_06.png' },
  {id:'ref_pink_blue',name:'粉银蓝钉',tint:null,accent:'#ec168b',textureUrl:'/assets/equipment/shoes.png'},
  {id:'ref_grey_lime',name:'灰纹荧光后跟',tint:null,accent:'#c5ed28',textureUrl:'/assets/equipment/shoes.png'},
  {id:'ref_white_red',name:'白红速度',tint:null,accent:'#cf1535',textureUrl:'/assets/equipment/shoes.png'},
  {id:'ref_bolt',name:'红黄闪电',tint:null,accent:'#ffdc20',textureUrl:'/assets/equipment/shoes.png'},

] as const;

/** 6 styled receiver glove options + classic + bare hands (with reserved custom texture slots). */
export const GLOVE_STYLES = [
  { id: 'original', name: '经典手套', visible: true, tint: null as string | null, accent: '#cbd5e1', textureUrl: null as string | null },
  { id: 'glove_01', name: '圣诞烈焰', visible: true, tint: '#dc2626', accent: '#dc2626', textureUrl: '/assets/gloves/glove_01.png' },
  { id: 'glove_02', name: '极光冰蓝', visible: true, tint: '#0ea5e9', accent: '#0ea5e9', textureUrl: '/assets/gloves/glove_02.png' },
  { id: 'glove_03', name: '暗黑碳纤', visible: true, tint: '#27272a', accent: '#27272a', textureUrl: '/assets/gloves/glove_03.png' },
  { id: 'glove_04', name: '纯白战术', visible: true, tint: '#f8fafc', accent: '#f8fafc', textureUrl: '/assets/gloves/glove_04.png' },
  { id: 'glove_05', name: '霓虹青绿', visible: true, tint: '#10b981', accent: '#10b981', textureUrl: '/assets/gloves/glove_05.png' },
  { id: 'glove_06', name: '紫金星耀', visible: true, tint: '#7c3aed', accent: '#facc15', textureUrl: '/assets/gloves/glove_06.png' },
  { id: 'bare', name: '不戴手套', visible: false, tint: null as string | null, accent: '#d6a488', textureUrl: null as string | null },
  {id:'ref_glove_black',name:'黑白掌纹',visible:true,tint:null,accent:'#ffffff',textureUrl:'/assets/equipment/gloves.png'},
  {id:'ref_glove_red',name:'红白掌纹',visible:true,tint:null,accent:'#df1632',textureUrl:'/assets/equipment/gloves.png'},
  {id:'ref_glove_shark',name:'白色鲨齿',visible:true,tint:null,accent:'#ffffff',textureUrl:'/assets/equipment/gloves.png'},
  {id:'ref_glove_blue',name:'宝蓝掌纹',visible:true,tint:null,accent:'#244bcc',textureUrl:'/assets/equipment/gloves.png'},
  {id:'ref_glove_rainbow',name:'彩虹黑背',visible:true,tint:null,accent:'#1de7ed',textureUrl:'/assets/equipment/gloves.png'},
] as const;

export interface OutfitPreset {
  id: string;
  name: string;
  /** 'original_flames' and 'original_lug' preserve the two model original uniform artworks; 'team_kit_a/b' reserve two new team uniform texture kits! */
  kind: 'original_flames' | 'original_lug' | 'team_kit_a' | 'team_kit_b' | 'nova' | 'ref_green' | 'ref_wolves' | 'community' | 'custom';

  textureId?:'shanghai_need'|'xuzhou_lightning'|'mania_yellow'|'lions_blue';
  jerseyBg: string;
  jerseyStripe: string;
  numFill: string;
  numStroke: string;
  pants: string;
  sleeves: string;
  socks: string;
  accent: string;
}

export const OUTFIT_PRESETS: readonly OutfitPreset[] = [
  {
    id: 'orig_flames',
    name: 'FLAMES 火焰',
    kind: 'original_flames',
    jerseyBg: '#ffffff',
    jerseyStripe: '#d91616',
    numFill: '#1a1124',
    numStroke: '#ffffff',
    pants: '#c40606',
    sleeves: '#f2f2f2',
    socks: '#ffffff',
    accent: '#e11d2a',
  },
  {
    id: 'orig_lug',
    name: 'LUG 黑粉青',
    kind: 'original_lug',
    jerseyBg: '#0b0b10',
    jerseyStripe: '#ec4899',
    numFill: '#14d1e6',
    numStroke: '#120b1f',
    pants: '#111118',
    sleeves: '#14141d',
    socks: '#181822',
    accent: '#ec4899',
  },
  {
    id: 'chengdu_nova',
    name: '成都 NOVA',
    kind: 'nova',
    jerseyBg: '#fafafa',
    jerseyStripe: '#202c57',
    numFill: '#202c57',
    numStroke: '#ef4e12',
    pants: '#202c57',
    sleeves: '#fafafa',
    socks: '#ffffff',
    accent: '#ef4e12',
  },
  {id:'green_zebra',name:'绿黑斑纹',kind:'ref_green',jerseyBg:'#080b08',jerseyStripe:'#a2ff00',numFill:'#080b08',numStroke:'#a2ff00',pants:'#080b08',sleeves:'#9be900',socks:'#101510',accent:'#a2ff00'},
  {id:'vienna_wolves',name:'VIENNA WOLVES',kind:'ref_wolves',jerseyBg:'#131013',jerseyStripe:'#e72b24',numFill:'#ffffff',numStroke:'#111111',pants:'#151013',sleeves:'#161216',socks:'#131013',accent:'#e82626'},
  {id:'shanghai_need',name:'上海NEED！',kind:'community',textureId:'shanghai_need',jerseyBg:'#017000',jerseyStripe:'#ed80b8',numFill:'#ffffff',numStroke:'#e781b0',pants:'#14161e',sleeves:'#017000',socks:'#ffffff',accent:'#017000'},
  {id:'xuzhou_lightning',name:'徐州闪电',kind:'community',textureId:'xuzhou_lightning',jerseyBg:'#03adcb',jerseyStripe:'#f4e5bc',numFill:'#fffdf3',numStroke:'#e0c879',pants:'#ffffff',sleeves:'#03adcb',socks:'#ffffff',accent:'#03adcb'},
  {id:'mania_yellow',name:'广东MANIA',kind:'community',textureId:'mania_yellow',jerseyBg:'#ffaa08',jerseyStripe:'#11131c',numFill:'#10111a',numStroke:'#ffffff',pants:'#13141c',sleeves:'#11131c',socks:'#13141c',accent:'#ffac0a'},
  {id:'lions_blue',name:'雄狮',kind:'community',textureId:'lions_blue',jerseyBg:'#0076e2',jerseyStripe:'#cbd5e1',numFill:'#ffffff',numStroke:'#94a3b8',pants:'#b8c2cc',sleeves:'#0076e2',socks:'#0076e2',accent:'#0076e2'},

];

/** 10 independent home player looks: 0..4 = Offense (QB, C, X, Y, Z), 5..9 = Defense (LB, CB1, CB2, SS, FS). */
export const DEFAULT_ROSTER_LOOKS: readonly PlayerLook[] = [
  {
    gender: 'male',
    hairStyle: 0,
    hairColor: 0,
    face: 1, // 郭铁军
    headgear: 0,
    topStyle: 'short_sleeve',
    bottomStyle: 'pants',
    shoeStyle: 7,
    gloveStyle: 8,
    outfit: 0,
    number: 7,
  },
  {
    gender: 'male',
    hairStyle: 7, // 圣诞帽 · 经典红
    hairColor: 0,
    face: 2, // 加斯
    headgear: 0,
    topStyle: 'vest',
    bottomStyle: 'shorts_long',
    shoeStyle: 8,
    gloveStyle: 9,
    outfit: 0,
    number: 52,
  },
  {
    gender: 'female',
    hairStyle: 3, // 高马尾
    hairColor: 2,
    face: 1, // 李燕
    headgear: 0,
    topStyle: 'short_sleeve',
    bottomStyle: 'shorts_ankle',
    shoeStyle: 7,
    gloveStyle: 10,
    outfit: 0,
    number: 11,
  },
  {
    gender: 'male',
    hairStyle: 4, // 时尚背头
    hairColor: 1,
    face: 3, // 帕罗特
    headgear: 0,
    topStyle: 'vest',
    bottomStyle: 'pants',
    shoeStyle: 9,
    gloveStyle: 11,
    outfit: 0,
    number: 24,
  },
  {
    gender: 'female',
    hairStyle: 5, // 圣诞帽 · 经典红
    hairColor: 0,
    face: 2, // 吴沐岚
    headgear: 0,
    topStyle: 'short_sleeve',
    bottomStyle: 'pants',
    shoeStyle: 10,
    gloveStyle: 12,
    outfit: 0,
    number: 88,
  },
  // Defense 5..9: LB, CB1, CB2, SS, FS
  {
    gender: 'male',
    hairStyle: 1,
    hairColor: 0,
    face: 4, // 张铭扬
    headgear: 1,
    topStyle: 'short_sleeve',
    bottomStyle: 'shorts_long',
    shoeStyle: 8,
    gloveStyle: 8,
    outfit: 0,
    number: 54,
  },
  {
    gender: 'male',
    hairStyle: 2,
    hairColor: 1,
    face: 5, // 徐林
    headgear: 0,
    topStyle: 'vest',
    bottomStyle: 'pants',
    shoeStyle: 9,
    gloveStyle: 9,
    outfit: 0,
    number: 21,
  },
  {
    gender: 'female',
    hairStyle: 1,
    hairColor: 3,
    face: 3, // 林雪儿
    headgear: 0,
    topStyle: 'short_sleeve',
    bottomStyle: 'shorts_ankle',
    shoeStyle: 7,
    gloveStyle: 10,
    outfit: 0,
    number: 27,
  },
  {
    gender: 'male',
    hairStyle: 5,
    hairColor: 0,
    face: 6, // 罗臻
    headgear: 0,
    topStyle: 'short_sleeve',
    bottomStyle: 'pants',
    shoeStyle: 10,
    gloveStyle: 11,
    outfit: 0,
    number: 33,
  },
  {
    gender: 'female',
    hairStyle: 4,
    hairColor: 2,
    face: 4, // 王心依
    headgear: 0,
    topStyle: 'vest',
    bottomStyle: 'shorts_long',
    shoeStyle: 8,
    gloveStyle: 12,
    outfit: 0,
    number: 20,
  },
];

export function createDefaultRosterLooks(): PlayerLook[] {
  return DEFAULT_ROSTER_LOOKS.map((p) => ({ ...p }));
}

const STORAGE_KEY = 'ff_huddle_xmas_roster_looks_v5';

const VALID_TOPS = new Set<TopStyle>(['short_sleeve', 'vest']);
const VALID_BOTTOMS = new Set<BottomStyle>(['pants', 'shorts_long', 'shorts_ankle']);

export function sanitizeLook(raw: Partial<PlayerLook> | undefined, fallback: PlayerLook): PlayerLook {
  const gender: PlayerGender = raw?.gender === 'female' ? 'female' : raw?.gender === 'male' ? 'male' : fallback.gender;
  const hairCount = hairStylesForGender(gender).length;
  const faceCount = rosterFacesForGender(gender).length;
  // Migrate legacy 'shorts_short' -> 'shorts_long' per Wave 2 summer sock spec
  const rawBottom = (raw as { bottomStyle?: string } | undefined)?.bottomStyle;
  const mappedBottom = rawBottom === 'shorts_short' ? 'shorts_long' : rawBottom;
  return {
    gender,
    hairStyle: Math.max(0, Math.min(hairCount - 1, Math.floor(Number(raw?.hairStyle ?? fallback.hairStyle)) || 0)),
    hairColor: Math.max(0, Math.min(HAIR_COLORS.length - 1, Math.floor(Number(raw?.hairColor ?? fallback.hairColor)) || 0)),
    face: Math.max(0, Math.min(faceCount - 1, Math.floor(Number(raw?.face ?? fallback.face)) || 0)),
    headgear: Math.max(0, Math.min(HEADGEAR_STYLES.length - 1, Math.floor(Number(raw?.headgear ?? fallback.headgear)) || 0)),
    topStyle: VALID_TOPS.has(raw?.topStyle as TopStyle) ? (raw!.topStyle as TopStyle) : fallback.topStyle,
    bottomStyle: VALID_BOTTOMS.has(mappedBottom as BottomStyle) ? (mappedBottom as BottomStyle) : fallback.bottomStyle,
    shoeStyle: Math.max(0, Math.min(SHOE_STYLES.length - 1, Math.floor(Number(raw?.shoeStyle ?? fallback.shoeStyle)) || 0)),
    gloveStyle: Math.max(0, Math.min(GLOVE_STYLES.length - 1, Math.floor(Number(raw?.gloveStyle ?? fallback.gloveStyle)) || 0)),
    outfit: Math.max(0, Math.min(OUTFIT_PRESETS.length - 1, Math.floor(Number(raw?.outfit ?? fallback.outfit)) || 0)),
    number: Math.max(0, Math.min(99, Math.round(Number(raw?.number ?? fallback.number)))),
  };
}

export function loadSavedRosterLooks(): PlayerLook[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === DEFAULT_ROSTER_LOOKS.length) {
        const sanitized = parsed.map((p, i) => sanitizeLook(p, DEFAULT_ROSTER_LOOKS[i]));
        // Enforce uniform team outfit across all 10 home players
        const teamOutfit = sanitized[0].outfit;
        for (const p of sanitized) p.outfit = teamOutfit;
        return sanitized;
      }
    }
  } catch {
    // Ignore storage read errors in restricted environments
  }
  return createDefaultRosterLooks();
}

export function saveRosterLooks(looks: readonly PlayerLook[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(looks));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function resetSavedRosterLooks(): PlayerLook[] {
  const fresh = createDefaultRosterLooks();
  saveRosterLooks(fresh);
  return fresh;
}

/**
 * Applies a Locker Room update for one home player:
 * - Changing `outfit` (team jersey colorway / original uniform style) syncs across ALL 5 home players!
 * - Changing hair, hair color, top/bottom style, shoes, gloves, gender, or jersey number stays independent per player!
 */
export function applyRosterLookChange(
  roster: PlayerLook[],
  slot: number,
  updated: PlayerLook,
  forceTeamOutfitChanged=false,
): { teamOutfitChanged: boolean } {
  const prevOutfit = roster[slot]?.outfit ?? 0;
  const clean = sanitizeLook(updated, DEFAULT_ROSTER_LOOKS[slot] ?? DEFAULT_ROSTER_LOOKS[0]);
  roster[slot] = clean;
  const teamOutfitChanged = forceTeamOutfitChanged || clean.outfit !== prevOutfit;
  if (teamOutfitChanged) {
    for (let i = 0; i < roster.length; i++) {
      roster[i] = { ...roster[i], outfit: clean.outfit };
    }
  }
  return { teamOutfitChanged };
}

export interface OriginalUniformImages {
  communitySheets?:Partial<Record<NonNullable<OutfitPreset['textureId']>,HTMLImageElement>>;
  novaSheet?:HTMLImageElement;
  equipmentShoes?:HTMLImageElement;
  equipmentGloves?:HTMLImageElement;
  referenceUniforms?:HTMLImageElement;
  rosterFaces?: Record<string, HTMLImageElement>;
  flamesFront?: HTMLImageElement;
  flamesBack?: HTMLImageElement;
  lugFront?: HTMLImageElement;
  lugBack?: HTMLImageElement;
  teamAFront?: HTMLImageElement;
  teamABack?: HTMLImageElement;
  teamBFront?: HTMLImageElement;
  teamBBack?: HTMLImageElement;
}

const imageRequests=new Map<string,Promise<HTMLImageElement|undefined>>();
function loadImg(url:string):Promise<HTMLImageElement|undefined>{
 const hit=imageRequests.get(url);if(hit)return hit;
 const request=loadImgUncached(url);imageRequests.set(url,request);if(imageRequests.size>32)imageRequests.delete(imageRequests.keys().next().value!);return request;
}
function loadImgUncached(url: string): Promise<HTMLImageElement | undefined> {
  if (typeof Image === 'undefined') return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(undefined);
    img.src = url;
  });
}

export async function loadOriginalUniformImages(looks?:readonly PlayerLook[], tier: 'field' | 'hq' = 'hq'): Promise<OriginalUniformImages> {
  const selectedFaces=looks?.map(l=>rosterFacesForGender(l.gender)[l.face]?.id);
  const faceEntries = [...MALE_ROSTER_FACES, ...FEMALE_ROSTER_FACES].filter((f) => f.textureUrl&&(!selectedFaces||selectedFaces.includes(f.id)));
  const kinds=looks?.map(l=>OUTFIT_PRESETS[l.outfit]?.kind);
  const texture = async (url: string) => {
    if (tier === 'field') {
      const variant = url.replace('/assets/', '/models/characters/field-textures/').replace(/\.(png|jpg)$/, '.webp');
      return await loadImg(variant) ?? loadImg(url);
    }
    return loadImg(url);
  };
  const image=(kind:string,url:string)=>!kinds||kinds.includes(kind as typeof OUTFIT_PRESETS[number]['kind'])?texture(url):Promise.resolve(undefined);
  const [flamesFront, flamesBack, lugFront, lugBack, teamAFront, teamABack, teamBFront, teamBBack, novaSheet, equipmentShoes, equipmentGloves, referenceUniforms, ...loadedFaces] = await Promise.all([
    image('original_flames','/assets/uniforms/flames_front.png'),
    image('original_flames','/assets/uniforms/flames_back.png'),
    image('original_lug','/assets/uniforms/lug_front.png'),
    image('original_lug','/assets/uniforms/lug_back.png'),
    image('team_kit_a','/assets/uniforms/team_a_front.png'),
    image('team_kit_a','/assets/uniforms/team_a_back.png'),
    image('team_kit_b','/assets/uniforms/team_b_front.png'),
    image('team_kit_b','/assets/uniforms/team_b_back.png'),
    image('nova','/assets/uniforms/nova/clean-sheet.png'),
    texture('/assets/equipment/shoes.png'),texture('/assets/equipment/gloves.png'),(!kinds||kinds.some(k=>k==='ref_green'||k==='ref_wolves')?texture('/assets/equipment/uniforms.png'):Promise.resolve(undefined)),
    ...faceEntries.map((f) => texture(f.textureUrl!)),
  ]);
  const communitySheets:OriginalUniformImages['communitySheets']={};
  const wanted=OUTFIT_PRESETS.filter(p=>p.textureId&&(!looks||looks.some(l=>OUTFIT_PRESETS[l.outfit]?.id===p.id)));
  await Promise.all(wanted.map(async p=>{const sheet=await texture('/assets/uniforms/community-20261208/'+p.textureId+'.webp');if(sheet)communitySheets[p.textureId!]=sheet;}));
  const rosterFaces: Record<string, HTMLImageElement> = {};
  faceEntries.forEach((f, idx) => {
    const img = loadedFaces[idx];
    if (img) rosterFaces[f.id] = img;
  });
  return { communitySheets, flamesFront, flamesBack, lugFront, lugBack, teamAFront, teamABack, teamBFront, teamBBack, novaSheet, equipmentShoes, equipmentGloves, referenceUniforms, rosterFaces };
}

/**
 * Generates a crisp front/back jersey CanvasTexture with 0–99 numbering.
 * When preset.kind is 'original_flames' / 'original_lug' / 'team_kit_a' / 'team_kit_b',
 * uses the corresponding uniform texture if present, with female-specific torso UV fit adjustment!
 */
export function createJerseyNumberTexture(
  preset: OutfitPreset,
  jerseyNumber: number,
  isBack: boolean,
  originals?: OriginalUniformImages,
  gender: PlayerGender = 'male',
): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const numText = String(Math.max(0, Math.min(99, Math.round(jerseyNumber))));
  // Female jersey torso UV sits slightly higher & tighter than male boxy cut
  const femaleShiftY = gender === 'female' ? -18 : 0;

  if(preset.kind==='community'){
    paintCommunityJersey(ctx,originals?.communitySheets?.[preset.textureId!],preset,Number(numText),isBack,gender);
    const tex=new CanvasTexture(c);tex.colorSpace=SRGBColorSpace;tex.flipY=false;return tex;
  }
  if((preset.kind==='ref_green'||preset.kind==='ref_wolves')&&originals?.referenceUniforms){
    paintReferenceUniform(ctx,originals.referenceUniforms,preset,Number(numText),isBack,gender);
    const tex=new CanvasTexture(c);tex.colorSpace=SRGBColorSpace;tex.flipY=false;return tex;
  }
  if(preset.kind==='nova' && originals?.novaSheet){
    paintNovaJersey(ctx,originals.novaSheet,Number(numText),isBack,gender);
    const tex=new CanvasTexture(c);tex.colorSpace=SRGBColorSpace;tex.flipY=false;return tex;
  }

  const originalImg =
    preset.kind === 'original_flames'
      ? isBack
        ? originals?.flamesBack
        : originals?.flamesFront
      : preset.kind === 'original_lug'
        ? isBack
          ? originals?.lugBack
          : originals?.lugFront
        : preset.kind === 'team_kit_a'
          ? isBack
            ? originals?.teamABack
            : originals?.teamAFront
          : preset.kind === 'team_kit_b'
            ? isBack
              ? originals?.teamBBack
              : originals?.teamBFront
            : undefined;

  if (originalImg && originalImg.width > 0) {
    // Draw authentic original team uniform artwork unaltered!
    ctx.drawImage(originalImg, 0, 0, 512, 512);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    if (preset.kind === 'original_flames') {
      // Match generated_outfit_bridge.gd FLAMES placement: small crisp chest number top-left, bold back number center
      if (!isBack) {
        ctx.font = '900 58px "Arial Black", Impact, sans-serif';
        ctx.lineWidth = 7;
        ctx.strokeStyle = '#ffffff';
        ctx.fillStyle = '#d91616';
        ctx.strokeText(numText, 86, 102 + femaleShiftY * 0.4);
        ctx.fillText(numText, 86, 102 + femaleShiftY * 0.4);
      } else {
        ctx.font = numText.length >= 2 ? '900 185px "Arial Black", Impact, sans-serif' : '900 205px "Arial Black", Impact, sans-serif';
        ctx.lineWidth = 14;
        ctx.strokeStyle = '#181020';
        ctx.fillStyle = '#ffffff';
        ctx.strokeText(numText, 256, 232 + femaleShiftY);
        ctx.fillText(numText, 256, 232 + femaleShiftY);
      }
    } else if (preset.kind === 'original_lug') {
      // Match generated_outfit_bridge.gd LUG pink-to-cyan gradient number placement!
      const fontSize = isBack ? (numText.length >= 2 ? 175 : 195) : numText.length >= 2 ? 128 : 148;
      const yPos = (isBack ? 235 : 272) + femaleShiftY;
      const grad = ctx.createLinearGradient(0, yPos - fontSize * 0.45, 0, yPos + fontSize * 0.45);
      grad.addColorStop(0, '#f01391');
      grad.addColorStop(1, '#14d1e6');
      ctx.font = `900 ${fontSize}px "Arial Black", Impact, sans-serif`;
      ctx.lineWidth = isBack ? 11 : 8;
      ctx.strokeStyle = '#090710';
      ctx.fillStyle = grad;
      ctx.strokeText(numText, 256, yPos);
      ctx.fillText(numText, 256, yPos);
    } else {
      const fontSize = isBack ? (numText.length >= 2 ? 182 : 204) : numText.length >= 2 ? 138 : 156;
      const yPos = (isBack ? 245 : 265) + femaleShiftY;
      ctx.font = `900 ${fontSize}px "Arial Black", Impact, sans-serif`;
      ctx.lineWidth = isBack ? 14 : 10;
      ctx.strokeStyle = preset.numStroke;
      ctx.fillStyle = preset.numFill;
      ctx.strokeText(numText, 256, yPos);
      ctx.fillText(numText, 256, yPos);
    }
    ctx.restore();
  } else {
    // Custom BFCM athletic jersey layout
    ctx.fillStyle = preset.jerseyBg;
    ctx.fillRect(0, 0, 512, 512);

    // Athletic shoulder yoke & side stripes (tapered waist trim for female cut)
    ctx.fillStyle = preset.jerseyStripe;
    ctx.fillRect(0, 0, 512, gender === 'female' ? 76 : 86);
    ctx.fillRect(0, 444, 512, 34);
    ctx.fillRect(0, 0, gender === 'female' ? 40 : 32, 512);
    ctx.fillRect(gender === 'female' ? 472 : 480, 0, gender === 'female' ? 40 : 32, 512);

    // Subtle fabric micro-mesh dots
    ctx.fillStyle = 'rgba(20, 14, 38, 0.06)';
    for (let y = 96; y < 440; y += 14) {
      for (let x = 40; x < 476; x += 14) {
        ctx.fillRect(x, y, 3, 3);
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = preset.jerseyStripe;
    ctx.font = '900 32px "Arial Black", Impact, sans-serif';
    ctx.fillText('FF-HUDDLE', 256, (isBack ? 132 : 140) + femaleShiftY * 0.5);

    const fontSize = isBack
      ? (numText.length >= 2 ? 190 : 212)
      : gender === 'female'
        ? (numText.length >= 2 ? 142 : 162)
        : (numText.length >= 2 ? 156 : 178);
    ctx.font = `900 ${fontSize}px "Arial Black", Impact, sans-serif`;
    ctx.lineJoin = 'round';
    ctx.lineWidth = isBack ? 18 : 14;
    ctx.strokeStyle = preset.numStroke;
    ctx.strokeText(numText, 256, (isBack ? 286 : 292) + femaleShiftY);
    ctx.fillStyle = preset.numFill;
    ctx.fillText(numText, 256, (isBack ? 286 : 292) + femaleShiftY);
  }

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a pants / shorts CanvasTexture with the player's jersey number stamped
 * crisply on the front-right thigh!
 */
export function createPantsNumberTexture(preset: OutfitPreset, jerseyNumber: number, originals?:OriginalUniformImages,includeNumber=true): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const numText = String(Math.max(0, Math.min(99, Math.round(jerseyNumber))));

  ctx.fillStyle = preset.pants;
  ctx.fillRect(0, 0, 512, 512);

  if((preset.kind==='ref_green'||preset.kind==='ref_wolves')&&originals?.referenceUniforms){
    const sheet=originals.referenceUniforms,row=preset.kind==='ref_green'?0:1;
    // Sample one fabric leg panel, excluding the white product-sheet crotch gap.
    ctx.drawImage(sheet,sheet.width*(2+.06)/3,sheet.height*row/2,sheet.width*.36/3,sheet.height/2,0,0,512,512);
  }

  // Subtle athletic side piping
  ctx.fillStyle = preset.jerseyStripe;
  ctx.globalAlpha = 0.28;
  ctx.fillRect(0, 0, 14, 512);
  ctx.fillRect(498, 0, 14, 512);
  ctx.globalAlpha = 1;

  // Front-right thigh number stamp (positioned in the standard front-right leg UV quadrant)
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = `900 ${numText.length >= 2 ? 64 : 74}px "Arial Black", Impact, sans-serif`;
  ctx.lineWidth = 7;
  ctx.strokeStyle = preset.numStroke;
  ctx.fillStyle = preset.numFill === preset.pants ? '#ffffff' : preset.numFill;
  if(includeNumber){ctx.strokeText(numText, 168, 212);
  ctx.fillText(numText, 168, 212);}
  ctx.restore();

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

// Cached procedural velvet & plush shearling textures for realistic Santa Hat
let cachedVelvetRed: CanvasTexture | null = null;
let cachedVelvetGreen: CanvasTexture | null = null;
let cachedFurTex: CanvasTexture | null = null;

function getVelvetTexture(variant: 'classic' | 'emerald'): CanvasTexture {
  if (variant === 'classic' && cachedVelvetRed) return cachedVelvetRed;
  if (variant === 'emerald' && cachedVelvetGreen) return cachedVelvetGreen;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const base = variant === 'classic' ? '#c81426' : '#127a44';
  const dark = variant === 'classic' ? '#8c0c19' : '#0b4f2b';
  const hi = variant === 'classic' ? '#e82e3f' : '#22a35f';
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, dark);
  grad.addColorStop(0.45, base);
  grad.addColorStop(0.85, hi);
  grad.addColorStop(1, dark);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  // Subtle vertical knitted velvet ribs & soft grain
  for (let x = 0; x < 256; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)';
    ctx.fillRect(x, 0, 2, 256);
  }
  for (let y = 0; y < 256; y += 6) {
    ctx.fillStyle = 'rgba(0,0,0,0.04)';
    ctx.fillRect(0, y, 256, 2);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  if (variant === 'classic') cachedVelvetRed = tex;
  else cachedVelvetGreen = tex;
  return tex;
}

function getShearlingFurTexture(): CanvasTexture {
  if (cachedFurTex) return cachedFurTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fbf8f2';
  ctx.fillRect(0, 0, 256, 256);
  let s = 913;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 650; i++) {
    const x = r() * 256;
    const y = r() * 256;
    const rad = 2 + r() * 5.5;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(225, 222, 236, 0.45)' : 'rgba(255, 255, 255, 0.72)';
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  cachedFurTex = tex;
  return tex;
}

/**
 * Builds a smooth curved, bent, pleated cloth Santa Hat cone using a multi-ring curved spine,
 * so the hat naturally rises from the crown, arches over to the right-back, and droops with gravity!
 */
function buildCurvedSantaCrownGeo(): { geo: BufferGeometry; tip: Vector3 } {
  const rings = 16;
  const radial = 20;
  const spine: { pos: Vector3; r: number }[] = [];

  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    // Natural drooping arc: rises up from crown, bends gracefully to right (+X) and back (-Z), then droops down
    const x = Math.pow(t, 1.85) * 0.165;
    const y = 0.015 + Math.sin(t * Math.PI * 0.72) * 0.235 - Math.pow(Math.max(0, t - 0.58), 2) * 0.24;
    const z = -0.01 - Math.pow(t, 1.5) * 0.115;
    // Slight natural cloth bulge near base tapering softly to tip
    const r = Math.max(0.008, 0.122 * Math.pow(1 - t, 0.92) + Math.sin(t * Math.PI) * 0.016);
    spine.push({ pos: new Vector3(x, y, z), r });
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tangent = new Vector3();
  const upRef = new Vector3(0, 0, 1);
  const binorm = new Vector3();
  const norm = new Vector3();

  for (let i = 0; i <= rings; i++) {
    const prev = spine[Math.max(0, i - 1)].pos;
    const next = spine[Math.min(rings, i + 1)].pos;
    tangent.subVectors(next, prev).normalize();
    upRef.set(0, 0, 1);
    if (Math.abs(tangent.dot(upRef)) > 0.92) upRef.set(1, 0, 0);
    binorm.crossVectors(tangent, upRef).normalize();
    norm.crossVectors(binorm, tangent).normalize();

    const { pos, r } = spine[i];
    const t = i / rings;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      // Subtle cloth pleats along the cone length
      const pleat = 1 + Math.sin(a * 5 + t * 2.4) * 0.045 * Math.sin(t * Math.PI);
      const rad = r * pleat;
      const ca = Math.cos(a) * rad;
      const sa = Math.sin(a) * rad;
      positions.push(
        pos.x + binorm.x * ca + norm.x * sa,
        pos.y + binorm.y * ca + norm.y * sa,
        pos.z + binorm.z * ca + norm.z * sa,
      );
      uvs.push(j / radial, t);
    }
  }

  const stride = radial + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * stride + j;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, tip: spine[rings].pos.clone() };
}

/**
 * Builds a realistic plush Christmas Santa Hat mounted on the Head bone:
 * - Sculpted multi-puff shearling fur cuff
 * - Curved drooping velvet cloth crown with pleats & dark comic outline
 * - Multi-tuft fluffy pom-pom at the drooping tip
 * - Festive holly leaf & crimson berry accent pin on the brim
 */
export function buildRealisticSantaHat(variant: 'classic' | 'emerald', gender: PlayerGender): Group {
  const group = new Group();
  group.name = '__santa_hat';

  // Position naturally on the crown of the head — raised & widened on female rig to eliminate forehead/crown clipping!
  const yBase = gender === 'female' ? 0.156 : 0.145;
  const scaleAll = gender === 'female' ? 1.03 : 1.03;
  group.position.set(0, yBase, gender === 'female' ? -0.016 : -0.012);
  group.rotation.x = gender === 'female' ? -0.09 : -0.14;
  group.scale.setScalar(scaleAll);

  const inkMat = new MeshBasicMaterial({ color: 0x160e26, side: BackSide });
  const velvetMat = new MeshStandardMaterial({
    map: getVelvetTexture(variant),
    roughness: 0.86,
    metalness: 0.02,
  });
  const furMat = new MeshStandardMaterial({
    map: getShearlingFurTexture(),
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0.0,
  });
  const goldTrimMat = new MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.45 });
  const hollyLeafMat = new MeshStandardMaterial({ color: 0x15803d, roughness: 0.65 });
  const hollyBerryMat = new MeshStandardMaterial({ color: 0xdc2626, roughness: 0.25 });

  // 1. Curved drooping velvet cloth crown + dark outline
  const { geo: crownGeo, tip } = buildCurvedSantaCrownGeo();
  const crown = new Mesh(crownGeo, velvetMat);
  crown.castShadow = true;
  group.add(crown);
  const crownOutline = new Mesh(crownGeo, inkMat);
  crownOutline.scale.set(1.055, 1.04, 1.055);
  group.add(crownOutline);

  // 2. Thick inner fur band + 16 overlapping soft fur puffs for a genuinely plush cuff
  const cuffCoreGeo = new TorusGeometry(0.118, 0.032, 10, 26);
  const cuffCore = new Mesh(cuffCoreGeo, furMat);
  cuffCore.rotation.x = Math.PI / 2;
  cuffCore.scale.set(gender === 'female' ? 1.06 : 1.02, gender === 'female' ? 1.12 : 1.08, gender === 'female' ? 1.04 : 1.0);
  cuffCore.castShadow = true;
  group.add(cuffCore);
  const cuffCoreOutline = new Mesh(cuffCoreGeo, inkMat);
  cuffCoreOutline.rotation.x = Math.PI / 2;
  cuffCoreOutline.scale.set(gender === 'female' ? 1.13 : 1.09, gender === 'female' ? 1.19 : 1.15, 1.12);
  group.add(cuffCoreOutline);

  const puffGeo = new SphereGeometry(0.031, 8, 6);
  const puffCount = 16;
  for (let i = 0; i < puffCount; i++) {
    const a = (i / puffCount) * Math.PI * 2;
    const rx = 0.122 + (i % 2) * 0.006;
    const rz = 0.129 + ((i + 1) % 2) * 0.006;
    const puff = new Mesh(puffGeo, furMat);
    puff.position.set(Math.cos(a) * rx, (i % 3 === 0 ? 0.007 : -0.004), Math.sin(a) * rz);
    const ps = 0.88 + (i % 3) * 0.14;
    puff.scale.set(ps, ps * 0.92, ps);
    group.add(puff);
  }

  // Optional subtle metallic gold braid right above the fur cuff
  const braid = new Mesh(new TorusGeometry(0.119, 0.007, 6, 28), goldTrimMat);
  braid.rotation.x = Math.PI / 2;
  braid.position.y = 0.028;
  braid.scale.set(1.02, 1.07, 1);
  group.add(braid);

  // 3. Multi-tuft fluffy pom-pom at the drooping tip
  const pomGroup = new Group();
  pomGroup.position.copy(tip);
  const pomCoreGeo = new SphereGeometry(0.042, 10, 8);
  const pomCore = new Mesh(pomCoreGeo, furMat);
  pomCore.castShadow = true;
  pomGroup.add(pomCore);
  const pomOut = new Mesh(pomCoreGeo, inkMat);
  pomOut.scale.setScalar(1.16);
  pomGroup.add(pomOut);
  const tuftGeo = new SphereGeometry(0.024, 7, 6);
  const tuftOffsets: [number, number, number][] = [
    [0.024, 0.012, 0.012],
    [-0.024, 0.01, -0.014],
    [0.01, -0.024, 0.016],
    [-0.012, -0.02, 0.02],
    [0.018, 0.014, -0.022],
    [-0.016, 0.022, 0.014],
    [0, -0.014, -0.025],
  ];
  for (const [tx, ty, tz] of tuftOffsets) {
    const tuft = new Mesh(tuftGeo, furMat);
    tuft.position.set(tx, ty, tz);
    pomGroup.add(tuft);
  }
  group.add(pomGroup);

  // 4. Festive holly leaves + 3 red berries pinned on the front-left of the cuff
  const pinGroup = new Group();
  pinGroup.position.set(-0.088, 0.016, 0.105);
  pinGroup.rotation.set(0.15, -0.58, 0.25);
  const leafGeo = new SphereGeometry(0.018, 6, 5);
  const leaf1 = new Mesh(leafGeo, hollyLeafMat);
  leaf1.scale.set(1.6, 0.35, 0.72);
  leaf1.position.set(-0.014, 0.004, 0);
  leaf1.rotation.z = 0.45;
  const leaf2 = new Mesh(leafGeo, hollyLeafMat);
  leaf2.scale.set(1.6, 0.35, 0.72);
  leaf2.position.set(0.014, -0.004, 0);
  leaf2.rotation.z = -0.35;
  pinGroup.add(leaf1, leaf2);
  const berryGeo = new SphereGeometry(0.0075, 6, 5);
  for (const [bx, by, bz] of [
    [0, 0.006, 0.008],
    [-0.008, -0.004, 0.008],
    [0.008, -0.004, 0.008],
  ] as const) {
    const b = new Mesh(berryGeo, hollyBerryMat);
    b.position.set(bx, by, bz);
    pinGroup.add(b);
  }
  group.add(pinGroup);

  return group;
}

const cachedHeadgearPrototypes: Partial<Record<PlayerGender, Group>> = {};
let headgearPreloadPromise: Promise<void> | null = null;

/**
 * Preloads the Blender-authored protective headband GLBs fitted separately
 * to the male and female head meshes (origin = Head bone local origin).
 */
export function preloadSoftHeadgearAssets(): Promise<void> {
  if (headgearPreloadPromise) return headgearPreloadPromise;
  const loader = createGLTFLoader();
  const entries: readonly [PlayerGender, string][] = [
    ['male', '/models/characters/soft_headgear_male.glb'],
    ['female', '/models/characters/soft_headgear_female.glb'],
  ];
  headgearPreloadPromise = Promise.all(
    entries.map(async ([gender, url]) => {
      try {
        const gltf = await loader.loadAsync(url);
        cachedHeadgearPrototypes[gender] = gltf.scene;
      } catch {
        // Fallback procedural headband will be used if GLB is missing
      }
    }),
  ).then(() => undefined);
  return headgearPreloadPromise;
}

/**
 * Builds the flag-football open-top protective headband (保护头带) mounted on the Head bone.
 * Uses the Blender-authored gender-fitted GLB when loaded, tinting Mat_Headband_Base,
 * Mat_Headband_Pad, and Mat_Headband_Trim per selected style.
 */
export function buildSoftHeadgear(styleIndex: number, gender: PlayerGender): Group | undefined {
  const style = HEADGEAR_STYLES[styleIndex];
  if (!style || !style.shellColor) return undefined;

  const group = new Group();
  group.name = '__soft_headgear';

  const proto = cachedHeadgearPrototypes[gender];
  if (proto) {
    const clone = proto.clone(true);
    clone.traverse((obj) => {
      if (!(obj instanceof Mesh)) return;
      obj.userData.sharedHeadgearGeometry = true;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const tintMat = (src: Material): Material => {
        const m = src.clone();
        if (m instanceof MeshStandardMaterial) {
          const n = (m.name || '').toLowerCase();
          if (n.includes('pad')) {
            m.color.set(style.trimColor);
            m.roughness = 0.5;
          } else if (n.includes('trim')) {
            m.color.set(style.strapColor);
            m.roughness = 0.72;
          } else {
            m.color.set(style.shellColor!);
            m.roughness = 0.84;
          }
        }
        return m;
      };
      obj.material = Array.isArray(obj.material) ? obj.material.map(tintMat) : tintMat(obj.material);
    });
    group.add(clone);
    return group;
  }

  // Lightweight open-top headband fallback before GLB finishes loading
  group.position.set(0, gender === 'female' ? 0.132 : 0.118, -0.008);
  group.rotation.x = -0.22;
  const baseMat = new MeshStandardMaterial({ color: style.shellColor, roughness: 0.84, metalness: 0.02 });
  const padMat = new MeshStandardMaterial({ color: style.trimColor, roughness: 0.5, metalness: 0.04 });
  const ring = new Mesh(new TorusGeometry(0.104, 0.017, 10, 28), baseMat);
  ring.rotation.x = Math.PI / 2;
  ring.scale.set(0.95, 1.12, 1.25);
  ring.castShadow = true;
  group.add(ring);
  const frontPad = new Mesh(new TorusGeometry(0.108, 0.013, 8, 16, Math.PI * 0.42), padMat);
  frontPad.rotation.set(Math.PI / 2, 0, Math.PI * 0.29);
  frontPad.scale.set(0.96, 1.12, 1.12);
  group.add(frontPad);

  return group;
}

export function disposeAttachmentGroup(group: Group): void {
  const geos = new Set<Mesh['geometry']>();
  const mats = new Set<Material>();
  group.traverse((o) => {
    if (o instanceof Mesh) {
      if (!o.userData.sharedHeadgearGeometry) geos.add(o.geometry);
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m);
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

export function disposeTextureSafe(tex?: Texture | null): void {
  tex?.dispose();
}


// Artwork crop and number anchors use the same front/back PhotoUV coordinate frame.
// Existing female mesh stays slender; artwork is fitted inside its narrower sampled UV range.
export function novaNumberLayout(number:number,isBack:boolean,gender:PlayerGender){
 const value=String(Math.max(0,Math.min(99,Math.round(number)||0)));
 const width=gender==='female'?.58:1;
 return {value,width,body:{x:256,y:isBack?288:338,size:isBack?158:112},
 shoulders:[{x:256-173*width,y:36,angle:-.40},{x:256+173*width,y:36,angle:.40}]};
}
function paintNovaJersey(ctx:CanvasRenderingContext2D,sheet:HTMLImageElement,number:number,back:boolean,gender:PlayerGender):void{
 const layout=novaNumberLayout(number,back,gender);
 const artworkWidth=gender==='female'&&back?.48:layout.width;
 const w=512*artworkWidth,left=(512-w)/2;
 ctx.fillStyle='#f8f8f8';ctx.fillRect(0,0,512,512);
 // Keep the same body crop when the Field variant is resized.
 const sx=(sheet.width||2172)/2172,sy=(sheet.height||724)/724;
 ctx.drawImage(sheet,(back?1380:340)*sx,14*sy,450*sx,696*sy,left,0,w,512);
 const draw=(x:number,y:number,size:number,angle=0)=>{
 ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(layout.width,1);
 ctx.font='900 '+size+'px Impact, "Arial Black", sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
 ctx.strokeStyle='#862a24';ctx.lineWidth=size*.095;ctx.strokeText(layout.value,0,0);
 ctx.strokeStyle='#ef4e12';ctx.lineWidth=size*.055;ctx.strokeText(layout.value,0,0);
 ctx.fillStyle='#202c57';ctx.fillText(layout.value,0,0);ctx.restore();
 };
 draw(layout.body.x,layout.body.y,layout.body.size);
 for(const shoulder of layout.shoulders)draw(shoulder.x,shoulder.y,45,shoulder.angle);
}


function paintReferenceUniform(ctx:CanvasRenderingContext2D,sheet:HTMLImageElement,preset:OutfitPreset,number:number,back:boolean,gender:PlayerGender):void{
 const row=preset.kind==='ref_green'?0:1;
 const width=gender==='female'?.57:1;
 const artworkWidth=gender==='female'?.44:.86,w=512*artworkWidth;
 ctx.fillStyle=preset.jerseyBg;ctx.fillRect(0,0,512,512);
 ctx.drawImage(sheet,sheet.width*(back?1:0)/3,sheet.height*row/2,sheet.width/3,sheet.height/2,(512-w)/2,0,w,512);
 const text=String(number),size=back?176:preset.kind==='ref_green'?63:116;
 const x=preset.kind==='ref_green'&&!back?256-132*width:256,y=back?270:preset.kind==='ref_green'?112:330;
 ctx.save();ctx.translate(x,y);ctx.scale(width,1);ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
 ctx.font='900 '+size+'px Impact, "Arial Black", sans-serif';ctx.lineWidth=back?10:6;ctx.strokeStyle=preset.numStroke;
 ctx.fillStyle=preset.numFill;ctx.strokeText(text,0,0);ctx.fillText(text,0,0);ctx.restore();
}

/** The source has no baked player names or numbers; every visible numeral uses this one value. */
export function communityNumberLayout(number:number,back:boolean,gender:PlayerGender){return {value:String(Math.max(0,Math.min(99,Math.round(number)||0))),width:gender==='female'?.58:1,x:256,y:back?280:330,size:back?174:126};}
function paintCommunityJersey(ctx:CanvasRenderingContext2D,sheet:HTMLImageElement|undefined,preset:OutfitPreset,number:number,back:boolean,gender:PlayerGender):void{
 const layout=communityNumberLayout(number,back,gender),width=gender==='female'?.52:.90,w=512*width;
 ctx.fillStyle=preset.jerseyBg;ctx.fillRect(0,0,512,512);
 if(sheet)ctx.drawImage(sheet,(back?sheet.width/2:0)+2,2,sheet.width/2-4,sheet.height-4,(512-w)/2,0,w,512);
 const draw=(x:number,y:number,size:number,angle=0)=>{ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(layout.width,1);ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';ctx.font='900 '+size+'px Impact, "Arial Black", sans-serif';ctx.lineWidth=size*.055;ctx.strokeStyle=preset.numStroke;ctx.fillStyle=preset.numFill;ctx.strokeText(layout.value,0,0);ctx.fillText(layout.value,0,0);ctx.restore();};
 draw(layout.x,layout.y,layout.size);
 if(preset.textureId!=='mania_yellow')for(const side of [-1,1])draw(256+side*173*layout.width,36,43,side*.4);
}
