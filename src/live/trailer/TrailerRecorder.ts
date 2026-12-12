/**
 * Built-in 60fps WebM Recorder for Trailer Studio (src/live/trailer/TrailerRecorder.ts)
 *
 * Uses a dedicated offscreen composite canvas driven at 60fps that blits whichever
 * live WebGL canvas is currently visible inside `#app.studio-frame` (Act 1 TourGlobe,
 * main 3D Match Field, Act 4A HQ Locker Room, or Act 4B 3D Footwork Drill) so scene
 * transitions NEVER interrupt the MediaRecorder stream.
 */

export class TrailerRecorder {
  private mediaRecorder?: MediaRecorder;
  private chunks: Blob[] = [];
  private compositeCanvas?: HTMLCanvasElement;
  private compositeCtx?: CanvasRenderingContext2D;
  private raf = 0;
  private recording = false;
  private filePrefix = 'ff-huddle-trailer';

  constructor(private readonly frame: HTMLElement) {}

  get isRecording(): boolean {
    return this.recording;
  }

  start(format: 'landscape' | 'portrait'): boolean {
    if (this.recording) return true;
    if (typeof MediaRecorder === 'undefined') return false;

    const width = format === 'portrait' ? 1080 : 1920;
    const height = format === 'portrait' ? 1920 : 1080;
    this.filePrefix = `ff-huddle-trailer-${format === 'portrait' ? '9x16' : '16x9'}`;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return false;
    this.compositeCanvas = canvas;
    this.compositeCtx = ctx;

    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    const stream = canvas.captureStream(60);
    this.chunks = [];
    this.mediaRecorder = new MediaRecorder(
      stream,
      mimeType
        ? { mimeType, videoBitsPerSecond: 12_000_000 }
        : { videoBitsPerSecond: 12_000_000 },
    );

    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.mediaRecorder.onstop = () => {
      const blob = new Blob(this.chunks, { type: mimeType || 'video/webm' });
      this.chunks = [];
      if (blob.size > 0) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${this.filePrefix}-${Date.now()}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 6000);
      }
      for (const track of stream.getTracks()) track.stop();
    };

    this.recording = true;
    this.mediaRecorder.start(250);
    this.pumpFrame();
    return true;
  }

  stop(): void {
    if (!this.recording) return;
    this.recording = false;
    cancelAnimationFrame(this.raf);
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    this.mediaRecorder = undefined;
    this.compositeCanvas = undefined;
    this.compositeCtx = undefined;
  }

  private pumpFrame = (): void => {
    if (!this.recording || !this.compositeCanvas || !this.compositeCtx) return;
    this.raf = requestAnimationFrame(this.pumpFrame);

    const ctx = this.compositeCtx;
    const w = this.compositeCanvas.width;
    const h = this.compositeCanvas.height;
    ctx.fillStyle = '#0b0815';
    ctx.fillRect(0, 0, w, h);

    // Find the topmost visible WebGL canvas inside the studio frame (Globe / Locker / FootworkDrill / Main Field)
    const canvases = Array.from(this.frame.querySelectorAll<HTMLCanvasElement>('canvas'));
    let activeCanvas: HTMLCanvasElement | undefined;
    for (let i = canvases.length - 1; i >= 0; i--) {
      const c = canvases[i];
      if (c.id === 'markers' || c.width === 0 || c.height === 0) continue;
      const rect = c.getBoundingClientRect();
      if (rect.width < 32 || rect.height < 32) continue;
      if (c.closest('[hidden]')) continue;
      activeCanvas = c;
      break;
    }

    if (activeCanvas) {
      try {
        ctx.drawImage(activeCanvas, 0, 0, w, h);
      } catch {
        // Ignore transient context swap frame
      }
    }
  };

  dispose(): void {
    this.stop();
  }
}
