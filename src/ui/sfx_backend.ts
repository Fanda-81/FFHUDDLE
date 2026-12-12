import { AudioRouter, type AudioCatalog, type AudioCommand, type FieldEffect, type PlayerGender } from '../logic';

/**
 * Expected external gendered SFX paths (place real MP3 files under public/assets/audio/sfx/ to replace procedural synth fallback).
 */
export const GENDERED_SFX_CATALOG: AudioCatalog = {
  sprint: {
    male: '/assets/audio/sfx/male_sprint.mp3',
    female: '/assets/audio/sfx/female_sprint.mp3',
  },
  flag: {
    male: '/assets/audio/sfx/male_flag.mp3',
    female: '/assets/audio/sfx/female_flag.mp3',
  },
  touchdown: {
    male: '/assets/audio/sfx/male_touchdown.mp3',
    female: '/assets/audio/sfx/female_touchdown.mp3',
  },
  fall: {
    male: '/assets/audio/sfx/male_fall.mp3',
    female: '/assets/audio/sfx/female_fall.mp3',
  },
};

export const SFX_DURATIONS: Record<FieldEffect, number> = {
  sprint: 0.28,
  flag: 0.45,
  touchdown: 2.2,
  fall: 0.65,
};

interface ActiveVoice {
  stop: () => void;
}

/**
 * Host Web Audio backend for Codex's pure AudioRouter.
 * - Independent `sfx` & `music` gain buses (volume changes affect active voices immediately)
 * - Attempts to fetch/decode external gendered MP3s; falls back cleanly to distinct
 *   gendered procedural Web Audio cues so audio works immediately with zero errors.
 */
export class FieldAudioBackend {
  readonly router = new AudioRouter(GENDERED_SFX_CATALOG);
  private ctx?: AudioContext;
  private sfxGain?: GainNode;
  private musicGain?: GainNode;
  private voices = new Map<number, ActiveVoice>();
  private buffers = new Map<string, AudioBuffer | null>();
  private loading = new Set<string>();
  private sfxVol = 0.35;
  private musicVol = 0.22;

  private ensureContext(): AudioContext | undefined {
    if (typeof window === 'undefined') return undefined;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return undefined;
      this.ctx = new Ctx();
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVol;
      this.sfxGain.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicVol;
      this.musicGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private prefetch(url: string): void {
    if (this.buffers.has(url) || this.loading.has(url)) return;
    this.loading.add(url);
    void fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => (buf && this.ctx ? this.ctx.decodeAudioData(buf) : null))
      .then((decoded) => {
        this.buffers.set(url, decoded);
      })
      .catch(() => {
        this.buffers.set(url, null);
      })
      .finally(() => {
        this.loading.delete(url);
      });
  }

  trigger(effect: FieldEffect, gender: PlayerGender): void {
    this.router.effect(effect, { gender }, SFX_DURATIONS[effect]);
  }

