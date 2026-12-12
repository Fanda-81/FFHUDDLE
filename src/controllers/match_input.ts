import { loadKeys, savedControlMode, saveControlSettings, type KeyBindings } from './pc_controls';
import { mobileDevice } from '../app/mobile_quality';
import type { PlayerIntent } from '../contracts';
import { StickRecognizer, type GestureMeta, type LiveStickDrag, type StickGesture } from './stick_gestures';

/** Single source of truth for PC IME-immune event.code -> slot mappings & overhead keycap badges. */
export const PC_OFFENSE_KEY_TO_SLOT: Readonly<Record<string, number>> = {
  KeyZ: 2, // X (left wide)
  KeyX: 1, // C (center)
  KeyC: 3, // Y (right slot)
  KeyV: 4, // Z (right wide)
};
export const PC_OFFENSE_SLOT_LABEL: Readonly<Record<number, string>> = {
  2: 'Z',
  1: 'X',
  3: 'C',
  4: 'V',
};

/**
 * Resolves a PC offense pass key (`KeyZ/X/C/V`) to the target offensive slot (`0..4`).
 * When QB (slot 0) has handed off / pitched to a second player (`passerSlot` in 1..4),
 * that second player's original key is automatically reassigned to QB (slot 0) so the player can throw back to QB!
 */
export function resolveOffensePassKeyToSlot(code: string, passerSlot: number): number | undefined {
  const baseSlot = PC_OFFENSE_KEY_TO_SLOT[code];
  if (baseSlot === undefined) return undefined;
  if (passerSlot > 0 && baseSlot === passerSlot) return 0;
  return baseSlot;
}

/**
 * Resolves the overhead PC keycap badge (`Z/X/C/V`) for offensive slot `slot` given the current `passerSlot`.
 * When `passerSlot > 0`, slot 0 (original QB) inherits `passerSlot`'s original keycap.
 */
export function resolveOffenseSlotKeyLabel(slot: number, passerSlot: number): string | undefined {
  if (slot === passerSlot) return undefined;
  if (slot === 0 && passerSlot > 0) return PC_OFFENSE_SLOT_LABEL[passerSlot];
  return PC_OFFENSE_SLOT_LABEL[slot];
}

export const PC_DEFENSE_KEY_TO_SLOT: Readonly<Record<string, number>> = {
  Period: 0, // LB (rusher / 杀四)
  KeyZ: 1, // CB1
  KeyX: 3, // SS
  KeyC: 4, // FS
  KeyV: 2, // CB2
};
export const PC_DEFENSE_SLOT_LABEL: Readonly<Record<number, string>> = {
  0: '.',
  1: 'Z',
  3: 'X',
  4: 'C',
  2: 'V',
};


export class MatchInput {
  private abort = new AbortController();
  private keys = new Set<string>();
  private movement = { x: 0, z: 0 };
  private recognizer = new StickRecognizer();
  private keyboard: { gesture: StickGesture; meta?: GestureMeta }[] = [];
  private captures = new Map<number, 'left' | 'right'>();
  private origins = new Map<number, { x: number; y: number }>();
  private baseCenters = new Map<'left' | 'right', { x: number; y: number }>();
  private tap?: { id: number; x: number; y: number; downAt: number };
  private heldTargets = new Map<string, number>();



  private prevKeyVec = { x: 0, z: 0 };
  private pcMode = false;
  readonly touchOnly: boolean;
  bindings = loadKeys();
  onCameraCycle?: () => void;
  onSkillsChanged?: () => void;

  onTap = (x: number, y: number, holdMs = 0) => {
    void x;
    void y;
    void holdMs;
  };
  onPressStart = (x: number, y: number) => {
    void x;
    void y;
  };
  onPressCancel = () => {};
  onReset = () => {};
  /** Optional direct-badge hit test: if a lower-half touch lands directly on an eligible receiver icon, allow pass tap. */
  canPassAt?: (x: number, y: number) => boolean;
  /** PC keyboard callbacks (all bound via event.code, 100% immune to Chinese IME). */
  onTargetKeyDown?: (code: string) => void;
  onTargetKeyUp?: (code: string, holdMs: number) => void;
  onSpaceAction?: () => void;
  onThrowAway?: () => void;
  onTogglePlaybook?: () => void;
  onDirectionCut?: (dir: 'left' | 'right' | 'back') => void;
  onInputModeChange?: (pcMode: boolean) => void;

