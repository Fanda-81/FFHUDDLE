/**
 * Dual-Precision Character Asset Manager (Round 2 Architecture)
 *
 * Guarantees:
 * 1. Single shared decode of `/models/characters/animations.glb`.
 * 2. Field Mode loads the shared animation GLB and Field models within 5 MB.
 * 3. Locker Room / OOTD & Highlight Replay lazily load `player-*-hq.glb` on demand.
 * 4. Strict VRAM release for unused HQ templates when leaving Locker Room or ending replay.
 * 5. Shared pure `applyPlayerAppearance()` keeps Field and HQ looks 100% synced.
 */

import type { AnimationClip, Object3D } from 'three';
import { createGLTFLoader } from '../render/gltf_loader';
import { disposeTree } from '../render/resources';
import { createDatabase, type MotionDatabase, type MotionIndex } from '../motion/database';
import type { ClipSpec, MotionManifest } from '../contracts';
import { foamPitClipSpec, isFoamPitMotion } from '../contracts/foam_pit';
import {
  loadOriginalUniformImages,
  preloadSoftHeadgearAssets,
  type OriginalUniformImages,
  type PlayerGender,
  type PlayerLook,
} from '../render/wardrobe';
import { mobileDevice } from '../app/mobile_quality';
import { isBannedMotionClip } from '../logic/receiving';

export { applyPlayerAppearance, ALL_HAIR_MESHES, canonicalWardrobePart, type AppearanceState } from './applyPlayerAppearance';

export type CharacterLod = 'field' | 'hq';

export const CHARACTER_ASSET_URLS = {
  animations: '/models/characters/animations.glb',
  field: {
    male: '/models/characters/player-male-field.glb',
    female: '/models/characters/player-female-field.glb',
  },
  hq: {
    male: '/models/characters/player-male-hq.glb',
    female: '/models/characters/player-female-hq.glb',
  },
} as const;

export interface CharacterBundle {
  model: Object3D;
  clips: AnimationClip[];
  femaleModel?: Object3D;
  femaleClips?: AnimationClip[];
  uniformImages?: OriginalUniformImages;
  manifest: MotionManifest;
  database: MotionDatabase;
  lod?: CharacterLod;
}

export interface CharacterAssetStats {
  animationsLoaded: boolean;
  animationClipCount: number;
  fieldLoaded: { male: boolean; female: boolean };
  hqLoaded: { male: boolean; female: boolean };
  hqLoadCount: number;
  hqReleaseCount: number;
}

async function fetchWithTimeoutRetry(url: string, timeoutMs = 22000, retries = 1): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = ctrl ? setTimeout(() => ctrl.abort(new Error('资源请求超时')), timeoutMs) : undefined;
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (res.ok) return res;
      lastErr = new Error(`HTTP ${res.status}: ${url}`);
    } catch (err) {
      lastErr = err;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  throw lastErr ?? new Error('资源载入失败: ' + url);
}

async function digestSha256(bytes: ArrayBuffer): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) => n.toString(16).padStart(2, '0')).join('');
}

export class CharacterAssetManager {
  private sharedClipsPromise?: Promise<{ maleClips: AnimationClip[]; femaleClips: AnimationClip[]; manifest: MotionManifest }>;
  private sharedClips?: { maleClips: AnimationClip[]; femaleClips: AnimationClip[]; manifest: MotionManifest };

  private databasePromise?: Promise<MotionDatabase>;
  private database?: MotionDatabase;
  private coreManifestBytes?: Promise<ArrayBuffer>;

  private fieldModels: Partial<Record<PlayerGender, Object3D>> = {};
  private fieldPromises: Partial<Record<PlayerGender, Promise<Object3D>>> = {};

  private hqModels: Partial<Record<PlayerGender, Object3D>> = {};
  private hqPromises: Partial<Record<PlayerGender, Promise<Object3D>>> = {};
  private hqConsumers = new Set<string>();

  private hqLoadCount = 0;
  private hqReleaseCount = 0;

  private loadCoreManifestBytes(): Promise<ArrayBuffer> {
    this.coreManifestBytes ??= fetchWithTimeoutRetry('/assets/motion.json').then((response) => response.arrayBuffer()).catch((error) => {
      this.coreManifestBytes = undefined;
      throw error;
    });
    return this.coreManifestBytes;
  }

