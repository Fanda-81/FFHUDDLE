/** Selectable looping background music player backed by real audio tracks in public/assets/bgm/. */
export const BGM_TRACKS = [
  { id: 'bgm_1', label: '赛场律动 01', labelEn: 'Field Groove 01', url: '/assets/bgm/bgm_1.m4a' },
  { id: 'bgm_2', label: '街头节奏 02', labelEn: 'Street Beat 02', url: '/assets/bgm/bgm_2.m4a' },
] as const;

export type BgmTrackId = (typeof BGM_TRACKS)[number]['id'];

const TRACK_STORAGE_KEY = 'ff_huddle_bgm_track_v1';

export class VinylAudio {
  private audio?: HTMLAudioElement;
  private context?: AudioContext;
  private analyser?: AnalyserNode;
  private gain?: GainNode;
  private bins?: Uint8Array<ArrayBuffer>;
  private request = 0;
  private readonly listeners = new Set<() => void>();
  volume = 0.22;
  playing = false;
  trackId: BgmTrackId = 'bgm_1';

  constructor() {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(TRACK_STORAGE_KEY) : null;
      if (saved && BGM_TRACKS.some((t) => t.id === saved)) {
        this.trackId = saved as BgmTrackId;
      }
    } catch {
      // Ignore storage access errors
    }
  }

  get currentTrack() {
    return BGM_TRACKS.find((t) => t.id === this.trackId) ?? BGM_TRACKS[0];
  }

  subscribe(listener: () => void, signal: AbortSignal): void {
    this.listeners.add(listener);
    signal.addEventListener('abort', () => this.listeners.delete(listener), {once:true});
    listener();
  }

  private notify(): void { for (const listener of this.listeners) listener(); }

  spectrum(target: Float32Array): void {
    if (!this.playing || !this.analyser || !this.bins) { target.fill(0); return; }
    this.analyser.getByteFrequencyData(this.bins);
    for (let i = 0; i < target.length; i++) {
      const first = 1 + Math.floor((i / target.length) ** 1.65 * 42);
      const last = 1 + Math.floor(((i + 1) / target.length) ** 1.65 * 42);
      let peak = 0;
      for (let bin = first; bin <= last; bin++) peak = Math.max(peak,this.bins[bin]);
      target[i] = peak / 255;
    }
  }

  private prepareGraph(el: HTMLAudioElement): void {
    if (!this.context && typeof AudioContext !== 'undefined') {
      try {
        this.context = new AudioContext();
        const source = this.context.createMediaElementSource(el);
        this.analyser = this.context.createAnalyser();
        this.analyser.fftSize = 128;
        this.bins = new Uint8Array(this.analyser.frequencyBinCount);
        this.gain = this.context.createGain();
        source.connect(this.analyser).connect(this.gain).connect(this.context.destination);
        this.gain.gain.value = this.volume;
        el.volume = 1;
      } catch { /* Native media playback remains the fallback. */ }
    }
    void this.context?.resume().catch(() => {});
  }

  private ensureAudio(): HTMLAudioElement {
    if (!this.audio) {
      const el = new Audio(import.meta.env.BASE_URL + this.currentTrack.url.slice(1));
      el.loop = true;
      el.preload = 'metadata';
      el.volume = Math.max(0, Math.min(1, this.volume));
      this.audio = el;
    }
    return this.audio;
  }

  async play(): Promise<boolean> {
    const request = ++this.request;
    const el = this.ensureAudio();
    const targetUrl = this.currentTrack.url;
    if (!el.src.endsWith(targetUrl)) {
      el.src = import.meta.env.BASE_URL + targetUrl.slice(1);
      el.load();
    }
    el.loop = true;
    if (!this.gain) el.volume = this.volume;
    this.prepareGraph(el);
    try {
      await el.play();
      if (request === this.request) { this.playing = true; this.notify(); }
    } catch {
      if (request === this.request) { this.playing = false; this.notify(); }
    }
    return this.playing;
  }

  async toggle(): Promise<boolean> {
    if (this.playing) {
      this.stop();
      return false;
    }
    return this.play();
  }

  async selectTrack(id: BgmTrackId): Promise<boolean> {
    if (!BGM_TRACKS.some((t) => t.id === id)) return this.playing;
    this.trackId = id;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(TRACK_STORAGE_KEY, id);
    } catch {
      // Ignore storage errors
    }
    const wasPlaying = this.playing;
    if (this.audio) {
      this.audio.pause();
      this.audio.src = import.meta.env.BASE_URL + this.currentTrack.url.slice(1);
      this.audio.currentTime = 0;
      this.audio.loop = true;
      this.audio.load();
    }
    this.notify();
    if (wasPlaying) {
      return this.play();
    }
    return false;
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.gain) this.gain.gain.value = this.volume;
    else if (this.audio) this.audio.volume = this.volume;
    this.notify();
  }

  stop(): void {
    this.request++;
    if (this.audio) {
      this.audio.pause();
    }
    this.playing = false;
    this.notify();
  }

  dispose(): void {
    this.stop();
    if (this.audio) {
      this.audio.src = '';
      this.audio = undefined;
    }
    void this.context?.close().catch(() => {});
    this.context = this.analyser = this.gain = this.bins = undefined;
  }
}

export const broadcastAudio = new VinylAudio();
