import {skillTuning,GAMEPLAY_V21} from '../core/gameplay_v21';
import {mobileDevice} from '../app/mobile_quality';
import {atlasTexture,equipmentRow,prepareEquipmentUv} from './equipment';
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  BackSide,
  Bone,
  Color,
  Group,
  LoopOnce,
  LoopRepeat,
  Material,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  RingGeometry,
  ShaderMaterial,
  SkinnedMesh,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import {createGLTFLoader} from './gltf_loader';
import type { MotionKind, MotionManifest } from '../contracts';
import type { ReplayActor } from '../logic';
import { angleDelta, clamp, type PlayerState } from '../core/simulation';
import { createDatabase, FEATURE_STRIDE, matchDatabase, type MotionDatabase, type MotionIndex } from '../motion/database';
import { createUpperBodyClip, MOTION_LIBRARY, PROCEDURAL_RIG } from '../motion/library';
import { deduplicateSkeletons, disposeTree } from './resources';
import { FlagSprings } from './flag_springs';
import { ClothSprings } from './cloth_springs';
import { loadGodotMotionManifest, loadGodotMotionPack } from './godot_motion';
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
  loadOriginalUniformImages,
  preloadSoftHeadgearAssets,
  OUTFIT_PRESETS,
  rosterFacesForGender,
  SHOE_STYLES,
  type OriginalUniformImages,
  type PlayerGender,
  type PlayerLook,
} from './wardrobe';

export interface ActorAsset {
  model: Object3D;
  clips: AnimationClip[];
  femaleModel?: Object3D;
  femaleClips?: AnimationClip[];
  uniformImages?: OriginalUniformImages;
  manifest: MotionManifest;
  database: MotionDatabase;
}

const digest = async (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('');

export async function loadActorAsset(progress: (text: string) => void, looks?:readonly PlayerLook[]): Promise<ActorAsset> {
  progress('正在载入男女衣库球员…');
  const mobile=typeof navigator!=='undefined'&&(mobileDevice()||new URLSearchParams(location.search).get('mobileAssets')==='1');
  const filename=mobile?'player-runtime.opt.glb':'player-runtime.glb';
  const responses=await Promise.all([filename,'motion.json',mobile?'motion-index.mobile.json':'motion-index.json',mobile?'motion-features.mobile.bin':'motion-features.bin'].map(name=>fetch('/assets/'+name)));
  const uniformImages=await loadOriginalUniformImages(looks);
  if(!looks||looks.some(l=>l.headgear>0))await preloadSoftHeadgearAssets();
  if (responses.some((r) => !r.ok)) throw new Error('缺少运行资产，请运行 npm run assets:prepare');
  const [source, manifestBytes, indexBytes, features] = await Promise.all(responses.map((r) => r.arrayBuffer()));
  const index: MotionIndex = JSON.parse(new TextDecoder().decode(indexBytes)),
    manifest: MotionManifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  const hashes = await Promise.all([digest(source), digest(manifestBytes), digest(features)]);
  if (
    source.byteLength !== index.sourceBytes ||
    hashes[0] !== index.sourceSha256 ||
    hashes[1] !== index.manifestSha256 ||
    hashes[2] !== index.featuresSha256
  )
    throw new Error('资产与离线索引不一致，请重新运行 npm run assets:prepare');
  const database = createDatabase(index, features);
  const loader = createGLTFLoader();
  const gltf=await loader.parseAsync(source,'/assets/');
  // Decode sequentially to avoid retaining two large GLB buffers at peak.
  const femaleGltf=(!looks||looks.some(l=>l.gender==='female'))?await loader.loadAsync('/assets/'+(mobile?'player-female-runtime.opt.glb':'player-female-runtime.glb')):undefined;
  for (const spec of manifest.clips)
    if (!gltf.animations.some((c) => c.name === spec.name && Math.abs(c.duration - spec.length) < 0.002))
      throw new Error('片段与清单不一致 ' + spec.name);
  const [qbMale,qbFemale,qbManifest]=await Promise.all([
    loader.loadAsync('/assets/qb/'+(mobile?'male.opt.glb':'male.glb')),femaleGltf?loader.loadAsync('/assets/qb/'+(mobile?'female.opt.glb':'female.glb')):Promise.resolve(undefined),
    fetch('/assets/qb/motion.json').then(r=>{if(!r.ok)throw new Error('Missing QB manifest');return r.json();})
  ]);
  gltf.animations.push(...qbMale.animations);femaleGltf?.animations.push(...(qbFemale?.animations??[]));
  manifest.clips.push(...qbManifest.clips);
  disposeTree(qbMale.scene);
  if (qbFemale) disposeTree(qbFemale.scene);
  const mocapManifest:MotionManifest=await fetch('/assets/mocap-20261208/motion.json').then(r=>{if(!r.ok)throw new Error('Missing mocap manifest');return r.json();});
  const mocapMale=await loader.loadAsync('/assets/mocap-20261208/male.glb');
  const mocapFemale=femaleGltf?await loader.loadAsync('/assets/mocap-20261208/female.glb'):undefined;
  gltf.animations.push(...mocapMale.animations);femaleGltf?.animations.push(...(mocapFemale?.animations??[]));
  manifest.clips.push(...mocapManifest.clips);
  disposeTree(mocapMale.scene);if(mocapFemale)disposeTree(mocapFemale.scene);
  const forward=mocapManifest.clips.find(c=>c.name==='front_catch');
  if(forward){Object.assign(manifest.clips.find(c=>c.name==='catch')!,forward,{name:'catch'});
    for(const clips of [gltf.animations,femaleGltf?.animations]){if(!clips)continue;const source=clips.find(c=>c.name==='front_catch');if(source){const at=clips.findIndex(c=>c.name==='catch');const replacement=source.clone();replacement.name='catch';if(at>=0)clips[at]=replacement;}}}

  const godot = await loadGodotMotionManifest();
  const [godotMale, godotFemale] = await Promise.all([
    loadGodotMotionPack('male', godot.clips),
    femaleGltf ? loadGodotMotionPack('female', godot.clips) : undefined,
  ]);
  gltf.animations.push(...godotMale);
  if (godotFemale) femaleGltf?.animations.push(...godotFemale);
  manifest.clips.push(...godot.clips);

  return {
    model: gltf.scene,
    clips: gltf.animations,
    femaleModel: femaleGltf?.scene,
    femaleClips: femaleGltf?.animations,
    uniformImages,
    manifest,
    database,
  };
}

/** Crisp BFCM-style inverted-hull black ink outline material sharing the actor's skinning matrices. */
function createOutlineMaterial(thickness = 0.0085): MeshLambertMaterial {
  const mat = new MeshLambertMaterial({
    color: 0x000000,
    emissive: 0x160e26,
    emissiveIntensity: 1.0,
    side: BackSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <skinning_vertex>',
      `#include <skinning_vertex>\n transformed += normalize(objectNormal) * ${thickness.toFixed(4)};`,
    );
  };
  mat.customProgramCacheKey = () => `ff-ink-outline-v1-${thickness.toFixed(4)}`;
  return mat;
}

/** Outer body & clothing silhouette outline targets ONLY (excludes WD_Head face and WD_ShoeL/R Nike swooshes!). */
const OUTLINE_TARGETS = new Set([
  'WD_ShortSleeve',
  'WD_Vest',
  'WD_Pants',
  'WD_Shorts',
  'WD_SocksShort',
  'WD_SocksLong',
  'WD_Body',
  'WD_Gloves',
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
]);

const ALL_HAIR_MESHES = [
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
function canonicalWardrobePart(obj: Object3D): string | undefined {
  let cur: Object3D | null = obj;
  while (cur) {
    if (cur.name.startsWith('WD_')) {
      return cur.name.replace(/_\d+$/, '');
    }
    cur = cur.parent;
  }
  return undefined;
}

function computeDynamicSoleIndices(shoe: SkinnedMesh): number[] {
  const pos = shoe.geometry.getAttribute('position');
  const count = pos.count;
  const v = new Vector3();
  let minY = Infinity;
  shoe.skeleton.update();
  const ys = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    shoe.getVertexPosition(i, v);
    shoe.localToWorld(v);
    ys[i] = v.y;
    if (v.y < minY) minY = v.y;
  }
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    if (ys[i] <= minY + 0.025) indices.push(i);
  }
  if (indices.length > 220) {
    const step = Math.ceil(indices.length / 220);
    return indices.filter((_, idx) => idx % step === 0);
  }
  return indices.length ? indices : [0];
}