  /** Loads the shared animation GLB once for both character tiers and genders. */
  async loadSharedAnimations(progress?: (text: string, percent?: number) => void): Promise<{
    maleClips: AnimationClip[];
    femaleClips: AnimationClip[];
    manifest: MotionManifest;
  }> {
    if (this.sharedClips) return this.sharedClips;
    if (this.sharedClipsPromise) return this.sharedClipsPromise;

    this.sharedClipsPromise = (async () => {
      const loader = createGLTFLoader();
      progress?.('正在解码共享骨骼动画库…', 20);

      const [animGltf, coreBytes, supplemental] = await Promise.all([
        loader.loadAsync(CHARACTER_ASSET_URLS.animations),
        this.loadCoreManifestBytes(),
        fetchWithTimeoutRetry('/models/characters/supplemental-motion.json').then((r) => r.json() as Promise<ClipSpec[]>),
      ]);
      const coreManifest: MotionManifest = JSON.parse(new TextDecoder().decode(coreBytes));

      // Animation-only GLB holds an empty skeleton root; dispose any dummy nodes after extracting AnimationClip[]
      const baseClips = animGltf.animations.slice();
      disposeTree(animGltf.scene);

      const manifest: MotionManifest = {
        ...coreManifest,
        clips: [...coreManifest.clips, ...supplemental],
      };
      for (const clip of baseClips) {
        if (isFoamPitMotion(clip.name)) manifest.clips.push(foamPitClipSpec(clip.name, clip.duration));
      }
      const duck = manifest.clips.find((spec) => spec.name === 'duck');
      const duckClip = baseClips.find((clip) => clip.name === 'duck');
      if (duck && duckClip) duck.length = duckClip.duration;

      // Replace legacy `catch` with verified `front_catch` (same as original runtime contract)
      const forward = supplemental.find((c) => c.name === 'front_catch');
      if (forward) {
        const catchSpec = manifest.clips.find((c) => c.name === 'catch');
        if (catchSpec) Object.assign(catchSpec, forward, { name: 'catch' });
        const srcClip = baseClips.find((c) => c.name === 'front_catch');
        if (srcClip) {
          const at = baseClips.findIndex((c) => c.name === 'catch');
          const replacement = srcClip.clone();
          replacement.name = 'catch';
          if (at >= 0) baseClips[at] = replacement;
        }
      }

      const filterAllowed = <T extends { name: string }>(arr: T[]): T[] =>
        arr.filter((c) => !isBannedMotionClip(c.name));
      const cleanBase = filterAllowed(baseClips);
      const maleClips = cleanBase.filter((clip) => !clip.name.endsWith('__female'));
      const femaleByName = new Map(cleanBase.filter((clip) => clip.name.endsWith('__female')).map((clip) => {
        const name = clip.name.slice(0, -'__female'.length);
        return [name, clip.clone()] as const;
      }));
      for (const [name, clip] of femaleByName) clip.name = name;
      const femaleClips = maleClips.map((clip) => femaleByName.get(clip.name) ?? clip);
      manifest.clips = filterAllowed(manifest.clips);

      this.sharedClips = { maleClips, femaleClips, manifest };
      return this.sharedClips;
    })();

    try {
      return await this.sharedClipsPromise;
    } catch (err) {
      this.sharedClipsPromise = undefined;
      throw err;
    }
  }

  /** Loads locomotion motion-matching database (`motion-index.json` + `motion-features.bin`). */
  async loadMotionDatabase(): Promise<MotionDatabase> {
    if (this.database) return this.database;
    if (this.databasePromise) return this.databasePromise;

    this.databasePromise = (async () => {
      const [manifestBuf, indexRes, featRes] = await Promise.all([
        this.loadCoreManifestBytes(),
        fetchWithTimeoutRetry('/assets/motion-index.json'),
        fetchWithTimeoutRetry('/assets/motion-features.bin'),
      ]);
      const [indexBuf, featuresBuf] = await Promise.all([
        indexRes.arrayBuffer(),
        featRes.arrayBuffer(),
      ]);
      const index: MotionIndex = JSON.parse(new TextDecoder().decode(indexBuf));
      const [mHash, fHash] = await Promise.all([digestSha256(manifestBuf), digestSha256(featuresBuf)]);
      if ((mHash !== null && mHash !== index.manifestSha256) || (fHash !== null && fHash !== index.featuresSha256)) {
        throw new Error('动作索引与特征缓存不一致，请清理缓存后重试');
      }
      this.database = createDatabase(index, featuresBuf);
      return this.database;
    })();

    try {
      return await this.databasePromise;
    } catch (err) {
      this.databasePromise = undefined;
      throw err;
    }
  }

  /** Loads Field low-poly model template (0 animations embedded; shared geometry/textures for 10 clones). */
  async loadFieldModel(gender: PlayerGender): Promise<Object3D> {
    const cached = this.fieldModels[gender];
    if (cached) return cached;
    const inflight = this.fieldPromises[gender];
    if (inflight) return inflight;

    const p = createGLTFLoader()
      .loadAsync(CHARACTER_ASSET_URLS.field[gender])
      .then((gltf) => {
        this.fieldModels[gender] = gltf.scene;
        return gltf.scene;
      });
    this.fieldPromises[gender] = p;
    try {
      return await p;
    } catch (err) {
      delete this.fieldPromises[gender];
      throw err;
    }
  }

