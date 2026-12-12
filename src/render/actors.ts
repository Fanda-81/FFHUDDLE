import {skillTuning,GAMEPLAY_V21} from '../core/gameplay_v21';
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  BackSide,
  Bone,
  CircleGeometry,
  Color,
  Euler,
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
  Texture,
  TorusGeometry,
  Vector3,
} from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { MotionKind, MotionManifest } from '../contracts';
import { FOAM_PIT_MOTIONS, FOAM_PIT_TIMING, isFoamPitMotion } from '../contracts/foam_pit';
import type { ReplayActor } from '../logic';
import { isBannedMotionClip, sanitizeMotionClip } from '../logic/receiving';
import { angleDelta, clamp, type PlayerState } from '../core/simulation';
import { FEATURE_STRIDE, matchDatabase, type MotionDatabase } from '../motion/database';
import { createUpperBodyClip, MOTION_LIBRARY, PROCEDURAL_RIG } from '../motion/library';
import { deduplicateSkeletons } from './resources';
import { FlagSprings } from './flag_springs';
import { ClothSprings } from './cloth_springs';
import { GroundedCenterSnap } from './grounded_center_snap';
import type { FlagActorKinematics } from '../physics/FlagRibbonSim';
import {
  ALL_HAIR_MESHES,
  applyPlayerAppearance,
  canonicalWardrobePart,
  characterAssetManager,
  type CharacterLod,
} from '../assets/CharacterAssetManager';
import {
  disposeAttachmentGroup,
  disposeTextureSafe,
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
  lod?: CharacterLod;
}

export async function loadActorAsset(progress: (text: string, percent?: number) => void, looks?:readonly PlayerLook[]): Promise<ActorAsset> {
  return characterAssetManager.loadFieldActorAsset(progress, looks);
}

