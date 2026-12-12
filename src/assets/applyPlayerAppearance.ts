import {
  Bone,
  Color,
  Group,
  Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
  Texture,
} from 'three';
import { atlasTexture, equipmentRow, prepareEquipmentUv } from '../render/equipment';
import {
  buildRealisticSantaHat,
  buildSoftHeadgear,
  createJerseyNumberTexture,
  createPantsNumberTexture,
  disposeAttachmentGroup,
  disposeTextureSafe,
  GLOVE_STYLES,
  HAIR_COLORS,
  hairStylesForGender,
  HEADGEAR_STYLES,
  OUTFIT_PRESETS,
  rosterFacesForGender,
  SHOE_STYLES,
  type OriginalUniformImages,
  type PlayerGender,
  type PlayerLook,
} from '../render/wardrobe';

export const ALL_HAIR_MESHES = [
  'WD_HairBob',
  'WD_HairFluffy',
  'WD_HairWave',
  'WD_HairPonytail',
  'WD_HairLong',
  'WD_MaleHair1',
  'WD_MaleHair2',
  'WD_MaleHair3',
  'WD_MaleHair4',
  'WD_MaleHair5',
  'WD_MaleHair6',
] as const;

/** Resolves a GLTF split-primitive mesh name (e.g. WD_ShortSleeve_1) back to its canonical WD_* part name. */
export function canonicalWardrobePart(obj: Object3D): string | undefined {
  let cur: Object3D | null = obj;
  while (cur) {
    if (cur.name.startsWith('WD_')) {
      return cur.name.replace(/_\d+$/, '');
    }
    cur = cur.parent;
  }
  return undefined;
}

export interface AppearanceState {
  gender: PlayerGender;
  head?: Bone;
  wardrobeNodes: Map<string, Object3D[]>;
  outlineByPart?: Map<string, Mesh[]>;
  outlineEnabled?: boolean;
  materialOriginals: Map<Material, { map: Texture | null; color: Color }>;
  dynamicTextures: Texture[];
  hatGroup?: Group;
  headgearGroup?: Group;
  headAttachmentKey: number | string;
  uniformImages?: OriginalUniformImages;
}

/**
 * Pure appearance helper that synchronizes wardrobe visibility, hair color, headgear/Santa hat,
 * dynamic 0-99 jersey/pants numbers, shoe/glove equipment atlases, and roster face textures.
 *
 * Shared 1:1 across Field low-poly models, Locker Room HQ models, and Highlight Replay HQ actors
 * so visual identity never diverges between LOD tiers.
 */