  interceptionAirCue(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || this.sfxVol <= 0) return;
    const now = ctx.currentTime;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(102, now);
    oscillator.frequency.exponentialRampToValueAtTime(37, now + .33);
    gain.gain.setValueAtTime(.001, now);
    gain.gain.linearRampToValueAtTime(.23, now + .08);
    gain.gain.exponentialRampToValueAtTime(.001, now + .38);
    oscillator.connect(gain);
    gain.connect(this.sfxGain);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(now);
    oscillator.stop(now + .4);
  }

  setSfxVolume(v: number): void {
    this.sfxVol = Math.max(0, Math.min(1, v));
    this.router.setVolume('sfx', this.sfxVol);
    if (this.sfxGain) this.sfxGain.gain.value = this.sfxVol;
  }

  getSfxVolume(): number {
    return this.sfxVol;
  }

  step(dt: number, paused: boolean): void {
    if (paused) return;
    this.router.step(dt);
    const commands = this.router.drain();
    for (const cmd of commands) this.execute(cmd);
  }

  private execute(cmd: AudioCommand): void {
    if (cmd.type === 'volume') {
      if (cmd.channel === 'sfx') {
        this.sfxVol = cmd.volume;
        if (this.sfxGain) this.sfxGain.gain.value = cmd.volume;
      } else {
        this.musicVol = cmd.volume;
        if (this.musicGain) this.musicGain.gain.value = cmd.volume;
      }
      return;
    }
    if (cmd.type === 'stop') {
      const v = this.voices.get(cmd.voiceId);
      if (v) {
        v.stop();
        this.voices.delete(cmd.voiceId);
      }
      return;
    }
    if (cmd.type === 'play' && cmd.channel === 'sfx') {
      const ctx = this.ensureContext();
      if (!ctx || !this.sfxGain) return;
      const decoded = this.buffers.get(cmd.resourceId);
      if (decoded) {
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.loop = cmd.loop;
        src.connect(this.sfxGain);
        src.start();
        this.voices.set(cmd.voiceId, {
          stop: () => {
            try {
              src.stop();
              src.disconnect();
            } catch {
              // ignore already stopped
            }
          },
        });
      } else {
        this.prefetch(cmd.resourceId);
        this.playProceduralGenderedCue(ctx, this.sfxGain, cmd.voiceId, cmd.resourceId);
      }
    }
  }

  /** Distinct male (warmer lower pitch) vs female (brighter higher pitch) procedural SFX placeholder. */
  private playProceduralGenderedCue(ctx: AudioContext, dest: AudioNode, voiceId: number, resourceId: string): void {
    const isFemale = resourceId.includes('female_');
    const now = ctx.currentTime;
    const pitchMul = isFemale ? 1.38 : 0.92;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(dest);

    if (resourceId.includes('touchdown')) {
      // Celebratory 3-note fanfare chord chirp
      osc.type = 'triangle';
      const base = 330 * pitchMul;
      osc.frequency.setValueAtTime(base, now);
      osc.frequency.setValueAtTime(base * 1.25, now + 0.14);
      osc.frequency.setValueAtTime(base * 1.5, now + 0.28);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      osc.start(now);
      osc.stop(now + 0.88);
    } else if (resourceId.includes('flag')) {
      // Crisp velcro rip upward-snap
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220 * pitchMul, now);
      osc.frequency.exponentialRampToValueAtTime(680 * pitchMul, now + 0.12);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.24);
    } else if (resourceId.includes('fall')) {
      // Ground impact thud + gendered grunt drop
      osc.type = 'sine';
      osc.frequency.setValueAtTime(175 * pitchMul, now);
      osc.frequency.exponentialRampToValueAtTime(62 * pitchMul, now + 0.26);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.start(now);
      osc.stop(now + 0.32);
    } else {
      // Sprint burst step
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140 * pitchMul, now);
      osc.frequency.exponentialRampToValueAtTime(85 * pitchMul, now + 0.09);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.start(now);
      osc.stop(now + 0.12);
    }

    this.voices.set(voiceId, {
      stop: () => {
        try {
          osc.stop();
          osc.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      },
    });
  }

  /** Deep downward pitch-sweep whoosh when entering anime slow-mo replay. */
  playReplayWhoosh(): void {
    if (this.sfxVol <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.34);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + 0.34);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  /** Punchy sub-bass boom + crisp comic snap right on Hit-Stop climax frame. */
  playReplayImpact(): void {
    if (this.sfxVol <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    // 1. Sub-bass impact boom
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(155, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.28);
    subGain.gain.setValueAtTime(0.55, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    sub.connect(subGain);
    subGain.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.32);

    // 2. Crisp transient snap (velcro/catch sting)
    const snap = ctx.createOscillator();
    const snapGain = ctx.createGain();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(1120, now);
    snap.frequency.exponentialRampToValueAtTime(240, now + 0.07);
    snapGain.gain.setValueAtTime(0.28, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    snap.connect(snapGain);
    snapGain.connect(this.sfxGain);
    snap.start(now);
    snap.stop(now + 0.09);
  }

  /** 3-tier rising-pitch crisp turf-scrape + air whoosh for Hip Swivel (1), Side Hop (2), Double Cut (3). */
  playEvasionSwish(tier: 1 | 2 | 3): void {
    if (this.sfxVol <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const dur = tier === 1 ? 0.095 : tier === 2 ? 0.13 : 0.17;
    const fStart = tier === 1 ? 620 : tier === 2 ? 860 : 1140;
    const fEnd = tier === 1 ? 980 : tier === 2 ? 1420 : 1960;
    const peakGain = tier === 1 ? 0.10 : tier === 2 ? 0.13 : 0.16;

    const frames = Math.max(128, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      const env = Math.sin((i / frames) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = tier === 3 ? 2.4 : 1.9;
    bp.frequency.setValueAtTime(fStart, now);
    bp.frequency.exponentialRampToValueAtTime(fEnd, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peakGain, now + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + dur + 0.01);
  }

  /** Crisp snappy velcro rip + low air punch on high-speed diving flag pull. */
  playDiveFlagSnap(): void {
    if (this.sfxVol <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    const dur = 0.085;
    const frames = Math.max(128, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      const env = Math.pow(1 - i / frames, 1.4);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1650, now);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.20, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(hp);
    hp.connect(ng);
    ng.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + dur + 0.01);

    const punch = ctx.createOscillator();
    const pg = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(220, now);
    punch.frequency.exponentialRampToValueAtTime(72, now + 0.075);
    pg.gain.setValueAtTime(0.16, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    punch.connect(pg);
    pg.connect(this.sfxGain);
    punch.start(now);
    punch.stop(now + 0.085);
  }

  stopAll(): void {
    this.router.stopAll();
    for (const cmd of this.router.drain()) this.execute(cmd);
  }

  dispose(): void {
    this.stopAll();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = undefined;
    }
  }
}