  /**
   * First-screen Field Mode bundle loader:
   * Loads shared animation and Field meshes. Match metadata is fetched separately.
   * Strictly NEVER preloads HQ models!
   */
  async loadFieldActorAsset(
    progress: (text: string, percent?: number) => void,
    looks?: readonly PlayerLook[],
  ): Promise<CharacterBundle> {
    progress('正在载入轻量化球场角色与共享动画…', 16);
    const needsFemale = !looks || looks.some((l) => l.gender === 'female');

    const [animBundle, database, maleModel, femaleModel, uniformImages] = await Promise.all([
      this.loadSharedAnimations(progress),
      this.loadMotionDatabase(),
      this.loadFieldModel('male'),
      needsFemale ? this.loadFieldModel('female') : Promise.resolve(undefined),
      loadOriginalUniformImages(looks, 'field'),
      !looks || looks.some((l) => l.headgear > 0) ? preloadSoftHeadgearAssets() : Promise.resolve(),
    ]);

    progress('球场双轨角色就绪…', 52);

    return {
      model: maleModel,
      clips: animBundle.maleClips,
      femaleModel,
      femaleClips: animBundle.femaleClips,
      uniformImages,
      manifest: animBundle.manifest,
      database,
      lod: 'field',
    };
  }

  /**
   * Lazy on-demand loader for High-Poly models (Locker Room / OOTD / Highlight Replay).
   * Registers an active consumer token so VRAM release knows when HQ templates are idle.
   */
  async loadHighPolyModel(gender: PlayerGender, consumerId = 'default'): Promise<Object3D> {
    this.hqConsumers.add(consumerId);
    const cached = this.hqModels[gender];
    if (cached) return cached;
    const inflight = this.hqPromises[gender];
    if (inflight) return inflight;

    const p = createGLTFLoader()
      .loadAsync(CHARACTER_ASSET_URLS.hq[gender])
      .then((gltf) => {
        this.hqModels[gender] = gltf.scene;
        this.hqLoadCount++;
        return gltf.scene;
      });
    this.hqPromises[gender] = p;
    try {
      return await p;
    } catch (err) {
      delete this.hqPromises[gender];
      throw err;
    }
  }

  /** Returns cached HQ model synchronously if already loaded (never triggers network). */
  getCachedHighPolyModel(gender: PlayerGender): Object3D | undefined {
    return this.hqModels[gender];
  }

  /**
   * Unregisters an HQ consumer (e.g. closing Locker Room or finishing Highlight Replay).
   * Releases GPU geometries/textures of idle HQ templates on mobile or when `forceRelease` is set.
   */
  releaseHighPolyConsumer(consumerId: string, forceRelease = false): boolean {
    this.hqConsumers.delete(consumerId);
    if (this.hqConsumers.size > 0) return false;
    if (!forceRelease && !mobileDevice()) return false;
    return this.disposeHighPolyTemplates();
  }

  /** Immediately disposes cached HQ template scenes (only safe when zero HQ ActorViews are alive). */
  disposeHighPolyTemplates(): boolean {
    if (this.hqConsumers.size > 0) return false;
    let released = false;
    for (const gender of ['male', 'female'] as const) {
      const scene = this.hqModels[gender];
      if (scene) {
        disposeTree(scene);
        delete this.hqModels[gender];
        delete this.hqPromises[gender];
        released = true;
      }
    }
    if (released) this.hqReleaseCount++;
    return released;
  }

  getStats(): CharacterAssetStats {
    return {
      animationsLoaded: Boolean(this.sharedClips),
      animationClipCount: this.sharedClips?.maleClips.length ?? 0,
      fieldLoaded: {
        male: Boolean(this.fieldModels.male),
        female: Boolean(this.fieldModels.female),
      },
      hqLoaded: {
        male: Boolean(this.hqModels.male),
        female: Boolean(this.hqModels.female),
      },
      hqLoadCount: this.hqLoadCount,
      hqReleaseCount: this.hqReleaseCount,
    };
  }

  disposeAll(): void {
    this.hqConsumers.clear();
    this.disposeHighPolyTemplates();
    for (const gender of ['male', 'female'] as const) {
      const scene = this.fieldModels[gender];
      if (scene) {
        disposeTree(scene);
        delete this.fieldModels[gender];
        delete this.fieldPromises[gender];
      }
    }
    this.sharedClips = undefined;
    this.sharedClipsPromise = undefined;
    this.database = undefined;
    this.databasePromise = undefined;
  }
}

export const characterAssetManager = new CharacterAssetManager();
