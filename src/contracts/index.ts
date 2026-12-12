import type { FoamPitMotion } from './foam_pit';
import type { GodotPreviewMotion, GodotReceptionMotion } from './godot_motion';

export interface Vec2 { x: number; z: number }
export type Team = 'home' | 'away';
export type MotionKind = FoamPitMotion | GodotReceptionMotion | GodotPreviewMotion | 'rusher_ready' | 'rusher_ready_mirror' | 'rusher_accel' | 'rusher_accel_mirror' | 'rusher_block' | 'rusher_block_mirror' | 'rusher_transition' | 'rusher_transition_mirror' | 'rusher_stop_flag' | 'rusher_stop_flag_mirror' | 'stop_45_l' | 'stop_45_l_mirror' | 'turn_start_l' | 'turn_start_l_mirror' | 'lateral_run_l' | 'lateral_run_l_mirror' | 'snap_stance' | 'snap_stance_mirror' | 'receiver_start' | 'receiver_start_mirror' | 'juke_rl' | 'juke_rl_mirror' | 'front_catch' | 'front_catch_mirror' | 'idle' | 'jog' | 'run' | 'backpedal' | 'cut_left' | 'cut_right' | 'juke' | 'hop_right' | 'spin_left' | 'spin_right' | 'duck' | 'pass' | 'catch' | 'one_hand' | 'jump_catch' | 'flag' | 'dive' | 'recover' | 'snap' | 'quick_pass' | 'lob_pass' | 'back_turn' | 'low_catch' | 'wr_stance' | 'cb_stance' | 'celebrate' | 'reveal_1' | 'reveal_2' | 'reveal_3' | 'reveal_4' | 'qb_snap' | 'qb_signal' | 'qb_motion' | 'qb_drop' | 'pass_left' | 'pass_right' | 'lob_pass_2';
export type Skill = 'juke_rl' | 'juke_rl_mirror' | 'cut_left' | 'cut_right' | 'juke' | 'hop_right' | 'spin_left' | 'spin_right' | 'dive' | 'back_turn';
export interface PlayerCustomizationProfile {
  schemaVersion: 1; id: string;
  gender: 'male' | 'female'; ageGroup: 'adult' | 'youth';
  body: { preset: 'slim' | 'athletic' | 'strong'; assetId: string; heightCm: number; weightKg: number };
  appearance: { rigId: string; faceModelId: string; skinColor: string; hairId: string };
  jersey: { preset: 0 | 1 | 2 | 3 | 4 | 5; number: number; frontImageId?: string; backImageId?: string; compositionVersion: number };
  equipment: { gloveTextureId?: string; leftShoeTextureId?: string; rightShoeTextureId?: string };
  secondaryMotion: { cloth: boolean; flags: boolean; flagLengthM: 0.24 };
}
/** Persist image IDs in profiles; Blob/Object URLs belong to the renderer and must be revoked. */
export interface CustomizationPort { apply(profile: PlayerCustomizationProfile): Promise<void>; composeJersey(front: Blob, back: Blob, number: number): Promise<{ front: Blob; back: Blob }>; dispose(): void }
export interface TacticRoute { playerId: string; waypoints: Vec2[] }
export interface Tactic { id: string; side: 'offense' | 'defense'; name: string; routes: TacticRoute[] }
export interface PlaybookPort { list(side: Tactic['side']): readonly Tactic[]; save(tactic: Tactic): void }
export type CityId = 'beijing' | 'shanghai' | 'shenzhen';
export type VenueId = 'hangzhou' | 'melbourne';
export interface VenueSelection { city: CityId; venue: VenueId }
export interface VenuePort { enter(selection: VenueSelection, signal?: AbortSignal): Promise<void>; dispose(): void }
export interface ReplayFrame { tick: number; players: { id: string; position: Vec2; yaw: number; motion: MotionKind; time: number }[]; ball?: { x: number; y: number; z: number; ownerId?: string } }
export interface ReplayBufferPort { push(frame: ReplayFrame): void; range(startTick: number, endTick: number): readonly ReplayFrame[]; clear(): void }
export interface PlayerIntent { move: Vec2; sprint: boolean; boost?: boolean; skill?: Skill; brake?:boolean; faceTarget?:Vec2; rushThroughLine?:boolean; lateralAcceleration?:number }
export interface ClipSpec { name: MotionKind; length: number; loop: boolean; root_hz: number; root_path: [number, number][]; root_yaw?: number[]; event_seconds?:number; event_estimated?:boolean;release_yaw?:number; interrupt_after: number }
export interface MotionManifest { version: number; unit: string; up: string; forward: string; clips: ClipSpec[] }
