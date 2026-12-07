/** Selectable looping background music player backed by real audio tracks in public/assets/bgm/. */
export const BGM_TRACKS = [
  { id: 'bgm_1', label: '赛场律动 01', labelEn: 'Field Groove 01', url: '/assets/bgm/bgm_1.m4a' },
  { id: 'bgm_2', label: '街头节奏 02', labelEn: 'Street Beat 02', url: '/assets/bgm/bgm_2.m4a' },
] as const;

export type BgmTrackId = (typeof BGM_TRACKS)[number]['id'];

const TRACK_STORAGE_KEY = 'ff_huddle_bgm_track_v1';

export class VinylAudio {
  private audio?: HTMLAudioElement;
  volume = 0.45;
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

  private ensureAudio(): HTMLAudioElement {
    if (!this.audio) {
      const el = new Audio(this.currentTrack.url);
      el.loop = true;
      el.preload = 'metadata';
      el.volume = Math.max(0, Math.min(1, this.volume));
      this.audio = el;
    }
    return this.audio;
  }

  async play(): Promise<boolean> {
    const el = this.ensureAudio();
    const targetUrl = this.currentTrack.url;
    if (!el.src.endsWith(targetUrl)) {
      el.src = targetUrl;
      el.load();
    }
    el.loop = true;
    el.volume = Math.max(0, Math.min(1, this.volume));
    try {
      await el.play();
      this.playing = true;
      return true;
    } catch {
      this.playing = false;
      return false;
    }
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
      this.audio.src = this.currentTrack.url;
      this.audio.currentTime = 0;
      this.audio.loop = true;
      this.audio.load();
    }
    if (wasPlaying) {
      return this.play();
    }
    return false;
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.audio) this.audio.volume = this.volume;
  }

  stop(): void {
    if (this.audio) {
      this.audio.pause();
    }
    this.playing = false;
  }

  dispose(): void {
    this.stop();
    if (this.audio) {
      this.audio.src = '';
      this.audio = undefined;
    }
  }
}
