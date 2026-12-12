import type { ClipSpec } from './index';

export const FOAM_PIT_MOTIONS = ['foam_pit_dive_1', 'foam_pit_dive_2', 'foam_pit_dive_3'] as const;
export type FoamPitMotion = typeof FOAM_PIT_MOTIONS[number];

export function isFoamPitMotion(name: string | undefined): name is FoamPitMotion {
  return name?.startsWith('foam_pit_dive_') === true && FOAM_PIT_MOTIONS.includes(name as FoamPitMotion);
}

// Source frames are one-based at 30 Hz. The landing cue precedes the original pool-bottom frame.
export const FOAM_PIT_TIMING = {
  foam_pit_dive_1: { takeoff: 4 / 30, apex: 18 / 30, landing: 26 / 30 },
  foam_pit_dive_2: { takeoff: 19 / 30, apex: 31 / 30, landing: 40 / 30 },
  foam_pit_dive_3: { takeoff: 20 / 30, apex: 36 / 30, landing: 55 / 30 },
} as const;

export function foamPitClipSpec(name: FoamPitMotion, length: number): ClipSpec {
  return { name, length, loop: false, root_hz: 30, root_path: [], event_seconds: FOAM_PIT_TIMING[name].apex,
    event_estimated: true, interrupt_after: 1 };
}
