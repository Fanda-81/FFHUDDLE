import { AnimationClip } from 'three';
import type { MotionKind } from '../contracts';
import { GODOT_EXTRA_GAMEPLAY_MOTIONS, GODOT_RECEPTION_MOTIONS } from '../contracts/godot_motion';

/**
 * Formal Animation Library Registry aligned with conversation 44047200-bedc-4d6a-b2b2-644d4d5fb499
 * (flag_football_locomotion_and_animation_design.md), mapped strictly onto the 19 verified GLB clips.
 *
 * Architecture:
 * - Layer 0 (L0_BASE): Full-body locomotion, cuts, dives, recovery, and snap.
 * - Layer 1 (L1_UPPER_MASK): Upper-body masked overlays (catch in stride, one-hand grab, reach flag pull)
 *   so legs continue sprinting/decelerating smoothly without freezing!
 * - Layer 2 (L2_PROCEDURAL): Centripetal banking roll, drive/brake pitch, head LookAt, & 24cm flag springs.
 */

export type ActionPriorityTier = 1 | 2 | 3 | 4 | 5;
export type DriveMode = 'PHY' | 'CRV' | 'MSK';
export type AnimationLayer = 'L0_BASE' | 'L1_UPPER_MASK';

export interface MotionSlotSpec {
  clip: MotionKind;
  slotId: string;
  tier: ActionPriorityTier;
  layer: AnimationLayer;
  driveMode: DriveMode;
  fadeIn: number;
  refSpeed?: number; // m/s for foot-skating timeScale sync
  upperMaskAllowed?: boolean; // when moving, can blend on Layer 1 while Layer 0 runs locomotion
  phaseSyncGroup?: 'gait';
}