/** Crisp inverted-hull ink outline material sharing the actor's skinning matrices (zero emissive glow). */
function createOutlineMaterial(thickness = 0.0085): MeshLambertMaterial {
  const mat = new MeshLambertMaterial({
    color: 0x000000,
    emissive: 0x000000,
    emissiveIntensity: 0,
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

/**
 * Clips that legitimately leave the ground (jump catches, jump blocks, dives, hops, flip celebrations).
 * Every clip NOT in this set is strictly grounded with lowest sole pinned at groundY on every frame.
 */
export const AIRBORNE_CLIPS = new Set<string>([
  ...FOAM_PIT_MOTIONS,
  'jump_catch',
  'catch_jump_alt',
  'catch_jump_open',
  'one_hand',
  'catch_one_left',
  'rusher_block',
  'rusher_block_mirror',
  'hop_right',
  'dive',
  'catch_dive_left',
  'catch_dive_right',
  'godot_FB_08d1874c40',
  'godot_BlueJumpMiss',
  'godot_Celebration06',
]);

/** Target apex vertical clearance (meters above ground) for jump clips so outstretched hands meet 2.1-2.4m lob apex. */
export const JUMP_PEAK_TARGET: Readonly<Record<string, number>> = {
  jump_catch: 0.54,
  catch_jump_alt: 0.54,
  catch_jump_open: 0.52,
  one_hand: 0.44,
  catch_one_left: 0.44,
  rusher_block: 0.46,
  rusher_block_mirror: 0.46,
  hop_right: 0.30,
  godot_BlueJumpMiss: 0.56,
};

export type BallSocketPose = 'NONE' | 'CARRY_TUCK' | 'QB_READY' | 'CATCH_HOLD';

export interface BallSocketTransform {
  readonly pos: readonly [number, number, number];
  readonly rot: readonly [number, number, number];
}

/**
 * Calibrated local offsets/rotations for `BallSocket` parented directly to `mixamorig_RightHand`
 * (RightHand local +Y = wrist->fingers, +Z = palm inward normal, +X = thumb side; football long axis = +Z, length = 28.5cm).
 * Shared identically by Field low-poly and HQ high-poly skeletons.
 */
export const BALL_SOCKET_PRESETS: Readonly<Record<Exclude<BallSocketPose, 'NONE'>, BallSocketTransform>> = {
  CARRY_TUCK: {
    pos: [0.022, 0.054, 0.100],
    rot: [-Math.PI / 2 + 0.56, 0.12, 0.0],
  },
  QB_READY: {
    pos: [0.026, 0.092, 0.098],
    rot: [-0.32, 0.25, 0.14],
  },
  CATCH_HOLD: {
    pos: [0.016, 0.084, 0.108],
    rot: [-Math.PI / 2 + 0.34, 0.14, 0.10],
  },
};

/** Calibrated athletic right-arm rib-side ball-tuck local bone quaternions (verified zero torso/wrist/thigh clipping). */
const CARRY_ARM_Q = new Quaternion().setFromEuler(new Euler(0.38, 0.34, -0.28, 'XYZ'));
const CARRY_FOREARM_Q = new Quaternion().setFromEuler(new Euler(0.18, 0.18, -1.52, 'XYZ'));
const CARRY_HAND_Q = new Quaternion().setFromEuler(new Euler(-0.18, 0.12, 0.06, 'XYZ'));
const CARRY_LOCOMOTION_CLIPS = new Set<string>(['run', 'jog', 'idle', 'backpedal']);

interface AirborneStats {
  startY?: number;
  minY: number;
  maxY: number;
  peakU: number;
}

/** Shared per-skeleton airborne sole bounds so live AnimationMixer crossfades are NEVER mutated during gameplay. */
const SHARED_AIRBORNE_STATS = new WeakMap<Object3D, Map<string, AirborneStats>>();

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
  private rightArm?: Bone;
  private rightForeArm?: Bone;
  readonly ballSocket = new Object3D();
  private ballPose: BallSocketPose = 'NONE';
  private catchHoldTimer = 0;
  private carryArmBlend = 0;
  private readonly animatedRightArm = new Quaternion();
  private readonly animatedRightForeArm = new Quaternion();
  private readonly animatedRightHand = new Quaternion();
  private rightArmAdjusted = false;
  private readonly socketScratchA = new Vector3();
  private readonly socketScratchB = new Vector3();
  private readonly socketScratchFwd = new Vector3();
  private readonly socketScratchQuatA = new Quaternion();
  private readonly socketScratchQuatB = new Quaternion();
  private readonly socketScratchEuler = new Euler();
  private gripOther = new Vector3();
  private head?: Bone;
  private spine?: Bone;
  private ring: Mesh;
  private blobShadow: Mesh;
  private hips: Bone;
  private left: Bone;
  private right: Bone;
  private leftUpLeg?: Bone;
  private leftLeg?: Bone;
  private rightUpLeg?: Bone;
  private rightLeg?: Bone;
  readonly flagSocketL = new Object3D();
  readonly flagSocketR = new Object3D();
  private fallbackBeltMesh?: Mesh;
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
  private outlineEnabled = false;
  private outlineMaterial: MeshLambertMaterial;
  private readonly rimUniformColor: Color;
  private hatGroup?: Group;
  private headgearGroup?: Group;
  private headAttachmentKey: number | string = 0;
  private lastLook?: PlayerLook;
  readonly lod: CharacterLod;
  private soles: { mesh: SkinnedMesh; indices: readonly number[] }[] = [];
  private readonly diveSupports: { bone: Bone; padding: number }[] = [];
  private readonly snapIk = new GroundedCenterSnap();
  private readonly snapLegs: [Bone, Bone, Bone][] = [];
  private readonly snapArms: [Bone, Bone, Bone][] = [];
  private readonly snapCenter = new Vector3();
  private readonly snapHand = new Vector3();
  private readonly snapSide = new Vector3();
  private foamSlide = 0;
  private airborneStats: Map<string, AirborneStats>;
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
    _rimHex?: number,
    overrideModel?: Object3D,
    lod?: CharacterLod,
  ) {
    this.gender = gender === 'female' && (overrideModel || asset.femaleModel) ? 'female' : 'male';
    this.lod = lod ?? (overrideModel ? 'hq' : asset.lod ?? 'field');
    const srcModel = overrideModel ?? (this.gender === 'female' && asset.femaleModel ? asset.femaleModel : asset.model);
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

    // Clean native PBR character materials (all Fresnel rim glow & surface emissive completely removed!)
    this.rimUniformColor = new Color(0x000000);
    const materialFor = (source: Material) => {
      let result = this.ownedMaterials.get(source);
      if (result) return result;
      result = source.clone();
      if (result instanceof MeshStandardMaterial) {
        result.emissive.setHex(0x000000);
        result.emissiveIntensity = 0;
        this.materialOriginals.set(result, { map: result.map, color: result.color.clone() });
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
        if (/^WD_Shoe[LR]$/.test(n.name)) {
          const support = this.gender === 'male' ? asset.database.index.soles.find((s) => s.mesh === n.name) : undefined;
          const vCount = n.geometry.getAttribute('position').count;
          if (support && support.vertexCount === vCount && support.indices.every((i) => i >= 0 && i < vCount)) {
            this.soles.push({ mesh: n, indices: support.indices });
          } else {
            // Dynamic sole support for simplified Field low-poly shoes & female shoes
            this.soles.push({ mesh: n, indices: computeDynamicSoleIndices(n) });
          }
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
      hull.visible = false;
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
    this.rightArm = findOptional(['RightArm']);
    this.rightForeArm = findOptional(['RightForeArm']);
    this.head = find('Head');
    this.spine = findOptional(['Spine2', 'Spine1', 'Spine']);
    this.hips = find('Hips');
    this.left = find('LeftFoot');
    this.right = find('RightFoot');
    this.leftUpLeg = findOptional(['LeftUpLeg']);
    this.leftLeg = findOptional(['LeftLeg']);
    this.rightUpLeg = findOptional(['RightUpLeg']);
    this.rightLeg = findOptional(['RightLeg']);

    // Permanent 3D waist flag sockets under Hips (identical on Field low-poly & HQ high-poly skeletons!)
    this.flagSocketL.name = 'FlagSocket_L';
    this.flagSocketR.name = 'FlagSocket_R';
    if (this.gender === 'female') {
      this.flagSocketL.position.set(0.190, 0.043, -0.006);
      this.flagSocketR.position.set(-0.190, 0.043, -0.006);
    } else {
      this.flagSocketL.position.set(0.180, 0.044, 0.0);
      this.flagSocketR.position.set(-0.180, 0.044, 0.0);
    }
    this.hips.add(this.flagSocketL, this.flagSocketR);
    // Keep existing skinned WD_Belt visible; only build lightweight fallback waist ring if absent (zero double belts!)
    if (!this.wardrobeNodes.has('WD_Belt')) {
      const beltGeo = new TorusGeometry(this.gender === 'female' ? 0.165 : 0.172, 0.014, 6, 20);
      const beltMat = new MeshStandardMaterial({ color: 0x161822, roughness: 0.78, metalness: 0.08 });
      const beltMesh = new Mesh(beltGeo, beltMat);
      beltMesh.name = 'FF_FallbackBelt';
      beltMesh.rotation.x = Math.PI / 2;
      beltMesh.position.set(0, 0.044, 0);
      beltMesh.castShadow = false;
      this.hips.add(beltMesh);
      this.fallbackBeltMesh = beltMesh;
    } else {
      this.setPartVisible('WD_Belt', true);
    }

    this.ballSocket.name = 'BallSocket';
    this.hand.add(this.ballSocket);
    this.applyBallSocketLocal('CARRY_TUCK');
    if (this.soles.length !== 2) throw new Error('缺少离线鞋底支撑');
    for (const side of ['Left', 'Right']) {
      const leg: [Bone, Bone, Bone] = [find(side + 'UpLeg'), find(side + 'Leg'), find(side + 'Foot')];
      const arm: [Bone, Bone, Bone] = [find(side + 'Arm'), find(side + 'ForeArm'), find(side + 'Hand')];
      this.snapLegs.push(leg);
      this.snapArms.push(arm);
      this.snapIk.register(leg);
      this.snapIk.register(arm);
    }
    for (const [names, padding] of [
      [['Head'], .19], [['Hips', 'Spine', 'Spine1', 'Spine2'], .16],
      [['LeftLeg', 'RightLeg', 'LeftUpLeg', 'RightUpLeg'], .11],
      [['LeftHand', 'RightHand', 'LeftForeArm', 'RightForeArm'], .065],
    ] as const) {
      for (const name of names) {
        const bone = findOptional([name]);
        if (bone) this.diveSupports.push({ bone, padding });
      }
    }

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

    // Firm grounded blob shadow under feet to eliminate any floating sensation on bright turf
    this.blobShadow = new Mesh(
      new CircleGeometry(0.56, 24),
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        vertexShader: `
          varying vec2 vPt;
          void main() {
            vPt = position.xy;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vPt;
          void main() {
            float r = length(vPt) / 0.56;
            float a = smoothstep(1.0, 0.12, r);
            a = a * a * 0.56;
            if (a < 0.01) discard;
            gl_FragColor = vec4(0.03, 0.04, 0.07, a);
          }
        `,
      }),
    );
    this.blobShadow.rotation.x = -Math.PI / 2;
    this.blobShadow.position.y = 0.064;
    this.blobShadow.renderOrder = -2;
    this.root.add(this.blobShadow);

    let sharedAirborne = SHARED_AIRBORNE_STATS.get(srcModel);
    if (!sharedAirborne) {
      sharedAirborne = new Map<string, AirborneStats>();
      SHARED_AIRBORNE_STATS.set(srcModel, sharedAirborne);
    }
    this.airborneStats = sharedAirborne;
    this.precomputeAirborneClips();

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
    // Task 5: Permanently exclude `reveal_1` (Tai Chi) for ALL genders — 0% probability everywhere!
    const candidates: MotionKind[] =
      this.gender === 'female' ? ['reveal_2', 'reveal_3', 'reveal_4'] : ['reveal_2', 'reveal_3'];
    const found = candidates.filter((c) => !isBannedMotionClip(c) && this.actions.has(c));
    return found.length ? found : ['idle'];
  }

  get clip(): string {
    return this.current ?? 'idle';
  }
  get clipTime(): number {
    return this.currentAction?.time ?? 0;
  }

  reset(): void {
    this.foamSlide = 0;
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
    this.ballPose = 'NONE';
    this.catchHoldTimer = 0;
    this.carryArmBlend = 0;
    this.velocity.fill(0);
    this.flags.reset();
    this.cloth.reset();
  }

  setOutline(_enabled: boolean): void {
    // Player silhouette outlines/glow disabled for clean native PBR character rendering
    this.outlineEnabled = false;
    for (const hulls of this.outlineByPart.values()) {
      for (const hull of hulls) hull.visible = false;
    }
  }

  setRingVisible(visible: boolean): void {
    this.ring.visible = visible;
    this.blobShadow.visible = visible;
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

  /** Returns a shallow copy of the most recently applied look for HQ actor swapping. */
  get currentLook(): PlayerLook | undefined {
    return this.lastLook ? { ...this.lastLook } : undefined;
  }

  /** Lightweight read of active animation clip state (zero allocation when called into pre-allocated buffers). */
  get clipTimeScale(): number {
    return this.currentAction?.getEffectiveTimeScale() ?? 1;
  }

  /**
   * Applies complete wardrobe customization via the single shared `applyPlayerAppearance` pure function
   * so Field low-poly models, Locker Room HQ models, and Highlight Replay HQ actors stay 100% synced.
   */
  applyLook(look: PlayerLook): void {
    this.lastLook = { ...look };
    const state = {
      gender: this.gender,
      head: this.head,
      wardrobeNodes: this.wardrobeNodes,
      outlineByPart: this.outlineByPart,
      outlineEnabled: this.outlineEnabled,
      materialOriginals: this.materialOriginals,
      dynamicTextures: this.dynamicTextures,
      hatGroup: this.hatGroup,
      headgearGroup: this.headgearGroup,
      headAttachmentKey: this.headAttachmentKey,
      uniformImages: this.asset.uniformImages,
    };
    applyPlayerAppearance(this.model, look, state);
    this.hatGroup = state.hatGroup;
    this.headgearGroup = state.headgearGroup;
    this.headAttachmentKey = state.headAttachmentKey;
  }

  /** Current active ball holding posture (also sampled by HighlightRecorder). */
  get currentBallPose(): BallSocketPose {
    return this.ballPose;
  }

  /** Sets the carrier's ball holding posture. Entering CATCH_HOLD smoothly blends into CARRY_TUCK over 0.15s. */
  setBallPose(pose: BallSocketPose, instant = false): void {
    if (pose === 'CATCH_HOLD' && this.ballPose !== 'CATCH_HOLD') {
      this.catchHoldTimer = 0.15;
    } else if (pose === 'NONE') {
      this.catchHoldTimer = 0;
    }
    this.ballPose = pose;
    if (instant) {
      this.carryArmBlend = pose === 'CARRY_TUCK' ? 1 : 0;
      if (pose !== 'NONE') this.applyBallSocketLocal(pose);
    }
  }

  private applyBallSocketLocal(pose: Exclude<BallSocketPose, 'NONE'>, blendToCarry = 0): void {
    const genderScale = this.gender === 'female' ? 0.85 : 1.0;
    const base = BALL_SOCKET_PRESETS[pose];
    if (blendToCarry <= 0.001 || pose === 'CARRY_TUCK') {
      this.ballSocket.position.set(base.pos[0], base.pos[1] * genderScale, base.pos[2]);
      this.ballSocket.rotation.set(base.rot[0], base.rot[1], base.rot[2], 'XYZ');
      return;
    }
    const carry = BALL_SOCKET_PRESETS.CARRY_TUCK;
    const k = clamp(blendToCarry, 0, 1);
    this.ballSocket.position.set(
      base.pos[0] + (carry.pos[0] - base.pos[0]) * k,
      (base.pos[1] + (carry.pos[1] - base.pos[1]) * k) * genderScale,
      base.pos[2] + (carry.pos[2] - base.pos[2]) * k,
    );
    this.socketScratchEuler.set(base.rot[0], base.rot[1], base.rot[2], 'XYZ');
    this.socketScratchQuatA.setFromEuler(this.socketScratchEuler);
    this.socketScratchEuler.set(carry.rot[0], carry.rot[1], carry.rot[2], 'XYZ');
    this.socketScratchQuatB.setFromEuler(this.socketScratchEuler);
    this.ballSocket.quaternion.copy(this.socketScratchQuatA).slerp(this.socketScratchQuatB, k);
  }

  /**
   * Samples the calibrated world position & orientation of `BallSocket` under `mixamorig_RightHand`.
   * Guarantees zero palm/wrist/forearm/chest penetration across Field low-poly and HQ high-poly skeletons.
   */
  sampleBallSocket(outPos: Vector3, outQuat: Quaternion, poseOverride?: BallSocketPose, twoHanded = false): boolean {
    const pose = poseOverride ?? this.ballPose;
    if (!this.hand || pose === 'NONE') return false;

    const blendToCarry = pose === 'CATCH_HOLD' && this.catchHoldTimer < 0.15 ? 1 - this.catchHoldTimer / 0.15 : 0;
    this.applyBallSocketLocal(pose, blendToCarry);
    this.ballSocket.updateWorldMatrix(true, false);
    this.ballSocket.getWorldPosition(outPos);
    this.ballSocket.getWorldQuaternion(outQuat);

    // During two-hand catch cradle / duck step, softly pull ball toward the midpoint of both palms
    // and enforce forward chest clearance so the ball NEVER clips into the ribcage or chest!
    if ((pose === 'CATCH_HOLD' || twoHanded) && this.otherHand) {
      const twoHandWeight = twoHanded ? 0.45 : 0.42 * (1 - blendToCarry);
      if (twoHandWeight > 0.02) {
        this.otherHand.getWorldPosition(this.socketScratchA);
        this.hand.getWorldPosition(this.socketScratchB);
        this.socketScratchA.lerp(this.socketScratchB, 0.5);
        // Push midpoint slightly forward along actor facing so it sits in front of the chest
        this.socketScratchFwd.set(Math.sin(this.root.rotation.y), 0.04, Math.cos(this.root.rotation.y)).normalize();
        this.socketScratchA.addScaledVector(this.socketScratchFwd, 0.105);
        outPos.lerp(this.socketScratchA, twoHandWeight);
      }
    }

    // Chest clearance guard (especially during interceptions / tight catches)
    if (this.spine && (pose === 'CATCH_HOLD' || pose === 'QB_READY')) {
      this.spine.getWorldPosition(this.socketScratchB);
      this.socketScratchFwd.set(Math.sin(this.root.rotation.y), 0, Math.cos(this.root.rotation.y));
      const relX = outPos.x - this.socketScratchB.x;
      const relZ = outPos.z - this.socketScratchB.z;
      const fwdDot = relX * this.socketScratchFwd.x + relZ * this.socketScratchFwd.z;
      const minChestFwd = pose === 'CATCH_HOLD' ? 0.24 : 0.20;
      if (fwdDot < minChestFwd && Math.abs(outPos.y - this.socketScratchB.y) < 0.45) {
        const push = minChestFwd - fwdDot;
        outPos.x += this.socketScratchFwd.x * push;
        outPos.z += this.socketScratchFwd.z * push;
      }
    }
    return true;
  }

  /**
   * Deterministic pose evaluation for Highlight Replay HQ actors:
   * locks exact clipName + clipTime + world transform + Carry Arm Pose Override + grounding.
   */
  applyHighlightPose(
    x: number,
    y: number,
    z: number,
    yaw: number,
    clipName: string,
    clipTime: number,
    timeScale = 1,
    ballPose: BallSocketPose = 'NONE',
  ): void {
    this.restoreProceduralRig();
    this.ballPose = ballPose;
    const kind = clipName as MotionKind;
    const action = this.actions.get(kind) ?? this.actions.get('idle');
    if (action) {
      if (isFoamPitMotion(kind)) {
        action.setLoop(LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      if (this.currentAction !== action) {
        this.mixer.stopAllAction();
        action.reset().setEffectiveWeight(1).setEffectiveTimeScale(timeScale).play();
        this.currentAction = action;
        this.current = kind;
      }
      action.enabled = true;
      action.setEffectiveWeight(1);
      action.setEffectiveTimeScale(0);
      const dur = Math.max(0.01, action.getClip().duration);
      action.time = action.loop === LoopRepeat ? ((clipTime % dur) + dur) % dur : clamp(clipTime, 0, dur);
    }
    this.flags.prepare();
    this.cloth.prepare();
    this.model.position.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.mixer.update(0);
    const shouldOverrideArm = ballPose === 'CARRY_TUCK' && CARRY_LOCOMOTION_CLIPS.has(clipName);
    this.applyCarryArmOverride(1 / 60, shouldOverrideArm, true);
    this.root.updateMatrixWorld(true);
    const lowest = this.sampleLowestSoleY();
    this.model.position.y = this.computeGroundingY(isFoamPitMotion(this.current) ? 0 : .048, lowest);
    this.root.position.set(x, y, z);
    this.root.rotation.set(0, yaw, 0);
    this.root.updateMatrixWorld(true);
    this.cloth.step(1 / 60);
    this.flags.step(1 / 60);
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

  /** Disabled: all player surface Fresnel/rim glow effects are removed per clean PBR art direction. */
  setRimBoost(_multiplier: number): void {
    this.rimUniformColor.setHex(0x000000);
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
    const safeName = sanitizeMotionClip(name, name.includes('catch') ? 'front_catch' : 'idle');
    const next = this.actions.get(safeName) ?? (safeName === 'front_catch' ? this.actions.get('catch') : undefined);
    if (!next) return;
    const prevSlot = this.current ? MOTION_LIBRARY[this.current] : undefined;
    const nextSlot = MOTION_LIBRARY[safeName];
    let startTime = time ?? 0;

    if (time === undefined && this.currentAction && prevSlot?.phaseSyncGroup && prevSlot.phaseSyncGroup === nextSlot?.phaseSyncGroup) {
      const srcDur = Math.max(0.01, this.currentAction.getClip().duration);
      const dstDur = next.getClip().duration;
      startTime = ((this.currentAction.time % srcDur) / srcDur) * dstDur;
    }

    if (safeName === 'duck' || safeName === 'godot_FB_8b9b03dfa0' || isFoamPitMotion(safeName)) {
      next.setLoop(LoopOnce, 1);
      next.clampWhenFinished = true;
    }
    next.reset().setEffectiveWeight(1).setEffectiveTimeScale(1);
    next.time = startTime;
    next.play();
    const fade = fadeOverride ?? nextSlot?.fadeIn ?? 0.1;
    if (this.currentAction && this.currentAction !== next) this.currentAction.crossFadeTo(next, fade, false);
    this.currentAction = next;
    this.current = safeName;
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
    this.snapIk.restore();
    if (this.headAdjusted) this.head?.quaternion.copy(this.animatedHead);
    if (this.spineAdjusted) this.spine?.quaternion.copy(this.animatedSpine);
    if (this.rightArmAdjusted) {
      this.rightArm?.quaternion.copy(this.animatedRightArm);
      this.rightForeArm?.quaternion.copy(this.animatedRightForeArm);
      this.hand?.quaternion.copy(this.animatedRightHand);
    }
    this.headAdjusted = this.spineAdjusted = this.rightArmAdjusted = false;
  }

  /**
   * Carry Arm Pose Override: runs AFTER `mixer.update()` whenever a ball carrier runs with `CARRY_TUCK`,
   * keeping the right arm smoothly tucked beside the ribcage so running arm-swing NEVER swings the football
   * through the thigh, torso, or wrist (left arm continues natural running swing!).
   */
  private applyCarryArmOverride(dt: number, active: boolean, instant = false): void {
    if (!this.rightArm || !this.rightForeArm || !this.hand) return;
    if (instant) {
      this.carryArmBlend = active ? 1 : 0;
    } else {
      const rate = active ? dt / 0.12 : dt / 0.10;
      this.carryArmBlend = active ? Math.min(1, this.carryArmBlend + rate) : Math.max(0, this.carryArmBlend - rate);
    }
    if (this.carryArmBlend <= 0.005) return;

    this.animatedRightArm.copy(this.rightArm.quaternion);
    this.animatedRightForeArm.copy(this.rightForeArm.quaternion);
    this.animatedRightHand.copy(this.hand.quaternion);
    this.rightArmAdjusted = true;

    const k = this.carryArmBlend * this.carryArmBlend * (3 - 2 * this.carryArmBlend);
    this.rightArm.quaternion.slerp(CARRY_ARM_Q, 0.94 * k);
    this.rightForeArm.quaternion.slerp(CARRY_FOREARM_Q, 0.96 * k);
    this.hand.quaternion.slerp(CARRY_HAND_Q, 0.90 * k);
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

    const hipSwivelRad = activeLocomotion ? clamp((p.hipSwivel ?? 0) * 0.16, -0.18, 0.18) : 0;
    if (this.spine && (Math.abs(this.smoothBank) > 0.002 || Math.abs(this.smoothPitch) > 0.002 || Math.abs(hipSwivelRad) > 0.003)) {
      this.animatedSpine.copy(this.spine.quaternion);
      this.spineAdjusted = true;
      this.procQuat.setFromAxisAngle(this.axisZ, this.smoothBank + hipSwivelRad * 0.45);
      this.spine.quaternion.multiply(this.procQuat);
      this.procQuat.setFromAxisAngle(this.axisX, this.smoothPitch);
      this.spine.quaternion.multiply(this.procQuat);
      if (Math.abs(hipSwivelRad) > 0.003) {
        this.procQuat.setFromAxisAngle(this.axisY, -hipSwivelRad);
        this.spine.quaternion.multiply(this.procQuat);
      }
    }

    let targetHeadYaw = 0;
    const isCeleb = p.visual?.kind === 'celebrate' || p.visual?.kind?.startsWith('godot_Celebration') || isFoamPitMotion(p.visual?.kind);
    if (isCeleb) this.smoothHeadYaw = 0;
    if (p.lookTarget && !p.action && !isQbOrPassVisual && !isCeleb) {
      const dx = p.lookTarget.x - p.position.x;
      const dz = p.lookTarget.z - p.position.z;
      if (dx * dx + dz * dz > 0.25) {
        const worldAim = Math.atan2(dx, dz);
        targetHeadYaw = clamp(angleDelta(p.yaw, worldAim), -PROCEDURAL_RIG.maxHeadLookYaw, PROCEDURAL_RIG.maxHeadLookYaw);
      }
    }
    this.smoothHeadYaw += (targetHeadYaw - this.smoothHeadYaw) * blend;
    if (this.spine && targetHeadYaw && p.lookbackUntil > 0 && !isCeleb) {
      if (!this.spineAdjusted) this.animatedSpine.copy(this.spine.quaternion);
      this.spineAdjusted = true;
      this.procQuat.setFromAxisAngle(this.axisY, this.smoothHeadYaw * .42);
      this.spine.quaternion.multiply(this.procQuat);
    }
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
    if (AIRBORNE_CLIPS.has(name) && !this.airborneStats.has(name)) {
      this.measureAirborneClipIsolated(name, clip);
    }
    const action = this.mixer.clipAction(clip).setLoop(LoopRepeat, Infinity);
    this.actions.set(name, action);
  }

  private sampleSoleY(sole: (typeof this.soles)[number]): number {
    let lowest = Infinity;
    for (const index of sole.indices) {
      sole.mesh.getVertexPosition(index, this.supportPoint);
      sole.mesh.localToWorld(this.supportPoint);
      if (this.supportPoint.y < lowest) lowest = this.supportPoint.y;
    }
    return lowest;
  }

  private sampleLowestSoleY(): number {
    for (const skel of this.skeletons) skel.update();
    return Math.min(this.sampleSoleY(this.soles[0]), this.sampleSoleY(this.soles[1]));
  }

  private plantCenter(weight: number, targetGroundY = 0): void {
    this.model.position.y -= .28 * weight;
    this.root.updateMatrixWorld(true);
    for (let pass = 0; pass < 2; pass++) {
      for (const skel of this.skeletons) skel.update();
      for (const sole of this.soles) {
        const leg = this.snapLegs[sole.mesh.name.endsWith('L') ? 0 : 1];
        const deltaY = targetGroundY - this.sampleSoleY(sole);
        if (pass === 0 || Math.abs(deltaY) > .003) {
          this.snapIk.plant(leg, deltaY, weight);
        }
      }
      this.root.updateMatrixWorld(true);
    }
    const lowestAfterIk = this.sampleLowestSoleY();
    if (Number.isFinite(lowestAfterIk) && lowestAfterIk < targetGroundY) {
      this.model.position.y += targetGroundY - lowestAfterIk;
      this.root.updateMatrixWorld(true);
    }
    this.snapArms[0][0].getWorldPosition(this.snapSide);
    this.snapArms[1][0].getWorldPosition(this.snapHand);
    this.snapCenter.copy(this.snapHand).lerp(this.snapSide, .5);
    this.snapCenter.y = .01 + .1425 * .951;
    this.snapSide.sub(this.snapHand).setY(0).normalize();
    this.snapIk.reach(this.snapArms[0], this.snapHand.copy(this.snapCenter).addScaledVector(this.snapSide, .061), weight);
    this.snapIk.reach(this.snapArms[1], this.snapHand.copy(this.snapCenter).addScaledVector(this.snapSide, -.061), weight);
  }

  /**
   * Measures sole min/max/peakU using an isolated temporary AnimationMixer so live gameplay
   * crossfades and weights on `this.mixer` are NEVER mutated or cancelled (eliminates T-pose!).
   */
  private measureAirborneClipIsolated(clipName: MotionKind, clip: AnimationClip): void {
    const dur = Math.max(0.05, clip.duration);
    const tmpMixer = new AnimationMixer(this.model);
    const act = tmpMixer.clipAction(clip).reset().setEffectiveWeight(1).setEffectiveTimeScale(0).play();
    this.model.position.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    let minY = Infinity;
    let maxY = -Infinity;
    let peakU = 0.5;
    let startY = 0;
    const samples = 12;
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      act.time = u * dur;
      tmpMixer.update(0);
      this.root.updateMatrixWorld(true);
      const lo = this.sampleLowestSoleY();
      if (i === 0) startY = lo;
      if (lo < minY) minY = lo;
      if (lo > maxY) {
        maxY = lo;
        peakU = u;
      }
    }
    tmpMixer.stopAllAction();
    tmpMixer.uncacheRoot(this.model);

    const spec = this.asset.manifest.clips.find((s) => s.name === clipName);
    if (spec?.event_seconds !== undefined && spec.event_seconds > 0 && spec.event_seconds < dur) {
      peakU = clamp(spec.event_seconds / dur, 0.25, 0.75);
    } else {
      peakU = clamp(peakU, 0.28, 0.72);
    }
    this.airborneStats.set(clipName, {
      startY,
      minY: Number.isFinite(minY) ? minY : 0,
      maxY: Number.isFinite(maxY) ? maxY : 0,
      peakU,
    });
  }

  private precomputeAirborneClips(): void {
    for (const [name, action] of this.actions) {
      if (AIRBORNE_CLIPS.has(name) && !this.airborneStats.has(name)) {
        this.measureAirborneClipIsolated(name, action.getClip());
      }
    }
  }

  /**
   * Pure O(1) grounding calculation (ZERO mixer mutations!):
   * - All non-airborne clips have their lowest shoe sole locked squarely onto groundY (zero floating!).
   * - All airborne jump/dive clips take off cleanly from groundY and jump clips achieve a crisp jump arc.
   */
  private computeGroundingY(groundY: number, lowest: number): number {
    const clip = this.current;
    if (isFoamPitMotion(clip)) {
      const timing = FOAM_PIT_TIMING[clip];
      const t = this.currentAction?.time ?? 0;
      const descent = clamp((t - timing.apex) / (timing.landing - timing.apex), 0, 1);
      const landing = descent * descent * (3 - 2 * descent);
      const clearance = .1 * landing;
      for (const { bone, padding } of this.diveSupports) {
        lowest = Math.min(lowest, bone.getWorldPosition(this.supportPoint).y - padding);
      }
      // Preserve the exported vertical arc and flatten the descending, below-turf tail.
      const startOffset = groundY - (this.airborneStats.get(clip)?.startY ?? 0);
      const settle = groundY + clearance - lowest;
      return Math.max(settle, startOffset + (settle - startOffset) * landing);
    }
    if (!Number.isFinite(lowest)) return 0;
    const clipName = this.current;
    if (!clipName || !AIRBORNE_CLIPS.has(clipName) || !this.currentAction) {
      return groundY - lowest;
    }
    const stats = this.airborneStats.get(clipName);
    if (!stats) return Math.max(0, groundY - lowest);
    const baseOffset = groundY - stats.minY;
    let extraArc = 0;
    const targetPeak = JUMP_PEAK_TARGET[clipName];
    if (targetPeak !== undefined) {
      const nativeLift = Math.max(0, stats.maxY - stats.minY);
      const extraPeak = Math.max(0, targetPeak - nativeLift);
      if (extraPeak > 0.01) {
        const dur = Math.max(0.05, this.currentAction.getClip().duration);
        const u = ((this.currentAction.time % dur) + dur) % dur / dur;
        const halfWin = 0.26;
        const startU = Math.max(0.05, stats.peakU - halfWin);
        const endU = Math.min(0.95, stats.peakU + halfWin);
        if (u > startU && u < endU) {
          const w = (u - startU) / (endU - startU);
          extraArc = extraPeak * Math.pow(Math.sin(Math.PI * w), 1.35);
        }
      }
    }
    return Math.max(groundY - lowest, baseOffset + extraArc);
  }

  /** Direct preview update for the locker-room character stage. */
  updatePreview(dt: number, yaw: number, previewClip: MotionKind = 'idle', repeat = false): void {
    this.restoreProceduralRig();
    const safeClip = sanitizeMotionClip(previewClip, 'idle');
    const desired = this.actions.has(safeClip) ? safeClip : 'idle';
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
    const lowest = this.sampleLowestSoleY();
    this.model.position.y = this.computeGroundingY(0.012, lowest);
    this.root.rotation.set(0, yaw, 0);
    this.root.updateMatrixWorld(true);
    this.cloth.step(dt);
    this.flags.step(dt);
  }

  /** Once per visible frame; rule catch-up never evaluates this full skeleton. */
  update(p: PlayerState, dt: number, x = p.position.x, z = p.position.z, yaw = p.yaw, actionTime = p.action?.elapsed, quarterback = false): void {
    this.restoreProceduralRig();
    const wasDucking = this.current === 'duck' || this.current === 'godot_FB_8b9b03dfa0';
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
        this.switchTo(fullAction.kind, Math.max(0, resolvedTime ?? fullAction.elapsed), fullAction.kind === 'duck' ? .10 : wasDucking ? .12 : undefined);
        this.lastActionId = fullAction.serial;
      }
      this.actionWasActive = true;
    } else if (wasDucking) {
      this.switchTo(p.speed > 3.5 ? 'run' : p.speed > .35 ? 'jog' : 'idle', undefined, .12);
      this.actionWasActive = false;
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
      const mirror = p.position.x < 0;
      const next: MotionKind = p.speed < 0.2
        ? (mirror && this.actions.has('rusher_ready_mirror') ? 'rusher_ready_mirror' : 'rusher_ready')
        : (mirror && this.actions.has('rusher_accel_mirror') ? 'rusher_accel_mirror' : 'rusher_accel');
      if (this.current !== next) this.switchTo(this.actions.has(next) ? next : p.speed < 0.2 ? 'idle' : 'run');
      this.actionWasActive = false;
    } else if (p.motion === 'wr_stance' || p.motion === 'godot_FB_65b60a9a88' || p.motion === 'cb_stance' || p.motion === 'snap' || p.motion === 'snap_stance') {
      const stance: MotionKind = this.actions.has(p.motion) ? p.motion : p.motion === 'godot_FB_65b60a9a88' ? 'wr_stance' : p.motion;
      if (this.current !== stance) this.switchTo(stance, stance === 'snap' ? 0.02 : undefined);
      this.actionWasActive = false;
    } else if (
      this.searchClock <= 0 ||
      this.actionWasActive ||
      !this.current ||
      this.current === 'backpedal' ||
      this.current === 'rusher_ready' ||
      this.current === 'rusher_ready_mirror' ||
      this.current === 'rusher_accel' ||
      this.current === 'rusher_accel_mirror' ||
      this.current === 'wr_stance' ||
      this.current === 'godot_FB_65b60a9a88' ||
      this.current === 'cb_stance' ||
      this.current === 'snap' ||
      this.current === 'snap_stance' ||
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
      if (this.current === 'snap' || this.current === 'snap_stance') {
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
      const isDuckVisual = !p.action && (fullAction.kind === 'duck' || fullAction.kind === 'godot_FB_8b9b03dfa0');
      const animRate = isDuckVisual || isFoamPitMotion(fullAction.kind) ? 1 : (skillTuning(fullAction.kind)?.animation ?? 1);
      const clipDur = this.currentAction.getClip().duration;
      this.currentAction.time = p.foamClamped ? clipDur : Math.min(clipDur, Math.max(0, resolvedTime ?? fullAction.elapsed) * animRate);
      this.currentAction.setEffectiveTimeScale(0);
    }
    // Anti-T-pose invariant: never allow the active action to end up disabled or stuck at weight 0 without a fade-in!
    if (this.currentAction) {
      this.currentAction.enabled = true;
      if (!this.currentAction.isRunning()) this.currentAction.play();
      const fading = Boolean((this.currentAction as unknown as { _weightInterpolant?: unknown })._weightInterpolant);
      if (!fading && this.currentAction.getEffectiveWeight() < 0.99) {
        this.currentAction.setEffectiveWeight(1);
      }
    }

    this.flags.prepare();
    this.cloth.prepare();
    this.model.position.set(0, 0, 0);
    this.root.position.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.mixer.update(dt);
    this.applyProceduralRig(p, dt);
    if (this.ballPose === 'CATCH_HOLD' && this.catchHoldTimer > 0) {
      this.catchHoldTimer = Math.max(0, this.catchHoldTimer - dt);
      if (this.catchHoldTimer === 0) this.ballPose = 'CARRY_TUCK';
    }
    const carryArmActive =
      this.ballPose === 'CARRY_TUCK' &&
      !p.action &&
      !(p as { duck?: boolean }).duck &&
      !fullAction &&
      Boolean(this.current && CARRY_LOCOMOTION_CLIPS.has(this.current));
    this.applyCarryArmOverride(dt, carryArmActive);
    this.root.updateMatrixWorld(true);
    this.readFeet();
    for (let i = 0; i < 6; i++) this.velocity[i] = (this.feet[i] - this.lastFeet[i]) / Math.max(dt, 0.001);
    this.lastFeet.set(this.feet);
    const lowest = this.sampleLowestSoleY();
    const groundedSnapStance = this.current === 'snap_stance';
    const centerPose = groundedSnapStance;
    const targetGroundY = isFoamPitMotion(this.current) || groundedSnapStance ? 0 : 0.048;
    this.model.position.y = this.computeGroundingY(targetGroundY, lowest);
    const vaultY = p.foamVaultY ?? 0;
    let slide = 0;
    if (isFoamPitMotion(this.current) && vaultY <= 0.001) {
      const { landing } = FOAM_PIT_TIMING[this.current];
      const u = clamp(((this.currentAction?.time ?? 0) - landing) / .26, 0, 1);
      slide = .26 * (1 - (1 - u) ** 2);
    }
    this.foamSlide += (slide - this.foamSlide) * (1 - Math.exp(-dt * 18));
    this.model.position.z = vaultY > 0.001 ? 0 : this.foamSlide;
    this.blobShadow.visible = vaultY <= 0.12;
    this.root.position.set(x, vaultY, z);
    this.root.rotation.set(0, yaw, 0);
    this.root.updateMatrixWorld(true);
    if (centerPose) {
      this.plantCenter(1, 0);
    }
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

  /**
   * Standard pre-snap dual-tip contact calibration (Field & HQ, male & female):
   * Football stands upright/slightly tilted with bottom tip touching turf (y ≈ 0.005m)
   * and top tip resting directly against the snap hand palm/fingertips.
   */
  groundCenterSnap(out: Vector3, rotation: Quaternion): void {
    const yaw = this.root.rotation.y;
    const tiltSin = 0.242; // ~14° athletic forward lean
    const tiltCos = Math.sqrt(1 - tiltSin * tiltSin);
    this.socketScratchFwd.set(Math.sin(yaw) * tiltSin, tiltCos, Math.cos(yaw) * tiltSin).normalize();
    rotation.setFromUnitVectors(this.axisZ, this.socketScratchFwd);

    const halfLen = 0.1425;
    const bottomTipY = 0.005;
    if (this.hand) {
      this.hand.getWorldPosition(this.snapHand);
    } else {
      this.snapHand.copy(this.root.position).add(this.socketScratchA.set(Math.sin(yaw) * 0.26, 0.28, Math.cos(yaw) * 0.26));
    }
    // Anchor bottom tip squarely at y = 0.005m beneath the snap hand so top tip rises cleanly to meet the hand
    const topTipY = bottomTipY + halfLen * 2 * this.socketScratchFwd.y;
    const baseX = this.snapHand.x - this.socketScratchFwd.x * halfLen * 2;
    const baseZ = this.snapHand.z - this.socketScratchFwd.z * halfLen * 2;
    this.snapCenter.set(
      baseX + this.socketScratchFwd.x * halfLen,
      bottomTipY + halfLen * this.socketScratchFwd.y,
      baseZ + this.socketScratchFwd.z * halfLen,
    );
    // Pure right-arm reach so snap hand palm/fingertips rest flush on the upper ball tip;
    // if the standing snap clip shoulder is slightly out of arm reach, gently flex knees by the exact deficit (keeping both soles planted).
    const topTip = this.socketScratchA.set(
      baseX + this.socketScratchFwd.x * halfLen * 2,
      topTipY,
      baseZ + this.socketScratchFwd.z * halfLen * 2,
    );
    if (this.snapArms[1]) {
      const [upper, lower, end] = this.snapArms[1];
      const shPos = this.socketScratchB;
      upper.getWorldPosition(shPos);
      const armMaxReach = shPos.distanceTo(lower.getWorldPosition(this.gripOther)) + this.gripOther.distanceTo(end.getWorldPosition(this.snapSide)) - 0.02;
      const distToTop = shPos.distanceTo(topTip);
      if (distToTop > armMaxReach && this.snapLegs.length === 2) {
        const drop = Math.min(0.24, distToTop - armMaxReach + 0.02);
        const beforeGround = this.sampleLowestSoleY();
        this.model.position.y -= drop;
        this.root.updateMatrixWorld(true);
        for (const skel of this.skeletons) skel.update();
        for (const sole of this.soles) {
          const leg = this.snapLegs[sole.mesh.name.endsWith('L') ? 0 : 1];
          this.snapIk.plant(leg, Math.max(0, beforeGround) - this.sampleSoleY(sole), 1);
        }
        this.root.updateMatrixWorld(true);
        const afterLowest = this.sampleLowestSoleY();
        if (Number.isFinite(afterLowest) && afterLowest < 0) {
          this.model.position.y -= afterLowest;
          this.root.updateMatrixWorld(true);
        }
      }
      this.snapIk.reach(this.snapArms[1], topTip, 1);
      this.root.updateMatrixWorld(true);
    }
    if (this.hand) {
      this.ballSocket.position.copy(this.snapCenter);
      this.hand.worldToLocal(this.ballSocket.position);
      this.hand.getWorldQuaternion(this.socketScratchQuatA).invert();
      this.ballSocket.quaternion.copy(this.socketScratchQuatA).multiply(rotation);
      this.ballSocket.getWorldPosition(out);
    } else {
      out.copy(this.snapCenter);
    }
  }

  guideFlagHand(socket: Vector3, weight: number): void {
    if (weight > 0) this.snapIk.reach(this.snapArms[1], socket, weight);
  }

  /** Samples world flag sockets + hips/thigh repulsion bounds into a pre-allocated struct (zero GC, Field & HQ). */
  sampleFlagKinematics(out: FlagActorKinematics, vx = 0, vz = 0, visibleOverride?: boolean): void {
    out.visible = visibleOverride ?? this.root.visible;
    out.facingYaw = this.root.rotation.y;
    out.velocity.set(vx, 0, vz);
    this.flagSocketL.getWorldPosition(out.socketL);
    this.flagSocketR.getWorldPosition(out.socketR);
    this.hips.getWorldPosition(out.hips);
    if (this.leftUpLeg) this.leftUpLeg.getWorldPosition(out.leftUpLeg);
    else out.leftUpLeg.copy(out.hips).add(this.socketScratchA.set(0.09, -0.08, 0));
    if (this.leftLeg) this.leftLeg.getWorldPosition(out.leftLeg);
    else out.leftLeg.copy(out.leftUpLeg).add(this.socketScratchA.set(0, -0.40, 0));
    if (this.rightUpLeg) this.rightUpLeg.getWorldPosition(out.rightUpLeg);
    else out.rightUpLeg.copy(out.hips).add(this.socketScratchA.set(-0.09, -0.08, 0));
    if (this.rightLeg) this.rightLeg.getWorldPosition(out.rightLeg);
    else out.rightLeg.copy(out.rightUpLeg).add(this.socketScratchA.set(0, -0.40, 0));
    if (out.rightHand) {
      if (this.hand) this.hand.getWorldPosition(out.rightHand);
      else out.rightHand.copy(out.hips);
    }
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
    if (this.fallbackBeltMesh) {
      this.fallbackBeltMesh.removeFromParent();
      this.fallbackBeltMesh.geometry.dispose();
      (this.fallbackBeltMesh.material as Material).dispose();
      this.fallbackBeltMesh = undefined;
    }
    for (const m of [this.ring, this.blobShadow]) {
      m.geometry.dispose();
      (m.material as Material).dispose();
    }
    for (const material of this.ownedMaterials.values()) material.dispose();
    this.materialOriginals.clear();
    for (const skeleton of this.skeletons) skeleton.dispose();
  }
}
