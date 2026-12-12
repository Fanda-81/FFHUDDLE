/**
 * High-Poly Highlight Replay Actor Swapper (Round 2 Replay Foundation)
 *
 * Bridges Round 1's `onHighlightEvent` hook and Round 3's anime-style slow-mo close-ups:
 * - Lazily loads `player-male-hq.glb` / `player-female-hq.glb` ONLY for the 1-2 hero actors involved.
 * - Reuses the single shared `animations.glb` clips & pure `applyPlayerAppearance` (`ActorView.applyLook`).
 * - Synchronizes exact `clipName`, `clipTime`, `timeScale`, world position & yaw with zero pose snap.
 * - Restores Field low-poly actors and strictly releases temporary HQ instances & templates on `restoreFieldActors()`.
 */

import type { Scene } from 'three';
import { ActorView, type ActorAsset } from '../render/actors';
import { characterAssetManager } from '../assets/CharacterAssetManager';
import type { PlayerLook } from '../render/wardrobe';
import type { HighlightEvent } from '../core/sim/match_rules';
import type { HighlightFrame } from './HighlightRecorder';

export interface HighlightHookPayload {
  type: HighlightEvent['type'];
  primaryActorId: number;
  secondaryActorId?: number;
  event?: HighlightEvent;
}

export interface SwappedActorEntry {
  actorId: number;
  fieldActor: ActorView;
  hqActor: ActorView;
}

export interface HighlightSwapperContext {
  scene: Scene;
  getAsset: () => ActorAsset | undefined;
  getFieldActors: () => readonly ActorView[];
  getLookForActor: (actorId: number) => PlayerLook | undefined;
}

const MAX_HERO_HQ_ACTORS = 2;
const HQ_CONSUMER_ID = 'highlight-replay-swapper';

export class HighlightActorSwapper {
  private swapped = new Map<number, SwappedActorEntry>();
  private lastEvent?: HighlightHookPayload;
  private swapGeneration = 0;
  private devAutoRestoreTimer?: number;
  private devBadgeEl?: HTMLDivElement;

  constructor(private readonly ctx: HighlightSwapperContext) {}

  get active(): boolean {
    return this.swapped.size > 0;
  }

  get activeActorIds(): number[] {
    return Array.from(this.swapped.keys());
  }

  get lastHighlightEvent(): HighlightHookPayload | undefined {
    return this.lastEvent;
  }

  /** Returns the active HQ actor if swapped, otherwise undefined (caller falls back to Field actor). */
  getSwappedActor(actorId: number): ActorView | undefined {
    return this.swapped.get(actorId)?.hqActor;
  }

  /**
   * Receives Round 1's `onHighlightEvent` notification and caches the hero actor IDs
   * ready for Round 3's anime close-up replay director (or immediate manual/dev swap).
   */
  handleHighlightEvent(ev: HighlightEvent, secondaryActorId?: number): HighlightHookPayload {
    const payload: HighlightHookPayload = {
      type: ev.type,
      primaryActorId: ev.actorIndex,
      secondaryActorId,
      event: ev,
    };
    this.lastEvent = payload;
    return payload;
  }

  /**
   * Lazily loads HQ models for 1-2 hero actors, clones full appearance via `applyPlayerAppearance`,
   * hides the corresponding Field low-poly meshes, and aligns exact animation clip & time.
   */
  async prepareHighPolyReplayActors(
    actorIds: readonly number[],
    frame?: HighlightFrame,
  ): Promise<SwappedActorEntry[]> {
    const asset = this.ctx.getAsset();
    const fieldActors = this.ctx.getFieldActors();
    if (!asset || fieldActors.length === 0) return [];

    // Restore any previous swap cleanly before preparing a new set
    if (this.swapped.size > 0) this.restoreFieldActors();

    const uniqueIds: number[] = [];
    for (const id of actorIds) {
      if (id >= 0 && id < fieldActors.length && !uniqueIds.includes(id)) {
        uniqueIds.push(id);
        if (uniqueIds.length >= MAX_HERO_HQ_ACTORS) break;
      }
    }
    if (uniqueIds.length === 0) return [];

    const gen = ++this.swapGeneration;

    // Only load HQ models for the genders actually needed by the 1-2 hero actors
    const neededGenders = new Set(uniqueIds.map((id) => fieldActors[id].gender));
    const hqModelByGender = new Map<string, Awaited<ReturnType<typeof characterAssetManager.loadHighPolyModel>>>();
    await Promise.all(
      Array.from(neededGenders).map(async (gender) => {
        const model = await characterAssetManager.loadHighPolyModel(gender, HQ_CONSUMER_ID);
        hqModelByGender.set(gender, model);
      }),
    );

    // If restoreFieldActors() or another prepare() happened while awaiting, abort safely
    if (gen !== this.swapGeneration) return [];

    const created: SwappedActorEntry[] = [];
    for (const actorId of uniqueIds) {
      const fieldActor = fieldActors[actorId];
      const hqModel = hqModelByGender.get(fieldActor.gender);
      if (!hqModel) continue;

      const isHome = actorId < 5;
      const hqActor = new ActorView(
        asset,
        isHome ? 0x35e4ff : 0xff5a8a,
        actorId / 10,
        0.0085,
        fieldActor.gender,
        isHome ? 0xd8f6ff : 0xff8c52,
        hqModel,
        'hq',
      );

      // Apply exact synced look (via shared pure `applyPlayerAppearance`)
      const look = this.ctx.getLookForActor(actorId) ?? fieldActor.currentLook;
      if (look) hqActor.applyLook(look);
      else if (!isHome) hqActor.setTeam('away');

      hqActor.setRingVisible(false);
      hqActor.setOutline(true);
      hqActor.setShadows(true);
      hqActor.setSecondary(true);

      // Sync exact initial pose + carry arm ballPose from recorded HighlightFrame or live field actor
      const recorded = frame?.actors[actorId];
      if (recorded) {
        hqActor.applyHighlightPose(
          recorded.x,
          recorded.y,
          recorded.z,
          recorded.yaw,
          recorded.clipName,
          recorded.clipTime,
          recorded.timeScale,
          recorded.ballPose,
        );
      } else {
        hqActor.applyHighlightPose(
          fieldActor.root.position.x,
          fieldActor.root.position.y,
          fieldActor.root.position.z,
          fieldActor.root.rotation.y,
          fieldActor.clip,
          fieldActor.clipTime,
          fieldActor.clipTimeScale,
          fieldActor.currentBallPose,
        );
      }

      fieldActor.root.visible = false;
      this.ctx.scene.add(hqActor.root);

      const entry: SwappedActorEntry = { actorId, fieldActor, hqActor };
      this.swapped.set(actorId, entry);
      created.push(entry);
    }

    return created;
  }