  get isPcMode(): boolean {
    return this.pcMode;
  }

  constructor(
    private left: HTMLElement,
    private right: HTMLElement,
    canvas: HTMLCanvasElement,
    private readonly embedded = false,
  ) {
    const signal = this.abort.signal;
    this.touchOnly = embedded || mobileDevice();
    this.setPcMode(!this.touchOnly && savedControlMode() === 'keyboard');

    for (const [pad, side] of [
      [left, 'left'],
      [right, 'right'],
    ] as const) {
      // Block native browser pull-down / exit-fullscreen / pull-to-refresh gestures on joysticks!
      for (const touchEv of ['touchstart', 'touchmove'] as const) {
        pad.addEventListener(
          touchEv,
          (ev) => {
            if (ev.cancelable) ev.preventDefault();
          },
          { signal, passive: false },
        );
      }
      pad.addEventListener(
        'pointerdown',
        (e) => {

          if ([...this.captures.values()].includes(side)) return;
          e.preventDefault();
          this.captures.set(e.pointerId, side);
          const r = pad.getBoundingClientRect();
          this.origins.set(e.pointerId, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
          pad.classList.add('stick-active');
          pad.setPointerCapture(e.pointerId);
          if (side === 'right') this.recognizer.start(e.clientX, e.clientY, e.timeStamp);
          this.move(e);
        },
        { signal },
      );
      pad.addEventListener('pointermove', (e) => this.move(e), { signal });
      pad.addEventListener(
        'pointerup',
        (e) => {
          if (this.captures.get(e.pointerId) === 'right') this.recognizer.end(e.clientX, e.clientY, e.timeStamp);
          this.release(e.pointerId);
        },
        { signal },
      );
      for (const name of ['pointercancel', 'lostpointercapture'])
        pad.addEventListener(
          name,
          (e) => {
            const id = (e as PointerEvent).pointerId;
            if (this.captures.get(id) === 'right') this.recognizer.reset();
            this.release(id);
          },
          { signal },
        );
    }

    // Block native pull-down / swipe-exit-fullscreen on game canvas (never intercepts scrollable modals/dialogs)
    for (const touchEv of ['touchstart', 'touchmove'] as const) {
      canvas.addEventListener(
        touchEv,
        (ev) => {
          const t = ev.target as Element | null;
          if (t?.closest('dialog, .pd-backdrop, .locker-side-card, .minigame-overlay')) return;
          if (ev.cancelable) ev.preventDefault();
        },
        { signal, passive: false },
      );
    }
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0) return;

        // PC mode uses pure keyboard (zero mouse pass clicks or virtual floating sticks!)
        if (this.pcMode) return;
        const rect = canvas.getBoundingClientRect();
        const inLowerHalf = rect.height > 0 && e.clientY >= rect.top + rect.height * 0.5;
        if (inLowerHalf && e.pointerType !== 'mouse' && !this.canPassAt?.(e.clientX, e.clientY)) {
          const side: 'left' | 'right' = e.clientX < rect.left + rect.width * 0.5 ? 'left' : 'right';
          if (![...this.captures.values()].includes(side)) {
            e.preventDefault();
            const pad = side === 'left' ? this.left : this.right;
            pad.style.transform = '';
            const pr = pad.getBoundingClientRect();
            const base = { x: pr.x + pr.width / 2, y: pr.y + pr.height / 2 };
            this.baseCenters.set(side, base);
            const margin = Math.max(40, pr.width * 0.42);
            const cx = Math.max(rect.left + margin, Math.min(rect.right - margin, e.clientX));
            const cy = Math.max(rect.top + rect.height * 0.5, Math.min(rect.bottom - margin, e.clientY));
            pad.classList.add('stick-active');
            pad.style.transform = `translate3d(${(cx - base.x).toFixed(1)}px,${(cy - base.y).toFixed(1)}px,0)`;
            this.captures.set(e.pointerId, side);
            this.origins.set(e.pointerId, { x: cx, y: cy });
            canvas.setPointerCapture(e.pointerId);
            if (side === 'right') this.recognizer.start(e.clientX, e.clientY, e.timeStamp);
            this.move(e);
            return;
          }
        }
        if (this.forbidden(e.clientX, e.clientY)) return;
        this.tap = { id: e.pointerId, x: e.clientX, y: e.clientY, downAt: performance.now() };
        canvas.setPointerCapture(e.pointerId);
        this.onPressStart(e.clientX, e.clientY);
      },
      { signal },
    );
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (this.captures.has(e.pointerId)) {
          this.move(e);
          return;
        }
        if (this.tap?.id === e.pointerId && Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y) > 48) {
          this.tap = undefined;
          this.onPressCancel();
        }
      },
      { signal },
    );
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (this.captures.has(e.pointerId)) {
          if (this.captures.get(e.pointerId) === 'right') this.recognizer.end(e.clientX, e.clientY, e.timeStamp);
          this.release(e.pointerId);
          return;
        }
        if (this.tap?.id === e.pointerId && Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y) < 36 && !this.forbidden(e.clientX, e.clientY)) {
          const holdMs = Math.max(0, performance.now() - this.tap.downAt);
          this.onTap(this.tap.x, this.tap.y, holdMs);
        } else if (this.tap?.id === e.pointerId) {
          this.onPressCancel();
        }
        this.tap = undefined;
      },
      { signal },
    );
    for (const name of ['pointercancel', 'lostpointercapture'])
      canvas.addEventListener(
        name,
        (e) => {
          const id = (e as PointerEvent).pointerId;
          if (this.captures.has(id)) {
            if (this.captures.get(id) === 'right') this.recognizer.reset();
            this.release(id);
            return;
          }
          if (this.tap?.id === id) {
            this.tap = undefined;
            this.onPressCancel();
          }
        },
        { signal },
      );

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || this.embedded) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input,textarea,select,.mg-overlay,.locker-overlay,[contenteditable]')) return;
      const k = this.bindings, code = e.code;
      if (code === k.playbook) {
        e.preventDefault();
        if (!e.repeat) this.onTogglePlaybook?.();
        return;
      }
      if (target?.closest?.('dialog') || document.querySelector('dialog[open]')) return;
      if (!this.pcMode && this.touchOnly) return;
      const isQuickLeftEvade = code === 'KeyZ' && !Object.values(k).includes(code);
      const isQuickRightEvade = code === 'KeyX' && !Object.values(k).includes(code);
      if (!Object.values(k).includes(code) && !isQuickLeftEvade && !isQuickRightEvade) return;
      e.preventDefault();
      if (e.repeat || this.keys.has(code)) return;
      this.keys.add(code);
      if ([k.up,k.down,k.left,k.right].includes(code)) this.checkKeyboardCut();
      const kv = this.currentKeyVec();
      const hasKv = Math.hypot(kv.x, kv.z) > 0.1;
      if (isQuickLeftEvade) {
        this.keyboard.push({ gesture: 'left', meta: { tier: 2, ratio: 0.65, dirX: hasKv ? kv.x : -1, dirY: hasKv ? kv.z : 0, source: 'keyboard' } });
        return;
      }
      if (isQuickRightEvade) {
        this.keyboard.push({ gesture: 'right', meta: { tier: 2, ratio: 0.65, dirX: hasKv ? kv.x : 1, dirY: hasKv ? kv.z : 0, source: 'keyboard' } });
        return;
      }
      if ([k.first,k.second,k.third,k.fourth,k.rusher].includes(code)) {
        this.heldTargets.set(code, performance.now());
        this.onTargetKeyDown?.(code);
      } else if (code === k.evade) {
        if (this.keys.has(k.left) && !this.keys.has(k.right)) {
          const tier: 1 | 2 | 3 = this.keys.has(k.sprint) ? 3 : 2;
          this.keyboard.push({ gesture: 'left', meta: { tier, ratio: tier === 3 ? 0.9 : 0.62, dirX: kv.x, dirY: kv.z, source: 'keyboard' } });
        } else if (this.keys.has(k.right) && !this.keys.has(k.left)) {
          const tier: 1 | 2 | 3 = this.keys.has(k.sprint) ? 3 : 2;
          this.keyboard.push({ gesture: 'right', meta: { tier, ratio: tier === 3 ? 0.9 : 0.62, dirX: kv.x, dirY: kv.z, source: 'keyboard' } });
        } else if (this.keys.has(k.up) && !this.keys.has(k.down)) {
          this.keyboard.push({ gesture: 'up', meta: { tier: 1, ratio: 0.35, dirX: kv.x, dirY: kv.z, source: 'keyboard' } });
        } else {
          this.keyboard.push({ gesture: 'duck_start', meta: { source: 'keyboard' } });
        }
      } else if (code === k.camera) {
        this.onCameraCycle?.();
      } else if (code === k.throwAway) {
        this.onThrowAway?.();
      } else if (code === k.action) {
        if (this.onSpaceAction) this.onSpaceAction();
        else this.keyboard.push({ gesture: 'tap', meta: hasKv ? { dirX: kv.x, dirY: kv.z, source: 'keyboard' } : { source: 'keyboard' } });
      }
    }, { signal });
    window.addEventListener('keyup', (e) => {
      const code = e.code;
      this.keys.delete(code);
      this.updatePrevKeyVec();
      const at = this.heldTargets.get(code);
      if (at === undefined) return;
      this.heldTargets.delete(code);
      this.onTargetKeyUp?.(code, Math.max(0, performance.now() - at));
    }, { signal });
    window.addEventListener('blur', () => this.reset(), { signal });
  }

  configure(bindings: KeyBindings, keyboard = this.pcMode): void {
    this.reset();
    this.bindings = bindings;
    this.setPcMode(keyboard && !this.touchOnly);
    saveControlSettings(this.bindings, keyboard ? 'keyboard' : 'sticks');
    this.onSkillsChanged?.();
  }

  private setPcMode(next: boolean): void {
    const changed = this.pcMode !== next;
    this.pcMode = next;
    this.left.parentElement?.classList.toggle('pc-input-mode', next);
    if (changed) this.onInputModeChange?.(next);
  }

  private currentKeyVec(): { x: number; z: number } {
    const x = Number(this.keys.has(this.bindings.right)) - Number(this.keys.has(this.bindings.left));
    const z = Number(this.keys.has(this.bindings.down)) - Number(this.keys.has(this.bindings.up));
    const m = Math.hypot(x, z);
    return m > 0.01 ? { x: x / m, z: z / m } : { x: 0, z: 0 };
  }

  private updatePrevKeyVec(): void {
    const v = this.currentKeyVec();
    if (Math.hypot(v.x, v.z) > 0.1) this.prevKeyVec = v;
  }

  private checkKeyboardCut(): void {
    const next = this.currentKeyVec();
    const nextMag = Math.hypot(next.x, next.z);
    const prevMag = Math.hypot(this.prevKeyVec.x, this.prevKeyVec.z);
    if (nextMag > 0.1 && prevMag > 0.1) {
      const dot = this.prevKeyVec.x * next.x + this.prevKeyVec.z * next.z;
      const cross = this.prevKeyVec.x * next.z - this.prevKeyVec.z * next.x;
      if (dot < -0.5) {
        this.onDirectionCut?.('back');
      } else if (dot < 0.25) {
        this.onDirectionCut?.(cross > 0 ? 'right' : 'left');
      }
    }
    if (nextMag > 0.1) this.prevKeyVec = next;
  }

  private move(e: PointerEvent): void {
    const side = this.captures.get(e.pointerId),
      o = this.origins.get(e.pointerId);
    if (!side || !o) return;
    this.applyPad(side, e.clientX - o.x, e.clientY - o.y, e.clientX, e.clientY, e.timeStamp);
  }

  private applyPad(side: 'left' | 'right', dx: number, dy: number, clientX: number, clientY: number, timeStamp: number): void {
    const dragX = dx,
      scale = Math.max(1, Math.hypot(dragX, dy) / 42),
      x = dragX / scale,
      z = dy / scale;
    (side === 'left' ? this.left : this.right).querySelector<HTMLElement>('span')!.style.transform = `translate(${x}px,${z}px)`;
    if (side === 'left') this.movement = { x: x / 42, z: z / 42 };
    else this.recognizer.move(clientX, clientY, timeStamp);
  }