export function applyPlayerAppearance(root: Object3D, look: PlayerLook, state: AppearanceState): void {
  const gender = state.gender;
  const outfit = OUTFIT_PRESETS[look.outfit % OUTFIT_PRESETS.length] ?? OUTFIT_PRESETS[0];
  const hairOptions = hairStylesForGender(gender);
  const hairOpt = hairOptions[look.hairStyle % hairOptions.length] ?? hairOptions[0];
  const hairColor = HAIR_COLORS[look.hairColor % HAIR_COLORS.length] ?? HAIR_COLORS[0];
  const faceOptions = rosterFacesForGender(gender);
  const faceOpt = faceOptions[(look.face ?? 0) % faceOptions.length] ?? faceOptions[0];
  const headgearIdx = (look.headgear ?? 0) % HEADGEAR_STYLES.length;
  const shoeOpt = SHOE_STYLES[look.shoeStyle % SHOE_STYLES.length] ?? SHOE_STYLES[0];
  const gloveOpt = GLOVE_STYLES[look.gloveStyle % GLOVE_STYLES.length] ?? GLOVE_STYLES[0];

  const setPartVisible = (name: string, visible: boolean) => {
    const nodes = state.wardrobeNodes.get(name);
    if (nodes) for (const node of nodes) node.visible = visible;
    const hulls = state.outlineByPart?.get(name);
    if (hulls) for (const hull of hulls) hull.visible = visible && (state.outlineEnabled ?? true);
  };

  // 1. Toggle wardrobe geometry parts (open-top protective headband preserves hairstyle; only Santa Hat hides hair)
  const effectiveHairMesh = hairOpt.santaHat && headgearIdx === 0 ? undefined : hairOpt.mesh;
  setPartVisible('WD_ShortSleeve', look.topStyle === 'short_sleeve');
  setPartVisible('WD_Vest', look.topStyle === 'vest');
  setPartVisible('WD_Uniform', false);
  setPartVisible('WD_ShortCollar', false);
  setPartVisible('WD_ShortArmsL', false);
  setPartVisible('WD_ShortArmsR', false);
  setPartVisible('WD_Hoodie', false);
  setPartVisible('WD_HoodDown', false);

  setPartVisible('WD_Pants', look.bottomStyle === 'pants');
  setPartVisible('WD_Shorts', look.bottomStyle !== 'pants');
  setPartVisible('WD_SocksShort', look.bottomStyle === 'pants' || look.bottomStyle === 'shorts_ankle');
  setPartVisible('WD_SocksLong', look.bottomStyle === 'shorts_long');

  setPartVisible('WD_Gloves', gloveOpt.visible);
  setPartVisible('WD_FlagPreviewL', false);
  setPartVisible('WD_FlagPreviewR', false);

  for (const hairName of ALL_HAIR_MESHES) {
    setPartVisible(hairName, hairName === effectiveHairMesh);
  }

  // 2. Attach / replace Santa Hat or Soft Headgear on Head bone
  const attachmentKey = headgearIdx || hairOpt.santaHat || 0;
  if (attachmentKey !== state.headAttachmentKey) {
    state.headAttachmentKey = attachmentKey;
    const previous = state.hatGroup ?? state.headgearGroup;
    if (previous) {
      previous.removeFromParent();
      disposeAttachmentGroup(previous);
    }
    state.hatGroup = typeof attachmentKey === 'string' ? buildRealisticSantaHat(hairOpt.santaHat!, gender) : undefined;
    state.headgearGroup = headgearIdx ? buildSoftHeadgear(headgearIdx, gender) : undefined;
    const attachment = state.hatGroup ?? state.headgearGroup;
    if (attachment && state.head) {
      attachment.traverse((node) => {
        if (node instanceof Mesh) {
          node.frustumCulled = false;
          node.userData.headAttachment = true;
        }
      });
      state.head.add(attachment);
    }
  }

  // 3. Rebuild dynamic 0-99 jersey front/back textures & equipment textures cleanly (releasing previous ones)
  for (const tex of state.dynamicTextures) disposeTextureSafe(tex);
  state.dynamicTextures.length = 0;

  const frontTex = createJerseyNumberTexture(outfit, look.number, false, state.uniformImages, gender);
  const backTex = createJerseyNumberTexture(outfit, look.number, true, state.uniformImages, gender);
  const pantsTex =
    outfit.kind === 'ref_green' || outfit.kind === 'ref_wolves'
      ? createPantsNumberTexture(outfit, look.number, state.uniformImages, false)
      : undefined;
  state.dynamicTextures.push(frontTex, backTex);
  if (pantsTex) state.dynamicTextures.push(pantsTex);

  const shoeRow = equipmentRow(shoeOpt.id);
  const gloveRow = equipmentRow(gloveOpt.id);
  const shoeTex =
    shoeRow !== undefined && state.uniformImages?.equipmentShoes
      ? atlasTexture(state.uniformImages.equipmentShoes, shoeRow, 4)
      : undefined;
  const gloveTex =
    gloveRow !== undefined && state.uniformImages?.equipmentGloves
      ? atlasTexture(state.uniformImages.equipmentGloves, gloveRow, 5)
      : undefined;
  if (shoeTex) state.dynamicTextures.push(shoeTex);
  if (gloveTex) state.dynamicTextures.push(gloveTex);

  const faceImg = faceOpt.textureUrl ? state.uniformImages?.rosterFaces?.[faceOpt.id] : undefined;
  let faceTex: Texture | undefined;
  if (faceImg) {
    faceTex = new Texture(faceImg);
    faceTex.flipY = false;
    faceTex.colorSpace = SRGBColorSpace;
    faceTex.needsUpdate = true;
    state.dynamicTextures.push(faceTex);
  }

  // 4. Apply materials across wardrobe parts without mutating face skin or losing original baked maps
  const visited = new Set<Material>();
  root.traverse((n) => {
    if (!(n instanceof Mesh) || n.name.startsWith('__outline_') || n.userData.headAttachment) return;
    if (shoeTex && /^WD_Shoe[LR]/.test(n.name)) prepareEquipmentUv(n, 'shoe');
    if (gloveTex && /^WD_Gloves/.test(n.name)) prepareEquipmentUv(n, 'glove');
    const mats = Array.isArray(n.material) ? n.material : [n.material];
    for (const m of mats) {
      if (!(m instanceof MeshStandardMaterial) || visited.has(m)) continue;
      visited.add(m);
      m.emissive.setHex(0x000000);
      m.emissiveIntensity = 0;
      const orig = state.materialOriginals.get(m);

      if (m.name === 'WD_JerseyFront') {
        m.map = frontTex;
        m.color.set(0xffffff);
        m.needsUpdate = true;
      } else if (m.name === 'WD_JerseyBack') {
        m.map = backTex;
        m.color.set(0xffffff);
        m.needsUpdate = true;
      } else if (m.name.startsWith('WD_Pants') || n.name === 'WD_Pants' || n.name === 'WD_Shorts' || n.name === 'WD_Tights') {
        m.map = n.name === 'WD_Tights' ? null : pantsTex ?? null;
        m.color.set(m.map ? 0xffffff : outfit.pants);
        m.needsUpdate = true;
      } else if (n.name === 'WD_Head' || canonicalWardrobePart(n) === 'WD_Head') {
        if (faceTex) {
          m.map = faceTex;
          m.color.set(0xffffff);
        } else if (orig) {
          m.map = orig.map;
          m.color.set(faceOpt.toneTint);
        }
        m.needsUpdate = true;
      } else if (n.name === 'WD_SocksShort' || n.name === 'WD_SocksLong') {
        m.color.set(outfit.socks);
      } else if (m.name === 'WD_Fabric') {
        m.color.set(outfit.sleeves);
      } else if (m.name.startsWith('WD_Belt')) {
        m.color.set(outfit.accent);
      } else if (m.name.startsWith('Female_HairStrands') || n.name.startsWith('WD_Hair')) {
        m.color.set(hairColor.hex);
      } else if (n.name.startsWith('WD_MaleHair') || canonicalWardrobePart(n)?.startsWith('WD_MaleHair')) {
        m.map = null;
        m.color.set(hairColor.hex);
        m.needsUpdate = true;
      } else if (n.name === 'WD_ShoeL' || n.name === 'WD_ShoeR' || m.name.includes('Cleats') || m.name.includes('shoe')) {
        if (shoeTex) {
          prepareEquipmentUv(n, 'shoe');
          m.map = shoeTex;
          m.color.set(0xffffff);
        } else if (shoeOpt.tint) {
          m.map = null;
          m.color.set(shoeOpt.tint);
        } else if (orig) {
          m.map = orig.map;
          m.color.copy(orig.color);
        }
        m.needsUpdate = true;
      } else if (n.name === 'WD_Gloves' || m.name.includes('Gloves')) {
        if (gloveTex) {
          prepareEquipmentUv(n, 'glove');
          m.map = gloveTex;
          m.color.set(0xffffff);
        } else if (gloveOpt.tint) {
          m.map = null;
          m.color.set(gloveOpt.tint);
        } else if (orig) {
          m.map = orig.map;
          m.color.copy(orig.color);
        }
        m.needsUpdate = true;
      }
    }
  });
}