  /** Drives all active HQ replay actors from a recorded `HighlightFrame` (used during replay playback). */
  syncFromFrame(frame: HighlightFrame): void {
    for (const { actorId, hqActor } of this.swapped.values()) {
      const sample = frame.actors[actorId];
      if (!sample) continue;
      hqActor.applyHighlightPose(
        sample.x,
        sample.y,
        sample.z,
        sample.yaw,
        sample.clipName,
        sample.clipTime,
        sample.timeScale,
        sample.ballPose,
      );
    }
  }

  /** Mirrors live field actor animation + Carry Arm BallPose frame-for-frame onto swapped HQ actors. */
  syncWithLiveFieldActors(): void {
    for (const { fieldActor, hqActor } of this.swapped.values()) {
      hqActor.applyHighlightPose(
        fieldActor.root.position.x,
        fieldActor.root.position.y,
        fieldActor.root.position.z,
        fieldActor.root.rotation.y,
        fieldActor.clip,
        fieldActor.clipTime,
        fieldActor.clipTimeScale,
        fieldActor.currentBallPose,
      );
    }
  }

  /** Seamlessly restores Field low-poly actors, disposes HQ instances, and releases HQ GPU templates. */
  restoreFieldActors(): void {
    this.swapGeneration++;
    if (this.devAutoRestoreTimer !== undefined) {
      clearTimeout(this.devAutoRestoreTimer);
      this.devAutoRestoreTimer = undefined;
    }
    this.removeDevBadge();

    for (const { fieldActor, hqActor } of this.swapped.values()) {
      fieldActor.root.visible = true;
      hqActor.root.removeFromParent();
      hqActor.dispose();
    }
    this.swapped.clear();
    characterAssetManager.releaseHighPolyConsumer(HQ_CONSUMER_ID, true);
  }

// @studio-start
  /**
   * Dev-only verification entry (`?testHqSwap=1` or `window.__ffTestHqSwap()`):
   * Swaps 1-2 hero actors to HQ in-place for `durationSeconds` while mirroring live poses,
   * then automatically calls `restoreFieldActors()`.
   */
  async runDevSwapTest(
    actorIds: readonly number[] = [0, 2],
    durationSeconds = 2.0,
    frame?: HighlightFrame,
  ): Promise<{ swappedIds: number[]; activeLods: string[] }> {
    const entries = await this.prepareHighPolyReplayActors(actorIds, frame);
    const swappedIds = entries.map((e) => e.actorId);
    const activeLods = entries.map((e) => e.hqActor.lod);
    if (entries.length > 0) {
      this.showDevBadge(`HQ SWAP CHECK: actors [${swappedIds.join(', ')}] (${durationSeconds.toFixed(1)}s)`);
      this.devAutoRestoreTimer = window.setTimeout(() => {
        this.restoreFieldActors();
      }, Math.max(200, Math.round(durationSeconds * 1000)));
    }
    return { swappedIds, activeLods };
  }

  private showDevBadge(text: string): void {
    if (typeof document === 'undefined') return;
    if (!this.devBadgeEl) {
      const el = document.createElement('div');
      el.id = 'ff-hq-swap-badge';
      el.style.cssText =
        'position:fixed;bottom:52px;left:50%;transform:translateX(-50%);z-index:9999;padding:6px 14px;border-radius:999px;background:rgba(15,12,32,0.88);color:#fde047;border:2px solid #fde047;font:800 12px/1.2 system-ui,sans-serif;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,0.4);';
      document.body.appendChild(el);
      this.devBadgeEl = el;
    }
    this.devBadgeEl.textContent = text;
  }

// @studio-end
  private removeDevBadge(): void {
    this.devBadgeEl?.remove();
    this.devBadgeEl = undefined;
  }

  dispose(): void {
    this.restoreFieldActors();
  }
}