export class ActorView {
  root = new Group();
  model: Object3D;
  readonly gender: PlayerGender;
  private mixer: AnimationMixer;
  private actions = new Map<MotionKind, AnimationAction>();
  private upperActions = new Map<MotionKind, AnimationAction>();
  private activeUpper?: AnimationAction;
  private activeUpperSerial = -1;
  private current?: MotionKind;
  private currentAction?: AnimationAction;
  private searchClock: number;
  private actionWasActive = false;
  private lastActionId = -1;
  private hand?: Bone;
  private otherHand?: Bone;
  private gripOther = new Vector3();
  private head?: Bone;
  private spine?: Bone;
  private ring: Mesh;
  private hips: Bone;
  private left: Bone;
  private right: Bone;
  private feet = new Float32Array(6);
  private lastFeet = new Float32Array(6);
  private velocity = new Float32Array(6);
  private h = new Vector3();
  private l = new Vector3();
  private r = new Vector3();
  private supportPoint = new Vector3();
  private ownedMaterials = new Map<Material, Material>();
  private materialOriginals = new Map<Material, { map: Texture | null; color: Color }>();
  private dynamicTextures: Texture[] = [];
  private wardrobeNodes = new Map<string, Object3D[]>();
  private outlineByPart = new Map<string, Mesh[]>();
  private outlineMeshes: Mesh[] = [];
  private outlineEnabled = true;
  private outlineMaterial: MeshLambertMaterial;
  private hatGroup?: Group;
  private headgearGroup?: Group;
  private headAttachmentKey: number | string = 0;
  private soles: { mesh: SkinnedMesh; indices: readonly number[] }[] = [];
  private skeletons = new Set<SkinnedMesh['skeleton']>();
  private flags: FlagSprings;
  private cloth: ClothSprings;
  // Layer 2 procedural rig state (44047200 §5.3 banking, drive pitch, head LookAt)
  private smoothBank = 0;
  private smoothPitch = 0;
  private smoothHeadYaw = 0;
  private procQuat = new Quaternion();
  private readonly animatedHead = new Quaternion();
  private readonly animatedSpine = new Quaternion();
  private headAdjusted = false;
  private spineAdjusted = false;
  private axisX = new Vector3(1, 0, 0);
  private axisY = new Vector3(0, 1, 0);
  private axisZ = new Vector3(0, 0, 1);

