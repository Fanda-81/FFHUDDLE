import type { PlayerIntent } from '../contracts';
import { StickRecognizer, type StickGesture } from './stick_gestures';

export class MatchInput {
  private abort = new AbortController();
  private keys = new Set<string>();
  private movement = { x: 0, z: 0 };
  private recognizer = new StickRecognizer();
  private keyboard: StickGesture[] = [];
  private captures = new Map<number, 'left' | 'right'>();
  private origins = new Map<number, { x: number; y: number }>();
  private tap?: { id: number; x: number; y: number; downAt: number };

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

  constructor(private left: HTMLElement, private right: HTMLElement, canvas: HTMLCanvasElement) {
    const signal = this.abort.signal;
    for (const [pad, side] of [
      [left, 'left'],
      [right, 'right'],
    ] as const) {
      pad.addEventListener(
        'pointerdown',
        (e) => {
          if ([...this.captures.values()].includes(side)) return;
          e.preventDefault();
          this.captures.set(e.pointerId, side);
          const r = pad.getBoundingClientRect();
          this.origins.set(e.pointerId, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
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

    canvas.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || this.forbidden(e.clientX, e.clientY)) return;
        this.tap = { id: e.pointerId, x: e.clientX, y: e.clientY, downAt: performance.now() };
        canvas.setPointerCapture(e.pointerId);
        this.onPressStart(e.clientX, e.clientY);
      },
      { signal },
    );
    canvas.addEventListener(
      'pointermove',
      (e) => {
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
    canvas.addEventListener(
      'pointercancel',
      () => {
        this.tap = undefined;
        this.onPressCancel();
      },
      { signal },
    );

    window.addEventListener(
      'keydown',
      (e) => {
        if ((e.target as HTMLElement | null)?.closest?.('dialog,input,select,.mg-overlay')) return;
        if (['Space', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
        this.keys.add(e.code);
        if (!e.repeat && (e.code === 'Enter' || e.code === 'Space')) this.keyboard.push('tap');
      },
      { signal },
    );
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal });
    window.addEventListener('blur', () => this.reset(), { signal });
  }

  private move(e: PointerEvent): void {
    const side = this.captures.get(e.pointerId),
      o = this.origins.get(e.pointerId);
    if (!side || !o) return;
    this.applyPad(side,e.clientX-o.x,e.clientY-o.y,e.clientX,e.clientY,e.timeStamp);
  }

  private applyPad(side:'left'|'right',dx:number,dy:number,clientX:number,clientY:number,timeStamp:number):void {
    const dragX = dx,
      scale = Math.max(1, Math.hypot(dragX, dy) / 42),
      x = dragX / scale,
      z = dy / scale;
    (side === 'left' ? this.left : this.right).querySelector<HTMLElement>('span')!.style.transform = `translate(${x}px,${z}px)`;
    if (side === 'left') this.movement = { x: x / 42, z: z / 42 };
    else this.recognizer.move(clientX,clientY,timeStamp);
  }

  virtualMove(x:number,y:number):{x:number;z:number} {
    const r=this.left.getBoundingClientRect();
    this.applyPad('left',x-r.x-r.width/2,y-r.y-r.height/2,x,y,performance.now());
    return this.movement;
  }

  virtualRight(phase:'down'|'move'|'up',x:number,y:number){
    const now=performance.now();
    const r=this.right.getBoundingClientRect();
    if(phase==='down')this.recognizer.start(x,y,now);
    if(phase==='move')this.applyPad('right',x-r.x-r.width/2,y-r.y-r.height/2,x,y,now);
    if(phase==='up'){
      this.recognizer.end(x,y,now);
      this.right.querySelector<HTMLElement>('span')!.style.transform='';
    }
  }

  virtualSnap(x:number,y:number):void {
    const now=performance.now();
    this.recognizer.start(x,y,now);
    this.recognizer.end(x,y,now);
  }

  virtualPassStart(x:number,y:number):void {
    if(!this.forbidden(x,y))this.onPressStart(x,y);
  }

  virtualPassEnd(x:number,y:number,holdMs:number):void {
    if(!this.forbidden(x,y))this.onTap(x,y,holdMs);
    else this.onPressCancel();
  }

  private release(id: number): void {
    const side = this.captures.get(id);
    if (!side) return;
    if (side === 'left') this.movement = { x: 0, z: 0 };
    (side === 'left' ? this.left : this.right).querySelector<HTMLElement>('span')!.style.transform = '';
    this.captures.delete(id);
    this.origins.delete(id);
  }

  forbidden(x: number, y: number): boolean {
    return [this.left, this.right].some((p) => {
      const r = p.getBoundingClientRect();
      return x >= r.left - 32 && x <= r.right + 32 && y >= r.top - 32 && y <= r.bottom + 32;
    });
  }

  read(out: PlayerIntent): void {
    const x =
        this.movement.x +
        Number(this.keys.has('KeyD') || this.keys.has('ArrowRight')) -
        Number(this.keys.has('KeyA') || this.keys.has('ArrowLeft')),
      z =
        this.movement.z +
        Number(this.keys.has('KeyS') || this.keys.has('ArrowDown')) -
        Number(this.keys.has('KeyW') || this.keys.has('ArrowUp')),
      m = Math.max(1, Math.hypot(x, z));
    out.move.x = x / m;
    out.move.z = z / m;
    out.sprint = true;
    out.skill = undefined;
    out.brake = false;
    out.faceTarget = undefined;
  }

  gesture(): StickGesture | undefined {
    return this.keyboard.shift() ?? this.recognizer.read(performance.now());
  }

  reset(): void {
    for (const id of [...this.captures.keys()]) this.release(id);
    this.movement={x:0,z:0};
    this.left.querySelector<HTMLElement>('span')!.style.transform='';
    this.right.querySelector<HTMLElement>('span')!.style.transform='';
    this.keys.clear();
    this.recognizer.reset();
    this.keyboard = [];
    this.tap = undefined;
    this.onPressCancel();
  }

  dispose(): void {
    this.abort.abort();
    this.reset();
  }
}