// @studio-start
  virtualMove(x: number, y: number): { x: number; z: number } {
    const r = this.left.getBoundingClientRect();
    this.applyPad('left', x - r.x - r.width / 2, y - r.y - r.height / 2, x, y, performance.now());
    return this.movement;
  }

  virtualRight(phase: 'down' | 'move' | 'up', x: number, y: number) {
    const now = performance.now();
    const r = this.right.getBoundingClientRect();
    if (phase === 'down') this.recognizer.start(x, y, now);
    if (phase === 'move') this.applyPad('right', x - r.x - r.width / 2, y - r.y - r.height / 2, x, y, now);
    if (phase === 'up') {
      this.recognizer.end(x, y, now);
      this.right.querySelector<HTMLElement>('span')!.style.transform = '';
    }
  }

  virtualSnap(x: number, y: number): void {
    const now = performance.now();
    this.recognizer.start(x, y, now);
    this.recognizer.end(x, y, now);
  }

  virtualPassStart(x: number, y: number): void {
    if (!this.forbidden(x, y)) this.onPressStart(x, y);
  }

  virtualPassEnd(x: number, y: number, holdMs: number): void {
    if (!this.forbidden(x, y)) this.onTap(x, y, holdMs);
    else this.onPressCancel();
  }

// @studio-end
  private release(id: number): void {
    const side = this.captures.get(id);
    if (!side) return;
    if (side === 'left') this.movement = { x: 0, z: 0 };
    const pad = side === 'left' ? this.left : this.right;
    pad.classList.remove('stick-active');
    pad.style.transform = '';
    pad.querySelector<HTMLElement>('span')!.style.transform = '';
    this.captures.delete(id);
    this.origins.delete(id);
    this.baseCenters.delete(side);
  }

  forbidden(x: number, y: number): boolean {
    if (this.pcMode) return false;
    return [this.left, this.right].some((p) => {
      const r = p.getBoundingClientRect();
      return r.width > 0 && x >= r.left - 32 && x <= r.right + 32 && y >= r.top - 32 && y <= r.bottom + 32;
    });
  }

  read(out: PlayerIntent): void {
    const x = this.movement.x + Number(this.keys.has(this.bindings.right)) - Number(this.keys.has(this.bindings.left)),
      z = this.movement.z + Number(this.keys.has(this.bindings.down)) - Number(this.keys.has(this.bindings.up)),
      m = Math.max(1, Math.hypot(x, z));
    out.move.x = x / m;
    out.move.z = z / m;
    out.sprint = !this.pcMode || this.keys.has(this.bindings.sprint);
    out.boost = this.keys.has(this.bindings.sprint);
    out.skill = undefined;
    out.brake = false;
    out.faceTarget = undefined;
  }

  gesture(): StickGesture | undefined {
    return this.gestureWithMeta()?.gesture;
  }

  gestureWithMeta(): { gesture: StickGesture; meta?: GestureMeta } | undefined {
    return this.keyboard.shift() ?? this.recognizer.readWithMeta(performance.now());
  }

  getLiveRightStickDrag(): LiveStickDrag {
    if (this.pcMode) return { active: false, dx: 0, dy: 0, ratio: 0, tier: 0, angle: 0 };
    return this.recognizer.getLiveDrag();
  }

  getCurrentMoveVector(): { x: number; z: number } {
    const x = this.movement.x + Number(this.keys.has(this.bindings.right)) - Number(this.keys.has(this.bindings.left));
    const z = this.movement.z + Number(this.keys.has(this.bindings.down)) - Number(this.keys.has(this.bindings.up));
    const m = Math.hypot(x, z);
    return m > 0.05 ? { x: x / m, z: z / m } : { x: 0, z: 0 };
  }

  reset(): void {
    for (const id of [...this.captures.keys()]) this.release(id);
    this.movement = { x: 0, z: 0 };
    this.left.classList.remove('stick-active');
    this.right.classList.remove('stick-active');
    this.left.style.transform = '';
    this.right.style.transform = '';
    this.left.querySelector<HTMLElement>('span')!.style.transform = '';
    this.right.querySelector<HTMLElement>('span')!.style.transform = '';
    this.baseCenters.clear();
    this.keys.clear();
    this.heldTargets.clear();
    this.prevKeyVec = { x: 0, z: 0 };
    this.recognizer.reset();
    this.keyboard = [];
    this.tap = undefined;
    this.onPressCancel();
    this.onReset();
  }

  dispose(): void {
    this.abort.abort();
    this.reset();
  }
}