  constructor(
    private asset: ActorAsset,
    color: number,
    phase = 0,
    outlineThickness = 0.0085,
    gender: PlayerGender = 'male',
  ) {
    this.gender = gender === 'female' && asset.femaleModel ? 'female' : 'male';
    const srcModel = this.gender === 'female' && asset.femaleModel ? asset.femaleModel : asset.model;
    const srcClips = this.gender === 'female' && asset.femaleClips ? asset.femaleClips : asset.clips;

    this.searchClock = phase * 0.12;
    this.model = clone(srcModel);
    this.skeletons = deduplicateSkeletons(this.model);
    this.root.add(this.model);
    this.mixer = new AnimationMixer(this.model);
    this.flags = new FlagSprings(this.model);
    // Female anatomical waist lift: raise 24cm flags & belt from hips up to true waist!
    if (this.gender === 'female') {
      this.flags.waistLiftY = 0.068;
    }
    this.cloth = new ClothSprings(this.model, asset.database.index.cloth ?? []);
    this.outlineMaterial = createOutlineMaterial(outlineThickness);

    // Stylized character shader: cool shadow lift + subtle team rim (NO interior ink lines on face or shoe logos!)
    const rimColor = new Color(color);
    const materialFor = (source: Material) => {
      let result = this.ownedMaterials.get(source);
      if (result) return result;
      result = source.clone();
      if (result instanceof MeshStandardMaterial) {
        this.materialOriginals.set(result, { map: result.map, color: result.color.clone() });
        result.onBeforeCompile = (shader) => {
          shader.uniforms.teamRim = { value: rimColor };
          shader.fragmentShader = 'uniform vec3 teamRim;\n' + shader.fragmentShader;
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
            {
              float ndv = clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0);
              float litEst = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
              vec3 coolLift = diffuseColor.rgb * vec3(0.20, 0.18, 0.34);
              outgoingLight = mix(outgoingLight + coolLift * 0.32, outgoingLight * 1.04, smoothstep(0.06, 0.28, litEst));
              float rimGlow = pow(1.0 - ndv, 3.2) * smoothstep(0.08, 0.36, ndv);
              outgoingLight += teamRim * rimGlow * 0.58;
            }
            #include <opaque_fragment>
            `,
          );
        };
        result.customProgramCacheKey = () => 'ff-team-rim-v4';
      }
      this.ownedMaterials.set(source, result);
      return result;
    };

    const bones = new Map<string, Bone>();
    const toOutline: { mesh: Mesh; part: string }[] = [];
    this.root.updateMatrixWorld(true);
    this.model.traverse((n) => {
      if (n instanceof Bone) bones.set(n.name, n);
      if (n.name.startsWith('WD_') && !/_\d+$/.test(n.name)) {
        const list = this.wardrobeNodes.get(n.name) ?? [];
        list.push(n);
        this.wardrobeNodes.set(n.name, list);
      }
      if (n instanceof Mesh) {
        n.castShadow = true;
        n.receiveShadow = true;
        n.material = Array.isArray(n.material) ? n.material.map(materialFor) : materialFor(n.material);
        const part = canonicalWardrobePart(n);
        if (part && OUTLINE_TARGETS.has(part)) {
          toOutline.push({ mesh: n, part });
        }
      }
      if (n instanceof SkinnedMesh) {
        this.skeletons.add(n.skeleton);
        if (this.gender === 'male') {
          const support = asset.database.index.soles.find((s) => s.mesh === n.name);
          if (support) {
            if (support.vertexCount !== n.geometry.getAttribute('position').count || support.indices.some((i) => i < 0 || i >= support.vertexCount))
              throw new Error('鞋底索引不匹配');
            this.soles.push({ mesh: n, indices: support.indices });
          }
        } else if (/^WD_Shoe[LR]$/.test(n.name)) {
          this.soles.push({ mesh: n, indices: computeDynamicSoleIndices(n) });
        }
      }
    });

    // Attach Inverted-Hull Outlines strictly to outer body/clothing/hair silhouettes (zero outline on face/shoes!)
    for (const { mesh: src, part } of toOutline) {
      let hull: Mesh;
      if (src instanceof SkinnedMesh) {
        const sk = new SkinnedMesh(src.geometry, this.outlineMaterial);
        sk.bind(src.skeleton, src.bindMatrix);
        hull = sk;
      } else {
        hull = new Mesh(src.geometry, this.outlineMaterial);
        hull.position.copy(src.position);
        hull.quaternion.copy(src.quaternion);
        hull.scale.copy(src.scale);
      }
      hull.name = '__outline_' + src.name;
      hull.castShadow = false;
      hull.receiveShadow = false;
      hull.frustumCulled = src.frustumCulled;
      src.parent?.add(hull);
      this.outlineMeshes.push(hull);
      const list = this.outlineByPart.get(part) ?? [];
      list.push(hull);
      this.outlineByPart.set(part, list);
    }

    // Apply clean default wardrobe visibility (short_sleeve + pants + default built-in hair)
    this.applyPartVisibility('short_sleeve', 'pants', true, this.gender === 'female' ? 'WD_HairBob' : 'WD_MaleHair1');
    if (this.gender === 'female') {
      const beltNodes = this.wardrobeNodes.get('WD_Belt');
      if (beltNodes) {
        for (const belt of beltNodes) belt.position.y += 0.068;
      }
    }

    const find = (suffix: string) => {
      for (const [name, bone] of bones) if (name.endsWith(suffix)) return bone;
      throw new Error('缺少骨骼 ' + suffix);
    };
    const findOptional = (suffixes: string[]) => {
      for (const s of suffixes) for (const [name, bone] of bones) if (name.endsWith(s)) return bone;
      return undefined;
    };
    this.hand = find('RightHand');
    this.otherHand = find('LeftHand');
    this.head = find('Head');
    this.spine = findOptional(['Spine1', 'Spine2', 'Spine']);
    this.hips = find('Hips');
    this.left = find('LeftFoot');
    this.right = find('RightFoot');
    if (this.soles.length !== 2) throw new Error('缺少离线鞋底支撑');

    // Layer 0 full-body actions + Layer 1 upper-body bone-masked overlays (44047200 §5.1)
    for (const clip of srcClips) {
      const kind = clip.name as MotionKind;
      const spec = asset.manifest.clips.find((s) => s.name === clip.name);
      if (!spec) continue;
      const action = this.mixer.clipAction(clip);
      action.setLoop(spec.loop ? LoopRepeat : LoopOnce, spec.loop ? Infinity : 1);
      action.clampWhenFinished = !spec.loop;
      this.actions.set(kind, action);

      const libSlot = MOTION_LIBRARY[kind];
      if (libSlot?.upperMaskAllowed) {
        const masked = createUpperBodyClip(clip);
        if (masked) {
          const upper = this.mixer.clipAction(masked);
          upper.setLoop(LoopOnce, 1);
          upper.clampWhenFinished = true;
          this.upperActions.set(kind, upper);
        }
      }
    }

    // High-contrast cel-inked ground ring with animated focus pulse & forward directional chevron
    this.ring = new Mesh(
      new RingGeometry(0.38, 0.78, 44),
      new ShaderMaterial({
        uniforms: {
          teamColor: { value: new Color(color) },
          isTarget: { value: 0 },
          ringTime: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec2 ringPoint;
          void main() {
            ringPoint = position.xy;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 teamColor;
          uniform float isTarget;
          uniform float ringTime;
          varying vec2 ringPoint;
          void main() {
            float r = length(ringPoint);
            vec2 dir = ringPoint / max(r, 0.0001);
            float fwd = dot(dir, vec2(0.0, -1.0));
            float inkEdge = step(0.40, r) * (1.0 - step(0.56, r));
            float teamBand = step(0.43, r) * (1.0 - step(0.53, r));
            float pulse = 0.5 + 0.5 * sin(ringTime * 7.0);
            float outerHalo = step(0.5, isTarget) * step(0.58 + pulse * 0.04, r) * (1.0 - step(0.67 + pulse * 0.04, r));
            float chevron = step(0.5, isTarget) * step(0.52, r) * (1.0 - step(0.76, r)) * smoothstep(0.84, 0.92, fwd);
            vec3 inkCol = vec3(0.10, 0.06, 0.19);
            vec3 focusCol = vec3(1.0, 0.92, 0.32);
            vec3 col = inkCol;
            col = mix(col, teamColor, teamBand);
            col = mix(col, focusCol, max(outerHalo, chevron));
            float alpha = max(inkEdge * 0.92, max(outerHalo * 0.9, chevron * 0.96));
            if (alpha < 0.02) discard;
            gl_FragColor = vec4(col, alpha);
            #include <colorspace_fragment>
          }
        `,
      }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.075;
    this.root.add(this.ring);
    this.root.updateMatrixWorld(true);
    this.readFeet();
    this.lastFeet.set(this.feet);
  }

  private setPartVisible(name: string, visible: boolean): void {
    const nodes = this.wardrobeNodes.get(name);
    if (nodes) for (const node of nodes) node.visible = visible;
    const hulls = this.outlineByPart.get(name);
    if (hulls) for (const hull of hulls) hull.visible = visible && this.outlineEnabled;
  }

  private applyPartVisibility(
    topStyle: PlayerLook['topStyle'],
    bottomStyle: PlayerLook['bottomStyle'],
    showGloves: boolean,
    activeHairMesh?: string,
  ): void {
    // Tops: ONLY Short Sleeve (WD_ShortSleeve) or Sleeveless Vest (WD_Vest) — zero hoodie / long sleeves!
    this.setPartVisible('WD_ShortSleeve', topStyle === 'short_sleeve');
    this.setPartVisible('WD_Vest', topStyle === 'vest');
    this.setPartVisible('WD_Uniform', false);
    this.setPartVisible('WD_ShortCollar', false);
    this.setPartVisible('WD_ShortArmsL', false);
    this.setPartVisible('WD_ShortArmsR', false);
    this.setPartVisible('WD_Hoodie', false);
    this.setPartVisible('WD_HoodDown', false);

    // Bottoms + Socks: pants | shorts_long (短裤+长袜) | shorts_ankle (短裤+超短袜)
    this.setPartVisible('WD_Pants', bottomStyle === 'pants');
    this.setPartVisible('WD_Shorts', bottomStyle !== 'pants');
    this.setPartVisible('WD_SocksShort', bottomStyle === 'pants' || bottomStyle === 'shorts_ankle');
    this.setPartVisible('WD_SocksLong', bottomStyle === 'shorts_long');

    // Gloves & always-hidden preview flags (FlagSprings manages the real 24cm flags)
    this.setPartVisible('WD_Gloves', showGloves);
    this.setPartVisible('WD_FlagPreviewL', false);
    this.setPartVisible('WD_FlagPreviewR', false);

    // Native built-in hair meshes (male + female; when wearing Santa Hat, activeHairMesh is undefined -> all hidden!)
    for (const hairName of ALL_HAIR_MESHES) {
      this.setPartVisible(hairName, hairName === activeHairMesh);
    }
  }

  availableRevealClips(): MotionKind[] {
    // Exclude male reveal_1 (Tai Chi action) per user request; female keeps all 4 reveal clips
    const candidates: MotionKind[] =
      this.gender === 'female' ? ['reveal_1', 'reveal_2', 'reveal_3', 'reveal_4'] : ['reveal_2', 'reveal_3'];
    const found = candidates.filter((c) => this.actions.has(c));
    return found.length ? found : ['idle'];
  }

  get clip(): string {
    return this.current ?? 'idle';
  }
  get clipTime(): number {
    return this.currentAction?.time ?? 0;
  }

  reset(): void {
    this.restoreProceduralRig();
    this.mixer.stopAllAction();
    this.current = undefined;
    this.currentAction = undefined;
    this.activeUpper = undefined;
    this.activeUpperSerial = -1;
    this.actionWasActive = false;
    this.lastActionId = -1;
    this.searchClock = 0;
    this.smoothBank = 0;
    this.smoothPitch = 0;
    this.smoothHeadYaw = 0;
    this.velocity.fill(0);
    this.flags.reset();
    this.cloth.reset();
  }

  setOutline(enabled: boolean): void {
    this.outlineEnabled = enabled;
    for (const [part, hulls] of this.outlineByPart) {
      const nodes = this.wardrobeNodes.get(part);
      const partVisible = nodes ? nodes.some((n) => n.visible) : true;
      for (const hull of hulls) hull.visible = enabled && partVisible;
    }
  }

  setRingVisible(visible: boolean): void {
    this.ring.visible = visible;
  }

  setFlagSides(left: boolean, right: boolean): void {
    this.flags.setSideAttached(left, right);
  }

  /**
   * Applies Codex's contrast-checked AI uniform colors with a desaturated cool-grey
   * semi-transparent ghost treatment so enemy AI players are unmistakable in scrambles.
   */
  setAiGhostStyle(primaryHex: string, secondaryHex: string): void {
    const ghostGray = new Color('#96a0b0');
    const mutedPrimary = new Color(primaryHex).lerp(ghostGray, 0.42);
    const mutedSecondary = new Color(secondaryHex).lerp(ghostGray, 0.36);

    const visited = new Set<Material>();
    this.model.traverse((n) => {
      if (!(n instanceof Mesh) || n.name.startsWith('__outline_') || n.userData.headAttachment) return;
      const mats = Array.isArray(n.material) ? n.material : [n.material];
      for (const m of mats) {
        if (!(m instanceof MeshStandardMaterial) || visited.has(m)) continue;
        visited.add(m);
        m.transparent = true;
        m.opacity = 0.78;
        m.depthWrite = true;
        if (m.name === 'WD_JerseyFront' || m.name === 'WD_JerseyBack') {
          m.color.copy(mutedPrimary);
        } else if (m.name.startsWith('WD_Pants') || n.name === 'WD_Pants' || n.name === 'WD_Shorts' || m.name === 'WD_Fabric') {
          m.color.copy(mutedSecondary);
        } else if (m.name.startsWith('WD_Belt')) {
          m.color.copy(mutedPrimary);
        } else {
          m.color.lerp(ghostGray, 0.25);
        }
        m.needsUpdate = true;
      }
    });
    this.outlineMaterial.transparent = true;
    this.outlineMaterial.opacity = 0.42;
    this.outlineMaterial.needsUpdate = true;
  }

  setTeam(team: 'home' | 'away'): void {
    if (team === 'away') {
      // Away team uses crisp dark LUG contrast look cleanly separated from Home
      this.applyLook({
        gender: this.gender,
        hairStyle: 0,
        hairColor: 0,
        face: 0,
        headgear: 0,
        topStyle: 'short_sleeve',
        bottomStyle: 'pants',
        shoeStyle: 0,
        gloveStyle: 0,
        outfit: 1, // Original LUG dark pink-cyan for sharp contrast against Home!
        number: 21,
      });
    }
  }

  /**
   * Applies complete Locker Room wardrobe customization (real built-in hair, hair color,
   * realistic Christmas Santa hat, soft-shell protective headgear, face slot, top style,
   * bottom+socks style, right-thigh pants number, shoes, gloves, original/custom uniform palette,
   * and 0–99 dynamic numbering) live!
   */
  applyLook(look: PlayerLook): void {
    const outfit = OUTFIT_PRESETS[look.outfit % OUTFIT_PRESETS.length] ?? OUTFIT_PRESETS[0];
    const hairOptions = hairStylesForGender(this.gender);
    const hairOpt = hairOptions[look.hairStyle % hairOptions.length] ?? hairOptions[0];
    const hairColor = HAIR_COLORS[look.hairColor % HAIR_COLORS.length] ?? HAIR_COLORS[0];
    const faceOptions = rosterFacesForGender(this.gender);
    const faceOpt = faceOptions[(look.face ?? 0) % faceOptions.length] ?? faceOptions[0];
    const headgearIdx = (look.headgear ?? 0) % HEADGEAR_STYLES.length;
    const shoeOpt = SHOE_STYLES[look.shoeStyle % SHOE_STYLES.length] ?? SHOE_STYLES[0];
    const gloveOpt = GLOVE_STYLES[look.gloveStyle % GLOVE_STYLES.length] ?? GLOVE_STYLES[0];

    // 1. Toggle real wardrobe geometry parts (open-top protective headband preserves hairstyle; only Santa Hat hides hair)
    const effectiveHairMesh = hairOpt.santaHat && headgearIdx === 0 ? undefined : hairOpt.mesh;
    this.applyPartVisibility(look.topStyle, look.bottomStyle, gloveOpt.visible, effectiveHairMesh);

    const attachmentKey = headgearIdx || hairOpt.santaHat || 0;
    if (attachmentKey !== this.headAttachmentKey) {
      this.headAttachmentKey = attachmentKey;
      const previous = this.hatGroup ?? this.headgearGroup;
      if (previous) {
        previous.removeFromParent();
        disposeAttachmentGroup(previous);
      }
      this.hatGroup = typeof attachmentKey === 'string' ? buildRealisticSantaHat(hairOpt.santaHat!, this.gender) : undefined;
      this.headgearGroup = headgearIdx ? buildSoftHeadgear(headgearIdx, this.gender) : undefined;
      const attachment = this.hatGroup ?? this.headgearGroup;
      if (attachment && this.head) {
        attachment.traverse(node => {
          if (node instanceof Mesh) {
            node.frustumCulled = false;
            node.userData.headAttachment = true;
          }
        });
        this.head.add(attachment);
      }
    }

    // 3. Build dynamic 0-99 jersey front/back textures (no numbers on pants/tights!)
    for (const tex of this.dynamicTextures) disposeTextureSafe(tex);
    this.dynamicTextures = [];
    const frontTex = createJerseyNumberTexture(outfit, look.number, false, this.asset.uniformImages, this.gender);
    const backTex = createJerseyNumberTexture(outfit, look.number, true, this.asset.uniformImages, this.gender);
    const pantsTex=(outfit.kind==='ref_green'||outfit.kind==='ref_wolves')?createPantsNumberTexture(outfit,look.number,this.asset.uniformImages,false):undefined;
    this.dynamicTextures.push(frontTex, backTex);
    if(pantsTex)this.dynamicTextures.push(pantsTex);
    const shoeRow=equipmentRow(shoeOpt.id),gloveRow=equipmentRow(gloveOpt.id);
    const shoeTex=shoeRow!==undefined&&this.asset.uniformImages?.equipmentShoes?atlasTexture(this.asset.uniformImages.equipmentShoes,shoeRow,4):undefined;
    const gloveTex=gloveRow!==undefined&&this.asset.uniformImages?.equipmentGloves?atlasTexture(this.asset.uniformImages.equipmentGloves,gloveRow,5):undefined;
    if(shoeTex)this.dynamicTextures.push(shoeTex);if(gloveTex)this.dynamicTextures.push(gloveTex);
    const faceImg = faceOpt.textureUrl ? this.asset.uniformImages?.rosterFaces?.[faceOpt.id] : undefined;
    let faceTex: Texture | undefined;
    if (faceImg) {
      faceTex = new Texture(faceImg);
      faceTex.flipY = false;
      faceTex.colorSpace = SRGBColorSpace;
      faceTex.needsUpdate = true;
      this.dynamicTextures.push(faceTex);
    }

    // 4. Apply materials across wardrobe parts without mutating face skin or losing original baked textures
    const visited = new Set<Material>();
    this.model.traverse((n) => {
      if (!(n instanceof Mesh) || n.name.startsWith('__outline_') || n.userData.headAttachment) return;
      if(shoeTex && /^WD_Shoe[LR]/.test(n.name))prepareEquipmentUv(n,'shoe');
      if(gloveTex && /^WD_Gloves/.test(n.name))prepareEquipmentUv(n,'glove');
      const mats = Array.isArray(n.material) ? n.material : [n.material];
      for (const m of mats) {
        if (!(m instanceof MeshStandardMaterial) || visited.has(m)) continue;
        visited.add(m);
        const orig = this.materialOriginals.get(m);

        if (m.name === 'WD_JerseyFront') {
          m.map = frontTex;
          m.color.set(0xffffff);
          m.needsUpdate = true;
        } else if (m.name === 'WD_JerseyBack') {
          m.map = backTex;
          m.color.set(0xffffff);
          m.needsUpdate = true;
        } else if (m.name.startsWith('WD_Pants') || n.name === 'WD_Pants' || n.name === 'WD_Shorts' || n.name === 'WD_Tights') {
          m.map = n.name==='WD_Tights'?null:pantsTex??null;
          m.color.set(m.map?0xffffff:outfit.pants);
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
          if(shoeTex){prepareEquipmentUv(n,'shoe');m.map=shoeTex;m.color.set(0xffffff);}
          else if (shoeOpt.tint) {
            m.map = null;
            m.color.set(shoeOpt.tint);
          } else if (orig) {
            m.map = orig.map;
            m.color.copy(orig.color);
          }
          m.needsUpdate = true;
        } else if (n.name === 'WD_Gloves' || m.name.includes('Gloves')) {
          if(gloveTex){prepareEquipmentUv(n,'glove');m.map=gloveTex;m.color.set(0xffffff);}
          else if (gloveOpt.tint) {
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

  setFocus(enabled: boolean, time = 0): void {
    const uniforms = (this.ring.material as ShaderMaterial).uniforms;
    uniforms.isTarget.value = enabled ? 1 : 0;
    uniforms.ringTime.value = time;
  }

  setSecondary(enabled: boolean): void {
    this.flags.enabled = enabled;
    this.cloth.enabled = enabled;
  }

  /** Applies an interpolated Codex ReplayActor snapshot directly without running live physics/springs. */
  applyReplayPose(sample: ReplayActor): void {
    this.restoreProceduralRig();
    this.flags.enabled = false;
    this.cloth.enabled = false;
    this.setFlagSides(sample.leftFlag, sample.rightFlag);
    const kind = sample.motion as MotionKind;
    const action = this.actions.get(kind) ?? this.actions.get('idle');
    if (action) {
      if (this.currentAction !== action) {
        this.mixer.stopAllAction();
        action.reset().setEffectiveWeight(1).setEffectiveTimeScale(0).play();
        this.currentAction = action;
        this.current = kind;
      }
      action.time = Math.max(0, sample.animationTime);
      action.setEffectiveTimeScale(0);
    }
    this.model.position.set(0, 0, 0);
    this.mixer.update(0);
    this.root.position.set(sample.position.x, sample.position.y, sample.position.z);
    this.root.quaternion.set(sample.rotation.x, sample.rotation.y, sample.rotation.z, sample.rotation.w);
    this.root.updateMatrixWorld(true);
  }

  private readFeet(): void {
    this.h.setFromMatrixPosition(this.hips.matrixWorld);
    this.l.setFromMatrixPosition(this.left.matrixWorld).sub(this.h);
    this.r.setFromMatrixPosition(this.right.matrixWorld).sub(this.h);
    this.feet[0] = this.l.x;
    this.feet[1] = this.l.y;
    this.feet[2] = this.l.z;
    this.feet[3] = this.r.x;
    this.feet[4] = this.r.y;
    this.feet[5] = this.r.z;
  }

  private switchTo(name: MotionKind, time?: number, fadeOverride?: number): void {
    const next = this.actions.get(name);
    if (!next) return;
    const prevSlot = this.current ? MOTION_LIBRARY[this.current] : undefined;
    const nextSlot = MOTION_LIBRARY[name];
    let startTime = time ?? 0;

    if (time === undefined && this.currentAction && prevSlot?.phaseSyncGroup && prevSlot.phaseSyncGroup === nextSlot?.phaseSyncGroup) {
      const srcDur = Math.max(0.01, this.currentAction.getClip().duration);
      const dstDur = next.getClip().duration;
      startTime = ((this.currentAction.time % srcDur) / srcDur) * dstDur;
    }

    next.reset().setEffectiveWeight(1).setEffectiveTimeScale(1);
    next.time = startTime;
    next.play();
    const fade = fadeOverride ?? nextSlot?.fadeIn ?? 0.1;
    if (this.currentAction && this.currentAction !== next) this.currentAction.crossFadeTo(next, fade, false);
    this.currentAction = next;
    this.current = name;
  }

  private updateUpperLayer(p: PlayerState): boolean {
    const visual = p.visual;
    const useMask = !p.action && Boolean(visual && p.speed > 1.0 && this.upperActions.has(visual.kind));
    if (useMask && visual) {
      const upper = this.upperActions.get(visual.kind)!;
      if (this.activeUpper !== upper || this.activeUpperSerial !== visual.serial) {
        this.activeUpper?.fadeOut(0.06);
        upper.reset().setEffectiveWeight(0.94).setEffectiveTimeScale(0).play();
        this.activeUpper = upper;
        this.activeUpperSerial = visual.serial;
      }
      upper.time = Math.max(0, visual.elapsed);
      return true;
    }
    if (this.activeUpper) {
      this.activeUpper.fadeOut(0.08);
      this.activeUpper = undefined;
      this.activeUpperSerial = -1;
    }
    return false;
  }

  private restoreProceduralRig(): void {
    if (this.headAdjusted) this.head?.quaternion.copy(this.animatedHead);
    if (this.spineAdjusted) this.spine?.quaternion.copy(this.animatedSpine);
    this.headAdjusted = this.spineAdjusted = false;
  }

  /** Layer 2 Procedural Rig Polish (44047200 §5.3 + FF receiver_head_look.gd) */
  private applyProceduralRig(p: PlayerState, dt: number): void {
    const blend = 1 - Math.exp(-dt * PROCEDURAL_RIG.smoothRate);
    // Never twist/bank upper-body spine while playing authored QB/pass/action visuals!
    const isQbOrPassVisual =
      Boolean(p.visual) &&
      (p.visual!.kind.startsWith('qb_') || p.visual!.kind.includes('pass'));
    if (isQbOrPassVisual) {
      this.smoothBank = 0;
      this.smoothPitch = 0;
    }
    const activeLocomotion = !p.action && !p.visual && p.speed > 0.4;

    const targetBank = activeLocomotion
      ? clamp(-p.yawRate * p.speed * PROCEDURAL_RIG.bankGain, -PROCEDURAL_RIG.maxBankRad, PROCEDURAL_RIG.maxBankRad)
      : 0;
    const targetPitch = activeLocomotion
      ? p.movementPhase === 'braking'
        ? PROCEDURAL_RIG.maxBrakePitchRad
        : p.movementPhase === 'accelerating'
          ? PROCEDURAL_RIG.maxDrivePitchRad * clamp(p.longitudinalAccel / 7.5, 0.25, 1)
          : 0.05 * clamp(p.speed / 5.4, 0, 1)
      : 0;
    this.smoothBank += (targetBank - this.smoothBank) * blend;
    this.smoothPitch += (targetPitch - this.smoothPitch) * blend;

    if (this.spine && (Math.abs(this.smoothBank) > 0.002 || Math.abs(this.smoothPitch) > 0.002)) {
      this.animatedSpine.copy(this.spine.quaternion);
      this.spineAdjusted = true;
      this.procQuat.setFromAxisAngle(this.axisZ, this.smoothBank);
      this.spine.quaternion.multiply(this.procQuat);
      this.procQuat.setFromAxisAngle(this.axisX, this.smoothPitch);
      this.spine.quaternion.multiply(this.procQuat);
    }

    let targetHeadYaw = 0;
    if (p.visual?.kind === 'celebrate') this.smoothHeadYaw = 0;
    if (p.lookTarget && !p.action && !isQbOrPassVisual && p.visual?.kind !== 'celebrate') {
      const dx = p.lookTarget.x - p.position.x;
      const dz = p.lookTarget.z - p.position.z;
      if (dx * dx + dz * dz > 0.25) {
        const worldAim = Math.atan2(dx, dz);
        targetHeadYaw = clamp(angleDelta(p.yaw, worldAim), -PROCEDURAL_RIG.maxHeadLookYaw, PROCEDURAL_RIG.maxHeadLookYaw);
      }
    }
    this.smoothHeadYaw += (targetHeadYaw - this.smoothHeadYaw) * blend;
    if (this.head && Math.abs(this.smoothHeadYaw) > 0.003) {
      this.animatedHead.copy(this.head.quaternion);
      this.headAdjusted = true;
      this.procQuat.setFromAxisAngle(this.axisY, this.smoothHeadYaw);
      this.head.quaternion.multiply(this.procQuat);
    }
  }

  addPreviewClip(clip: AnimationClip): void {
    const name = clip.name as MotionKind;
    if (this.actions.has(name)) return;
    const action = this.mixer.clipAction(clip).setLoop(LoopRepeat, Infinity);
    this.actions.set(name, action);
  }

  /** Direct preview update for the locker-room character stage. */
  updatePreview(dt: number, yaw: number, previewClip: MotionKind = 'idle', repeat = false): void {
    this.restoreProceduralRig();
    const desired = this.actions.has(previewClip) ? previewClip : 'idle';
    if (this.current !== desired) this.switchTo(desired, 0);
    if (repeat && this.currentAction?.paused) this.currentAction.reset().play();
    this.currentAction?.setEffectiveTimeScale(0.95);
    this.flags.prepare();
    this.cloth.prepare();
    this.model.position.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.mixer.update(dt);
    this.root.updateMatrixWorld(true);
    let lowest = Infinity;
    for (const sole of this.soles)
      for (const index of sole.indices) {
        sole.mesh.getVertexPosition(index, this.supportPoint);
        sole.mesh.localToWorld(this.supportPoint);
        lowest = Math.min(lowest, this.supportPoint.y);
      }
    this.model.position.y = Number.isFinite(lowest) ? Math.max(0, -lowest) : 0;
    this.root.rotation.set(0, yaw, 0);
    this.root.updateMatrixWorld(true);
    this.cloth.step(dt);
    this.flags.step(dt);
  }

  /** Once per visible frame; rule catch-up never evaluates this full skeleton. */
  update(p: PlayerState, dt: number, x = p.position.x, z = p.position.z, yaw = p.yaw, actionTime = p.action?.elapsed, quarterback = false): void {
    this.restoreProceduralRig();
    const maskedUpper = this.updateUpperLayer(p);
    const leavingPocketPose = this.current?.startsWith('qb_') && p.speed > 0.05;
    const qbRunning = quarterback && (p.speed > 0.35 || leavingPocketPose
      || (p.speed >= 0.25 && (this.current === 'jog' || this.current === 'run')));
    const pocketPose = p.visual?.kind === 'qb_snap' || p.visual?.kind === 'qb_signal' || p.visual?.kind === 'qb_motion';
    const fullAction = p.action ?? (!maskedUpper && !(qbRunning && pocketPose) ? p.visual : undefined);
    const resolvedTime = actionTime ?? fullAction?.elapsed;
    this.searchClock -= dt;

    if (fullAction) {
      if (this.current !== fullAction.kind || !this.actionWasActive || this.lastActionId !== fullAction.serial) {
        this.switchTo(fullAction.kind, Math.max(0, resolvedTime ?? fullAction.elapsed));
        this.lastActionId = fullAction.serial;
      }
      this.actionWasActive = true;
    } else if (qbRunning || (p.recoveryChase && p.speed > 0.35)) {
      const kind = p.recoveryChase || p.speed >= 3.5 ? 'run' : 'jog';
      if (this.current !== kind) this.switchTo(kind, undefined, 0.10);
      this.actionWasActive = false;
    } else if (quarterback && p.speed < 0.25) {
      if (this.current !== 'idle') this.switchTo('idle', undefined, 0.10);
      this.actionWasActive = false;
    } else if (
      p.defenseBackpedal ||
      (p.role === 'rusher' && p.speed > 0.2 && p.velocity.x * Math.sin(p.yaw) + p.velocity.z * Math.cos(p.yaw) < -0.2 * p.speed)
    ) {
      if (this.current !== 'backpedal') this.switchTo('backpedal');
      this.actionWasActive = false;
    } else if (p.role === 'rusher' && (p.speed < 0.2 || (p.speed < 2.8 && p.movementPhase === 'accelerating'))) {
      const next:MotionKind=p.speed<0.2?'rusher_ready':'rusher_accel';
      if(this.current!==next)this.switchTo(this.actions.has(next) ? next : p.speed < 0.2 ? 'idle' : 'run');
      this.actionWasActive=false;
    } else if (p.motion === 'wr_stance' || p.motion === 'cb_stance' || p.motion === 'snap') {
      if (this.current !== p.motion) this.switchTo(p.motion, p.motion === 'snap' ? 0.02 : undefined);
      this.actionWasActive = false;
    } else if (
      this.searchClock <= 0 ||
      this.actionWasActive ||
      !this.current ||
      this.current === 'backpedal' ||
      this.current === 'rusher_ready' ||
      this.current === 'rusher_accel' ||
      this.current === 'wr_stance' ||
      this.current === 'cb_stance' ||
      this.current === 'snap' ||
      ((p.movementPhase === 'idle' || p.movementPhase === 'pivoting') && this.current !== 'idle')
    ) {
      this.searchClock = 0.1;
      const row = matchDatabase(this.asset.database, p.speed, p.turn, this.feet, this.velocity, this.current),
        o = row * FEATURE_STRIDE;
      const best = this.asset.database.index.clips[this.asset.database.features[o]];
      if (best.name !== this.current || this.actionWasActive) {
        const slot = MOTION_LIBRARY[best.name];
        const useSync = slot?.phaseSyncGroup && this.current && MOTION_LIBRARY[this.current]?.phaseSyncGroup === slot.phaseSyncGroup;
        this.switchTo(best.name, useSync ? undefined : this.asset.database.features[o + 1]);
      }
      this.actionWasActive = false;
    }

    if (this.currentAction && !fullAction) {
      if (this.current === 'snap') {
        this.currentAction.time = 0.02;
        this.currentAction.setEffectiveTimeScale(0);
      } else {
        const refSpeed = this.current ? MOTION_LIBRARY[this.current]?.refSpeed ?? 0 : 0;
        const animationAdjustment=GAMEPLAY_V21.normalAnimation/GAMEPLAY_V21.normalRun;
        const speedBoost = this.current === 'backpedal' ? 1.32 : this.current === 'run' || this.current === 'jog' ? 1.15 : 1;
        this.currentAction.setEffectiveTimeScale(refSpeed ? clamp((p.speed / refSpeed) * speedBoost * animationAdjustment, 0.18, 1.55) : 1);
      }
    }
    if (fullAction && this.currentAction) {
      this.currentAction.time = Math.min(this.currentAction.getClip().duration,Math.max(0, resolvedTime ?? fullAction.elapsed)*(skillTuning(fullAction.kind)?.animation??1));
      this.currentAction.setEffectiveTimeScale(0);
    }

    this.flags.prepare();
    this.cloth.prepare();
    this.model.position.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.mixer.update(dt);
    this.applyProceduralRig(p, dt);
    this.root.updateMatrixWorld(true);
    this.readFeet();
    for (let i = 0; i < 6; i++) this.velocity[i] = (this.feet[i] - this.lastFeet[i]) / Math.max(dt, 0.001);
    this.lastFeet.set(this.feet);
    let lowest = Infinity;
    for (const sole of this.soles)
      for (const index of sole.indices) {
        sole.mesh.getVertexPosition(index, this.supportPoint);
        sole.mesh.localToWorld(this.supportPoint);
        lowest = Math.min(lowest, this.supportPoint.y);
      }
    this.model.position.y = Number.isFinite(lowest) ? Math.max(0, 0.048 - lowest) : 0;
    this.root.position.set(x, 0, z);
    this.root.rotation.set(0, yaw, 0);
    this.root.updateMatrixWorld(true);
    this.cloth.step(dt);
    this.flags.step(dt);
  }

  grip(out: Vector3, mode: 'normal' | 'two' | 'one' | 'left' = 'normal'): Vector3 {
    if (!this.hand) return out.copy(this.root.position).add(this.gripOther.set(0, 1.1, 0));
    if (mode === 'left' && this.otherHand) return this.otherHand.getWorldPosition(out);
    this.hand.getWorldPosition(out);
    if (this.otherHand && mode !== 'normal') {
      this.otherHand.getWorldPosition(this.gripOther);
      if (mode === 'two') out.lerp(this.gripOther, 0.5);
      else if (this.gripOther.y > out.y) out.copy(this.gripOther);
    }
    return out;
  }

  headPosition(out: Vector3): Vector3 {
    this.head?.getWorldPosition(out);
    out.y += 0.72;
    return out;
  }

  setShadows(enabled: boolean): void {
    this.model.traverse((n) => {
      if (n instanceof Mesh && !n.name.startsWith('__outline_')) n.castShadow = enabled;
    });
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.model.traverse(n=>{if(n instanceof Mesh&&n.userData.equipmentUv)n.geometry.dispose();});
    if (this.hatGroup) {
      this.hatGroup.removeFromParent();
      disposeAttachmentGroup(this.hatGroup);
      this.hatGroup = undefined;
    }
    if (this.headgearGroup) {
      this.headgearGroup.removeFromParent();
      disposeAttachmentGroup(this.headgearGroup);
      this.headgearGroup = undefined;
    }
    for (const tex of this.dynamicTextures) disposeTextureSafe(tex);
    this.dynamicTextures = [];
    for (const hull of this.outlineMeshes) hull.removeFromParent();
    this.outlineMeshes = [];
    this.outlineByPart.clear();
    this.wardrobeNodes.clear();
    this.outlineMaterial.dispose();
    this.root.removeFromParent();
    for (const m of [this.ring]) {
      m.geometry.dispose();
      (m.material as Material).dispose();
    }
    for (const material of this.ownedMaterials.values()) material.dispose();
    this.materialOriginals.clear();
    for (const skeleton of this.skeletons) skeleton.dispose();
  }
}