export const MOTION_LIBRARY: Readonly<Partial<Record<MotionKind, MotionSlotSpec>>> = {
  ...Object.fromEntries(GODOT_RECEPTION_MOTIONS.map((clip): [MotionKind, MotionSlotSpec] => {
    const upper = clip === 'catch_one_left';
    return [clip, { clip, slotId: clip, tier: 4, layer: upper ? 'L1_UPPER_MASK' : 'L0_BASE',
      driveMode: upper ? 'MSK' : 'PHY', fadeIn: .09, upperMaskAllowed: upper }];
  })),
  ...Object.fromEntries(GODOT_EXTRA_GAMEPLAY_MOTIONS.map((clip): [MotionKind, MotionSlotSpec] => [
    clip,
    { clip, slotId: clip, tier: 3, layer: 'L0_BASE', driveMode: 'CRV', fadeIn: 0.08 },
  ])),
  rusher_ready: {clip:'rusher_ready',slotId:'MC_RUSHER_READY',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_ready_mirror: {clip:'rusher_ready_mirror',slotId:'MC_RUSHER_READY_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_accel: {clip:'rusher_accel',slotId:'MC_RUSHER_ACCEL',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_accel_mirror: {clip:'rusher_accel_mirror',slotId:'MC_RUSHER_ACCEL_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_block: {clip:'rusher_block',slotId:'MC_RUSHER_BLOCK',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_block_mirror: {clip:'rusher_block_mirror',slotId:'MC_RUSHER_BLOCK_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_transition: {clip:'rusher_transition',slotId:'MC_RUSHER_TRANSITION',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_transition_mirror: {clip:'rusher_transition_mirror',slotId:'MC_RUSHER_TRANSITION_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_stop_flag: {clip:'rusher_stop_flag',slotId:'MC_RUSHER_STOP_FLAG',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  rusher_stop_flag_mirror: {clip:'rusher_stop_flag_mirror',slotId:'MC_RUSHER_STOP_FLAG_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  stop_45_l: {clip:'stop_45_l',slotId:'MC_STOP_45_L',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  stop_45_l_mirror: {clip:'stop_45_l_mirror',slotId:'MC_STOP_45_L_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  turn_start_l: {clip:'turn_start_l',slotId:'MC_TURN_START_L',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  turn_start_l_mirror: {clip:'turn_start_l_mirror',slotId:'MC_TURN_START_L_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  lateral_run_l: {clip:'lateral_run_l',slotId:'MC_LATERAL_RUN_L',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  lateral_run_l_mirror: {clip:'lateral_run_l_mirror',slotId:'MC_LATERAL_RUN_L_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  snap_stance: {clip:'snap_stance',slotId:'MC_SNAP_STANCE',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  snap_stance_mirror: {clip:'snap_stance_mirror',slotId:'MC_SNAP_STANCE_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  receiver_start: {clip:'receiver_start',slotId:'MC_RECEIVER_START',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  receiver_start_mirror: {clip:'receiver_start_mirror',slotId:'MC_RECEIVER_START_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  juke_rl: {clip:'juke_rl',slotId:'MC_JUKE_RL',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  juke_rl_mirror: {clip:'juke_rl_mirror',slotId:'MC_JUKE_RL_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  front_catch: {clip:'front_catch',slotId:'MC_FRONT_CATCH',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  front_catch_mirror: {clip:'front_catch_mirror',slotId:'MC_FRONT_CATCH_MIRROR',tier:3,layer:'L0_BASE',driveMode:'CRV',fadeIn:.08},
  qb_snap:{clip:'qb_snap',slotId:'QB_QB_SNAP',tier:3,layer:'L0_BASE',driveMode:'PHY',fadeIn:.08},
  qb_signal:{clip:'qb_signal',slotId:'QB_QB_SIGNAL',tier:3,layer:'L0_BASE',driveMode:'PHY',fadeIn:.08},
  qb_motion:{clip:'qb_motion',slotId:'QB_QB_MOTION',tier:3,layer:'L0_BASE',driveMode:'PHY',fadeIn:.08},
  qb_drop:{clip:'qb_drop',slotId:'QB_QB_DROP',tier:3,layer:'L0_BASE',driveMode:'PHY',fadeIn:.08},
  pass_left:{clip:'pass_left',slotId:'QB_PASS_LEFT',tier:3,layer:'L0_BASE',driveMode:'PHY',fadeIn:.08},
  pass_right:{clip:'pass_right',slotId:'QB_PASS_RIGHT',tier:3,layer:'L0_BASE',driveMode:'PHY',fadeIn:.08},
  lob_pass_2:{clip:'lob_pass_2',slotId:'QB_LOB_PASS_2',tier:3,layer:'L0_BASE',driveMode:'PHY',fadeIn:.08},
  idle: {
    clip: 'idle',
    slotId: 'IDLE_ATHLETIC',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.09,
  },
  jog: {
    clip: 'jog',
    slotId: 'LOCO_JOG_FWD',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.09,
    refSpeed: 2.8,
    phaseSyncGroup: 'gait',
  },
  run: {
    clip: 'run',
    slotId: 'LOCO_RUN_SPRINT',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.08,
    refSpeed: 5.4,
    phaseSyncGroup: 'gait',
  },
  backpedal: {
    clip: 'backpedal',
    slotId: 'LOCO_BACKPEDAL',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.09,
    refSpeed: 2.6,
  },
  cut_left: {
    clip: 'cut_left',
    slotId: 'CUT_PLANT_90_L',
    tier: 2,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.08,
  },
  cut_right: {
    clip: 'cut_right',
    slotId: 'CUT_PLANT_90_R',
    tier: 2,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.08,
  },
  juke: {
    clip: 'juke',
    slotId: 'JUKE_HARD_L',
    tier: 3,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.07,
  },
  hop_right: {
    clip: 'hop_right',
    slotId: 'JUKE_HARD_R',
    tier: 3,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.07,
  },
  spin_left: {
    clip: 'spin_left',
    slotId: 'EVADE_HIP_SWIVEL_L',
    tier: 3,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.06,
  },
  spin_right: {
    clip: 'spin_right',
    slotId: 'EVADE_HIP_SWIVEL_R',
    tier: 3,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.06,
  },
  duck: {
    clip: 'duck',
    slotId: 'EVADE_DUCK_STEP',
    tier: 3,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.08,
  },
  pass: {
    clip: 'pass',
    slotId: 'QB_THROW',
    tier: 4,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.08,
  },
  catch: {
    clip: 'catch',
    slotId: 'CATCH_IN_STRIDE_MID',
    tier: 3,
    layer: 'L1_UPPER_MASK',
    driveMode: 'MSK',
    fadeIn: 0.07,
    upperMaskAllowed: true,
  },
  one_hand: {
    clip: 'one_hand',
    slotId: 'CATCH_ONE_HAND_STREET',
    tier: 3,
    layer: 'L1_UPPER_MASK',
    driveMode: 'MSK',
    fadeIn: 0.07,
    upperMaskAllowed: true,
  },
  jump_catch: {
    clip: 'jump_catch',
    slotId: 'CATCH_HIGH_JUMP',
    tier: 4,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.08,
  },
  flag: {
    clip: 'flag',
    slotId: 'DEF_PULL_REACH',
    tier: 3,
    layer: 'L1_UPPER_MASK',
    driveMode: 'MSK',
    fadeIn: 0.06,
    upperMaskAllowed: true,
  },
  dive: {
    clip: 'dive',
    slotId: 'DEF_PULL_DIVE',
    tier: 4,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.07,
  },
  recover: {
    clip: 'recover',
    slotId: 'RECOVERY_GETUP',
    tier: 4,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.1,
  },
  snap: {
    clip: 'snap',
    slotId: 'STANCE_CENTER_SNAP',
    tier: 4,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.08,
  },
  quick_pass: {
    clip: 'quick_pass',
    slotId: 'QB_THROW_SHORT',
    tier: 4,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.06,
  },
  lob_pass: {
    clip: 'lob_pass',
    slotId: 'QB_THROW_DEEP',
    tier: 4,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.07,
  },
  back_turn: {
    clip: 'back_turn',
    slotId: 'TURN_HIP_FLIP',
    tier: 2,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.07,
  },
  low_catch: {
    clip: 'low_catch',
    slotId: 'CATCH_LOW_BULLET',
    tier: 3,
    layer: 'L1_UPPER_MASK',
    driveMode: 'MSK',
    fadeIn: 0.06,
    upperMaskAllowed: true,
  },
  wr_stance: {
    clip: 'wr_stance',
    slotId: 'STANCE_WR_2PT',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.14,
  },
  cb_stance: {
    clip: 'cb_stance',
    slotId: 'STANCE_DB_READY',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.14,
  },
  celebrate: {
    clip: 'celebrate',
    slotId: 'CELEB_TD_SHOWCASE',
    tier: 5,
    layer: 'L0_BASE',
    driveMode: 'CRV',
    fadeIn: 0.14,
  },
  reveal_1: {
    clip: 'reveal_1',
    slotId: 'REVEAL_CARD_01',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.16,
  },
  reveal_2: {
    clip: 'reveal_2',
    slotId: 'REVEAL_CARD_02',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.16,
  },
  reveal_3: {
    clip: 'reveal_3',
    slotId: 'REVEAL_CARD_03',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.16,
  },
  reveal_4: {
    clip: 'reveal_4',
    slotId: 'REVEAL_CARD_04',
    tier: 1,
    layer: 'L0_BASE',
    driveMode: 'PHY',
    fadeIn: 0.16,
  },
};

const UPPER_BODY_PATTERN = /(Spine|Chest|Neck|Head|Shoulder|Arm|ForeArm|Hand|Thumb|Index|Middle|Ring|Pinky|Finger)/i;
const EXCLUDE_LOWER_PATTERN = /(Hips|Pelvis|UpLeg|Leg|Foot|Toe|Flag)/i;

/**
 * 44047200 §5.1 Upper-Body Bone Masking for Three.js AnimationMixer:
 * Clones only Spine/Chest/Neck/Head/Arm/Hand tracks into an overlay clip so
 * catching in stride and reaching for a flag never freeze leg locomotion!
 */
export function createUpperBodyClip(source: AnimationClip): AnimationClip | null {
  const tracks = source.tracks.filter((track) => {
    const boneName = track.name.split('.')[0];
    return UPPER_BODY_PATTERN.test(boneName) && !EXCLUDE_LOWER_PATTERN.test(boneName);
  });
  if (tracks.length === 0) return null;
  return new AnimationClip(`${source.name}__upper`, source.duration, tracks.map((t) => t.clone()));
}

/** Procedural banking & pitch limits calibrated from 44047200 §2.1 & §5.3 */
export const PROCEDURAL_RIG = {
  maxBankRad: 0.28, // ±16° natural turn banking
  bankGain: 0.036,
  maxDrivePitchRad: 0.16, // +9° sprint drive forward lean
  maxBrakePitchRad: -0.12, // -7° hard deceleration lean back
  maxHeadLookYaw: 1.05, // ±60° neck safety clamp (matches FF receiver_head_look.gd)
  smoothRate: 10.5,
} as const;
