import {compileDefense} from '../../defense/CustomDefenseExecutor';
import {compactDepth,RED_ZONE} from '../../defense/RedZoneDefenseAI';
import type {CustomDefensivePlay} from '../../playbook/customDefenseTypes';
import { closestDefender, DEFENSE_CONTROL, flagAssist, interceptionCandidate, interceptionGrade, interceptionOutcome, type InterceptionGrade, type InterceptionOutcome } from '../defense_control';
import {RushLaneAvoidance} from '../rush_lane_avoidance';
import {GAMEPLAY_V21} from '../gameplay_v21';
import {AICoach,MatchAnalytics} from '../ai/coach';
import {DefensiveCoordinator, type Observation} from '../ai/coordinator';
import {sampleRoot} from '../simulation';
import {sampleGodotPass,chooseQbPass} from '../passing';
import type {MatchCue} from '../match_recordings';
import type { ClipSpec, MotionKind, PlayerIntent, Team, Vec2 } from '../../contracts';
import { FOAM_PIT_MOTIONS, FOAM_PIT_TIMING, isFoamPitMotion, type FoamPitMotion } from '../../contracts/foam_pit';
import { classifyRightStickTier, type GestureMeta, type StickGesture } from '../../controllers/stick_gestures';
import { COLLISION_CONFIG, createCollisionResult, solvePlayerCollisions } from '../../simulation/PlayerCollisionSolver';
import { angleDelta, clamp, createPlayer, effectiveMaxSpeed, stepPlayer, type PlayerState } from '../simulation';
import { MOVE } from '../movement';
import {
  BLITZ_DEPTH_YARDS,
  buildRouteWaypoints,
  clampToZone,
  DEFENSE_PLANS,
  detectRouteCuts,
  FIELD_YARD,
  getDefensePlan,
  getOffensePlay,
  isRedZone,
  mirrorDefensePlan,
  mirrorOffensePlay,
  OFFENSE_PLAYS,
  OFFENSE_SLOTS,
  pickAiDefense,
  pickAiOffense,
  pickRedZoneDefense,
  RED_ZONE_GOAL_LINE_YARDS,
  redZoneMaxDepthYards,
  zoneContainsPoint,
  type DefensePlan,
  type DefenseSlot,
  type OffensePlaySpec,
  type RouteCut,
} from '../playbook';
import { computeReceiverOpenness, PASS_RANGE_LIMITS, solvePassTrajectory, sweptFlagContact } from '../passing';
import {
  createSteeringOutput,
  OpenSpaceCarrierSteering,
  type CarrierKinematicSample,
} from '../../ai/OpenSpaceCarrierSteering';
import {
  canReceiveBall,
  isBannedMotionClip,
  JUMP_CATCH_HEIGHT_RANGE,
  JUMP_CATCH_PRE_TAKEOFF_SECONDS,
  prepareReceptionClock,
  receivingLateral,
  receptionContact,
  rollCatchHeight,
  sanitizeMotionClip,
  selectReception,
  selectReceptionMotion,
} from '../../logic/receiving';
import {
  findZoneCell,
  mirrorPlay,
  normalizeCustomPlay,
  playPointToWorld,
  zoneCellToWorldRect,
  type CustomOffensivePlay,
  type CustomPlayerRole,
} from '../../playbook/customPlayTypes';
import {
  canForwardPass,
  constrainQbRun,
  createDefaultRosters,
  createFlagState,
  createQbState,
  DEFAULT_FLAG_CONFIG,
  LineupController,
  netYards,
  observeBallCrossing,
  pullFlag,
  recordDefenderTouch,
  recordExchange,
  SkillCooldowns,
  type EditableTactic,
  type FlagSide,
  type FlagState,
  type QbState,
  type StatEvent,
} from '../../logic';

export const FIELD = { halfWidth: 13.35, halfLength: 29.75, goal: 21.25, yard: FIELD_YARD };

/** Snappy high-tempo speed baseline (scaled cleanly with fast action cadence) */
const SPEED = {
  matchScale: 1.06 * GAMEPLAY_V21.normalRun,
  defender: 6.20, // +9.7% average defensive pursuit speed boost (+8%..+12%)
  receiver: 6.2,
  carrier: 5.75,
} as const;
export const TD_CELEBRATION_CONFIG = {
  minDepthYards: 2.5,
  maxDepthYards: 7.0,
  boundaryMarginMeters: 1.2,
  christmasDiversCount: 3,
  approachTrailYards: 8,
  wallTopY: 0.67,
  wallFrontZ: (17.75 - 1.02) * (FIELD.halfLength / 16.5),
  pitCenterZ: 17.75 * (FIELD.halfLength / 16.5),
  foamSurfaceY: 0.44,
  launchOffsetFromWall: 1.10,
  lanesX: [-1.6, 0.0, 1.6] as readonly number[],
  staggerSeconds: [0.0, 0.22, 0.42] as readonly number[],
  vaultApexClearance: 0.90,
  pitSettleY: 0.28,
} as const;
export const EVASION_CONFIG = {
  activeWindowStart: 0.08,
  activeWindowEnd: 0.48,
  dodgeRate: .52, repeatDodgeMultiplier: .55, dodgeDecaySeconds: 1.25,
  duckDodgeRate: 0.0, // Nerfed: duck walk grants ZERO dodge protection (more vulnerable to flag pulls)
  duckFlagRadiusBoost: 0.22, // +22% larger flag-pull hit radius during duck + 0.15s recovery (+18%..+25%)
  duckFlagAccuracyBoost: 0.18, // +18% defense flag-pull success rate boost during duck (+15%..+20%)
  duckPostRecoverySeconds: 0.15, // 0.15s post-duck vulnerability window
  radiusShrinkMeters: 0.28,
  closePullAccuracy: .94,
} as const;
export const QB_DROP_SECONDS = 0.55;
export function hasActivePlayerMoveInput(move: Vec2): boolean {
  return Math.hypot(move.x, move.z) > .12;
}
const COVERAGE_CUSHION_YARDS = 3;
const COVERAGE_TURN_HOLD = 0.24;

/** Full post-release touchdown celebration duration (seconds) before replay or next play reset. */
export const TD_CELEBRATION_DURATION_SECONDS = 2.0;

/** Reload cooldown (seconds) required after a Duck Step finishes before it can be triggered again (replaces 1-per-down lock). */
export const DUCK_RETRIGGER_COOLDOWN_SECONDS = 1.0;
export const DUCK_RELOAD_COOLDOWN_SECONDS = DUCK_RETRIGGER_COOLDOWN_SECONDS;

/**
 * Resolves true top-down 360° (stick) or 8-way (PC keyboard) dive direction in field world coordinates:
 * - Screen up (-Y) -> forward (-Z when screenDir=1), down (+Y) -> (+Z), left (-X) -> (-X), right (+X) -> (+X).
 * - If no input vector OR input angle is within < 35° of a nearby carrier's predicted hips, gently magnetizes aim toward lead!
 */
export function resolveTopDownDiveDirection(
  inputVec: { x: number; y: number } | undefined,
  screenDir: number,
  carrierDelta?: { x: number; z: number; vx?: number; vz?: number },
): Vec2 {
  const s = screenDir >= 0 ? 1 : -1;
  let hasInput = false;
  let dirX = 0;
  let dirZ = -s;
  if (inputVec) {
    const len = Math.hypot(inputVec.x, inputVec.y);
    if (len > 0.1) {
      hasInput = true;
      dirX = (inputVec.x / len) * s;
      dirZ = (inputVec.y / len) * s;
    }
  }
  if (carrierDelta) {
    const leadX = carrierDelta.x + (carrierDelta.vx ?? 0) * 0.13;
    const leadZ = carrierDelta.z + (carrierDelta.vz ?? 0) * 0.13;
    const leadDist = Math.hypot(leadX, leadZ);
    const rawDist = Math.hypot(carrierDelta.x, carrierDelta.z);
    if (leadDist > 0.01) {
      const aimX = leadX / leadDist;
      const aimZ = leadZ / leadDist;
      if (!hasInput) {
        return { x: aimX, z: aimZ };
      }
      // Within 35° cone (cos 35° ≈ 0.819) of nearby carrier -> gentle magnetic aim assist!
      const dot = dirX * aimX + dirZ * aimZ;
      if (rawDist <= 4.6 && dot >= Math.cos((35 * Math.PI) / 180)) {
        const bx = dirX * 0.35 + aimX * 0.65;
        const bz = dirZ * 0.35 + aimZ * 0.65;
        const bLen = Math.max(0.001, Math.hypot(bx, bz));
        return { x: bx / bLen, z: bz / bLen };
      }
    }
  }
  return { x: dirX, z: dirZ };
}

/** Pre-arrival span (seconds) in which a targeted receiver automatically turns to face the oncoming ball. */
export const TURN_TO_BALL_WINDOW_SECONDS = 0.35;

/** Forward hand-plane catch offset (meters) in front of the receiver's facing chest (zero ball-through-body). */
export const CATCH_HAND_FORWARD_OFFSET_METERS = 0.38;
const DEEP_TRACK_YARDS = 20;
const DEEP_TRACK_SECONDS = .65;
const DEEP_RECEIVE_MIN_DOT = Math.cos(55 * Math.PI / 180);

/** Post-catch two-hand cradle transition (seconds) before smoothly tucking into CARRY_TUCK. */
export const CATCH_CRADLE_TRANSITION_SECONDS = 0.18;

/** Run play explosion, defense recognition delay, and IFAF No-Screening timing constants. */
export const RUN_PLAY_CONFIG = {
  recognitionDelaySeconds: 0.38,          // 0.30s ~ 0.45s non-rush defender play-recognition delay
  burstDurationSeconds: 0.70,             // 0.65s ~ 0.75s post-handoff launch acceleration burst
  burstPeakBoost: 0.20,                   // +20% peak burst speed (18% ~ 22%), smoothly decaying
  firstDefenderBurstSeconds: 1.20,        // first 1.2s post-handoff first-defender juke eligibility
  firstDefenderTriggerMeters: 2.60,       // trigger crisp burst cut when first defender < 2.6m ahead
  insideDrawHesitateSeconds: 0.22,        // brief play-action pause on Inside Zone / Draw
  ifafBrakeSeconds: 0.25,                 // 0.20s ~ 0.30s smooth brake to full stop on IFAF_FREEZE_NO_SCREEN
  ifafRunFreezeAfterHandoffSeconds: 0.90, // freeze teammates when RB crosses LOS OR 0.9s after handoff
  ifafYieldRadiusMeters: 1.40,            // passive non-blocking sidestep trigger radius
  ifafMaxYieldOffsetMeters: 0.48,         // tiny half-step yield strictly away from pursuing defender
} as const;

/** Tiered catch probability thresholds & tuning (short pass <=10 yds, open >=2.5 / >=3.5 yds, tight <1.5 yds). */
export const CATCH_PROBABILITY_CONFIG = {
  shortPassMaxYards: 10.0,
  tightCoverageYards: 1.5,
  openReceiverYards: 2.5,
  wideOpenReceiverYards: 3.5,
  shortPassMinRate: 0.92,
  shortPassMaxRate: 0.96,
  openMinRate: 0.96,
  openMaxRate: 0.98,
  wideOpenMinRate: 0.99,
  wideOpenMaxRate: 1.0,
  homingFinalWindowSeconds: 0.25,
  shortOpenMagnetBonusMeters: 0.36,
} as const;

export interface CatchProbabilityInput {
  passDistYards: number;
  nearestDefenderDistYards: number;
  catchKind: MotionKind;
  nearSideline: boolean;
}

/**
 * Pure tiered catch success probability model:
 * - Wide open (>= 3.5 yds): 99% ~ 100% (100% on short passes <= 10 yds)
 * - Clearly open (2.5 ~ 3.5 yds): 96% ~ 98%
 * - Short pass (<= 10 yds) with >= 1.5 yds separation: 92% ~ 96%
 * - Tight coverage (< 1.5 yds): preserves realistic contested drops, one-hand grabs, PBU & INTs
 */
export function computeCatchProbability(input: CatchProbabilityInput): number {
  const { passDistYards, nearestDefenderDistYards, catchKind, nearSideline } = input;
  const isShortPass = passDistYards <= CATCH_PROBABILITY_CONFIG.shortPassMaxYards;
  const toughPenalty =
    catchKind === 'one_hand' ? 0.012 : catchKind === 'jump_catch' ? 0.008 : catchKind === 'low_catch' ? 0.006 : 0;
  const sidelineTrim = nearSideline ? 0.006 : 0;

  if (nearestDefenderDistYards >= CATCH_PROBABILITY_CONFIG.wideOpenReceiverYards) {
    if (isShortPass && !nearSideline && catchKind === 'catch') return 1.0;
    return clamp(0.998 - toughPenalty * 0.5 - sidelineTrim * 0.5, 0.99, 1.0);
  }
  if (nearestDefenderDistYards >= CATCH_PROBABILITY_CONFIG.openReceiverYards) {
    const t = clamp(
      (nearestDefenderDistYards - CATCH_PROBABILITY_CONFIG.openReceiverYards) /
        (CATCH_PROBABILITY_CONFIG.wideOpenReceiverYards - CATCH_PROBABILITY_CONFIG.openReceiverYards),
      0,
      1,
    );
    const base = 0.968 + t * 0.012 + (isShortPass ? 0.005 : 0);
    return clamp(base - toughPenalty - sidelineTrim, 0.96, 0.98);
  }
  if (isShortPass && nearestDefenderDistYards >= CATCH_PROBABILITY_CONFIG.tightCoverageYards) {
    const t = clamp(
      (nearestDefenderDistYards - CATCH_PROBABILITY_CONFIG.tightCoverageYards) /
        (CATCH_PROBABILITY_CONFIG.openReceiverYards - CATCH_PROBABILITY_CONFIG.tightCoverageYards),
      0,
      1,
    );
    const base = 0.928 + t * 0.032;
    return clamp(base - toughPenalty * 1.2 - sidelineTrim * 1.2, 0.92, 0.96);
  }

  // Medium/long moderate separation (1.5 ~ 2.5 yds) OR tight coverage (< 1.5 yds)
  let dropChance = 0.06;
  if (nearestDefenderDistYards < CATCH_PROBABILITY_CONFIG.tightCoverageYards) {
    const tightness = clamp(
      (CATCH_PROBABILITY_CONFIG.tightCoverageYards - nearestDefenderDistYards) /
        CATCH_PROBABILITY_CONFIG.tightCoverageYards,
      0,
      1,
    );
    dropChance += 0.16 + tightness * 0.18;
  } else {
    dropChance += 0.04;
  }
  if (catchKind === 'one_hand') dropChance += 0.14;
  else if (catchKind === 'jump_catch') dropChance += 0.10;
  else if (catchKind === 'low_catch') dropChance += 0.08;
  if (nearSideline) dropChance += 0.06;
  if (passDistYards > 24) dropChance += 0.10;
  else if (passDistYards > 16) dropChance += 0.05;
  return clamp(1 - Math.min(0.62, dropChance), 0.38, 0.94);
}

/** Skill cooldown and reception odds by tier. Pull distances are shared in DEFENSE_CONTROL. */
export const STARS = [
  { cooldown: 2.35, oneHand: 0, fancy: 0, intercept: 0.04, breakup: 0.28 },
  { cooldown: 2.05, oneHand: 0.14, fancy: 0, intercept: 0.1, breakup: 0.44 },
  { cooldown: 1.85, oneHand: 0.36, fancy: 0.16, intercept: 0.18, breakup: 0.58 },
] as const;

/** Map defense player slot indices [0..4] to FF roles so index 0 is central LB/rusher (human default on defense). */
export const DEF_SLOT_BY_INDEX: readonly DefenseSlot[] = ['LB', 'CB1', 'CB2', 'SS', 'FS'];

type Phase = 'ready' | 'live' | 'flight' | 'dead' | 'over';
interface Attempt {
  player: number;
  elapsed: number;
  contact: number;
  done: boolean;
  dive: boolean;
  direction: Vec2;
  assistedOwner?: number;
}
export interface InterceptionPrompt {
  readonly id: number;
  readonly defender: number;
  readonly point: { x: number; y: number; z: number };
  readonly at: number;
  readonly window: number;
}
export interface InterceptionFeedback {
  id: number;
  point: InterceptionPrompt['point'];
  grade: InterceptionGrade;
  outcome: InterceptionOutcome;
  tooEarly?: boolean;
}
interface Flight {
  crossedLos?: boolean;
  opportunity?: Omit<InterceptionPrompt, 'window'>;
  interceptionPoint?: { point: InterceptionPrompt['point']; at: number } | null;
  promptSpent?: boolean;
  prompt?: InterceptionPrompt;
  response?: { prompt: InterceptionPrompt; grade: InterceptionGrade; outcome: InterceptionOutcome };
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  elapsed: number;
  duration: number;
  arcHeight: number;
  drag:number;
  gravityScale:number;
  high: boolean;
  charge: number;
  target: number;
  catchKind: MotionKind;
  catchMotion?: MotionKind;
  anticipated: boolean;
  tested: Set<number>;
  throwAway?: boolean;
  isJumpCatch?: boolean;
  underthrown?: boolean;
  forcedLob?: boolean;
  handOffsetApplied?: boolean;
}
interface PendingPass {
  rangeLimited?: boolean;
  target: number;
  elapsed: number;
  release: number;
  charge: number;
  throwAway?: boolean;
  throwAwayTarget?: Vec2;
  forceJumpCatch?: boolean;
}
interface RouteRuntime {
  points: Vec2[];
  index: number;
  cuts: RouteCut[];
  nextCut: number;
  endPause: number;
  exitDir: Vec2;
  customRole?: CustomPlayerRole;
  isCurveOnly?: boolean;
}
export interface MatchPlayer extends PlayerState {
  gestureWindowUntil: number;
  slot: number;
  stars: 1 | 2 | 3;
  evadeUntil: number;
  evadeStartTime: number;
  lastDodge?: number;
  diveReadyAt?: number;
  lastEvasionMoveId?: string;
  skillLockUntil: number;
  duck: boolean;
  duckClock: number;
  duckDuration: number;
  duckCooldownUntil: number;
  /** Live remaining seconds on the 1.0s duck walk reload cooldown (0 when ready). */
  duckWalkCooldownRemaining: number;
  /** Historical telemetry flag (per-down cap removed in favor of 1.0s reload cooldown). */
  duckWalkUsedThisDown: boolean;
  /** Timestamp until which the player stays vulnerable to expanded flag-pull hitbox (during duck + 0.15s recovery). */
  duckVulnerableUntil: number;
  recovery: number;
  recoveryChaseUntil: number;
  receiving?: { serial: number; contact: number; rate: number };
  attempt?: Attempt;
  diveCatch?: { elapsed: number; duration: number; dir: Vec2; used: boolean };
  /** IFAF Illegal-Screening prevention state for non-carrier offensive teammates. */
  ifafFreezeState?: 'NONE' | 'BRAKING' | 'FROZEN' | 'YIELDING';
  ifafFreezeTimer?: number;
  ifafAnchorX?: number;
  ifafAnchorZ?: number;
}

export type HighlightEventType =
  | 'touchdown'
  | 'yac_gain'
  | 'one_hand_catch'
  | 'dive_catch'
  | 'interception'
  | 'pass_breakup'
  | 'diving_flag_pull'
  | 'sack'
  | 'throw_away';

export interface HighlightEvent {
  type: HighlightEventType;
  actorId: string;
  actorIndex: number;
  secondaryActorIndex?: number;
  position: { x: number; y: number; z: number };
  title: string;
  subtitle: string;
  tone: 'gold' | 'cobalt' | 'coral' | 'plum' | 'xmas';
  yards?: number;
  yacYards?: number;
}

export interface LooseBallState {
  reason: '传球未完成' | '破坏传球' | '弃球出界' | '达阵砸球' | '达阵抛球' | '抄截抛球' | '死球放球';
  velocity: { x: number; y: number; z: number };
  spin: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number };
  elapsed: number;
  duration: number;
  bounces: number;
  battedBy?: number;
  /** True when ball was spiked/tossed/dropped after play ended (advances during dead phase without re-ending play). */
  decorative?: boolean;
}

export interface DeadBallReleaseState {
  actorIndex: number;
  kind: 'td_spike' | 'td_toss' | 'int_toss' | 'flag_drop';
  releaseDelay: number;
  released: boolean;
  pendingCelebration?: MotionKind;
}

export class MatchRules {
  slotIntents: ReadonlyMap<number, PlayerIntent> = new Map();
  externalControllers=false;
  protected networkPlayCalls?: {offense?: string; defense?: string};
  protected networkSnap = false;
  players: MatchPlayer[] = [];
  phase: Phase = 'ready';
  possession: Team = 'home';
  controlled = 0;
  down = 1;
  los = 17;
  firstDown = 0;
  score = { home: 0, away: 0 };
  half = 1;
  halfSeconds=90;
  clock = 90;
  playClock = 0;
  phaseClock = 0;
  totalTime = 0;
  lastResult = '';
  lastPlayYards = 0;
  message = '点按右摇杆开球';
  lastAction = '';
  owner: number | null = 0;
  ball = { x: 0, y: 1, z: 0 };
  flight?: Flight;
  looseBall?: LooseBallState;
  deadBallRelease?: DeadBallReleaseState;
  /** True during the full 2.0-second touchdown celebration following ball release. */
  tdCelebrationActive = false;
  /** Player index of the touchdown scorer currently celebrating (-1 when inactive). */
  tdCelebrationActor = -1;
  /** Elapsed seconds of the 2.0s TD celebration (counts strictly after ball release). */
  tdCelebrationElapsed = 0;
  /** Flips true once the full 2.0s TD celebration completes, signaling ImpactReplayDirector to fire cleanly. */
  tdCelebrationCompleted = false;
  venueHasFoamPit = false;
  tdRunIn?: { actorIndex: number; targetX: number; targetZ: number; arrived: boolean; elapsed: number; maxRunTime: number };
  tdFoamDivers?: { actorIndex: number; targetX: number; targetZ: number; pitLandingZ: number; endSign: -1 | 1; clip: MotionKind; stagger: number; waitClock: number; state: 'run' | 'stagger' | 'dive' | 'done' | 'skipped'; diveElapsed: number; peakVaultY: number; landed: boolean }[];
  /** Indices of the 2 closest offensive teammates currently trail-running behind a TD-bound carrier on Christmas stadium. */
  tdTrailTeammates: number[] = [];
  setVenueHasFoamPit(hasPit: boolean): void { this.venueHasFoamPit = hasPit; }
  /** Remaining seconds of two-hand CATCH_HOLD cradle (0.15s normal catch, 0.35s interception). */
  catchHoldRemaining = 0;
  catchHoldActor = -1;
  private releaseHandOrigin?: { x: number; y: number; z: number };
  pendingPass?: PendingPass;
  /** Default human-controlled defense slot index (0=LB, 1=CB1, 2=CB2, 3=SS, 4=FS). MatchGame sets 3 (SS). */
  defaultDefenseSlot = 0;
  /** Extra pre-snap settle buffer in seconds before AI QB snaps (MatchGame enables 1.0s buffer). */
  preSnapBufferSeconds = 0;
  /** Hook for rich left-banner highlight callouts & Round-3 Highlight Close-Up Replay. */
  onHighlightEvent?: (event: HighlightEvent) => void;
  /** Hook fired when a loose/incomplete/batted football bounces on the turf (for dust VFX). */
  onBallBounce?: (x: number, z: number, strength: number) => void;
  /** Hook fired when RB launch burst or hard open-space cut kicks up lightweight turf dust. */
  onTurfDust?: (x: number, z: number, strength: number) => void;
  passed = false;
  extra = false;
  playSerial = 0;

  // Codex Wave 1 pure logic integration: 10-player independent rosters, two-flag state, QB IFAF lock & skill cooldowns
  readonly lineupController = new LineupController(createDefaultRosters(), 'home');
  carrierFlags: FlagState = createFlagState('0');
  droppedFlags: { side: FlagSide; x: number; y: number; z: number; carrierIndex?: number; defenderIndex?: number }[] = [];
  qbState: QbState = createQbState('0');
  readonly skillCooldowns = new SkillCooldowns();

  // FF Playbook, RB handoff, Close Press & Deep Defense state
  userOffensePlayId = 'mesh';
  userDefensePlanId = 'cover2';
  userOffenseMirrored = false;
  userDefenseMirrored = false;
  autoPlay = false;
  defenseAssist = false;
  defenseAutoPilot = false;
  uniformPlayCalling = false;
  interceptionInteraction = true;
  interceptionFeedback?: InterceptionFeedback;
  private interceptionSerial = 0;

  get localDefense(): boolean { return !this.networkSnap && this.possession === 'away'; }
  get flagReachContactSeconds(): number { return this.specs.get('flag')?.event_seconds ?? .2; }
  private get manualInterception(): boolean {
    return this.interceptionInteraction && this.defenseAssist && this.localDefense && !this.autoPlay && !this.defenseAutoPilot;
  }
  get interceptionPrompt(): InterceptionPrompt | undefined {
    return this.manualInterception ? this.flight?.prompt : undefined;
  }
  get interceptionOpportunity(): Flight['opportunity'] {
    return this.manualInterception && this.flight?.crossedLos ? this.flight.opportunity : undefined;
  }

  respondToInterception(id?: number, interpolation = 0): boolean {
    const f = this.flight, prompt = this.interceptionPrompt;
    if (!f || !prompt || (id !== undefined && id !== prompt.id)) return false;
    const player = this.players[prompt.defender];
    const remaining = prompt.at - f.elapsed - clamp(interpolation, 0, .05);
    const grade = interceptionGrade(remaining);
    const outcome = grade === 'miss' ? 'miss' : interceptionOutcome(grade, player.stars, this.random());
    f.prompt = undefined;
    if (outcome === 'miss') {
      this.visual(player, 'jump_catch');
      this.interceptionFeedback = { id: prompt.id, point: prompt.point, grade, outcome, tooEarly: remaining > DEFENSE_CONTROL.goodTime };
    } else {
      this.syncReception(player, outcome === 'breakup' && this.specs.has('one_hand') ? 'one_hand' : 'jump_catch', Math.max(0, remaining));
      f.response = { prompt, grade, outcome };
      if (grade === 'perfect') {
        this.onDiveJuice?.('perfect_int', prompt.defender);
      }
    }
    return true;
  }

  private findInterceptionPoint(f: Flight): Flight['interceptionPoint'] {
    if (f.to.y > 2.45) return null;
    let lo = 0, hi = f.duration;
    // Solve the descending hand-height crossing. For a jump catch above that
    // plane, use the last playable sample near the receiver's raised hands.
    if (f.to.y < 1.85) for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * .5;
      const sample = sampleGodotPass(f.from, f.to, f.duration, mid, f.drag, f.gravityScale);
      if (sample.position.y > 1.85 || sample.velocity.y > 0) lo = mid;
      else hi = mid;
    }
    const at = hi;
    const sample = sampleGodotPass(f.from, f.to, f.duration, at, f.drag, f.gravityScale).position;
    if ((sample.z - this.los) * this.direction() <= 0) return null;
    return { point: { x: sample.x, z: sample.z, y: clamp(sample.y, 1.4, 1.9) }, at };
  }

  private updateInterception(f: Flight, previousZ: number): boolean {
    if (!this.manualInterception) {
      if (f.opportunity) f.promptSpent = true;
      f.opportunity = undefined;
      f.prompt = undefined;
      f.response = undefined;
      return false;
    }
    const direction = this.direction();
    const crossedNow = !f.crossedLos && (previousZ - this.los) * direction <= 0 && (this.ball.z - this.los) * direction > 0;
    if (crossedNow) f.crossedLos = true;
    if ((f.to.z - this.los) * direction > 0 && !f.promptSpent && !f.opportunity) {
      if (f.interceptionPoint === undefined) f.interceptionPoint = this.findInterceptionPoint(f);
      const prediction = f.interceptionPoint;
      const candidate = prediction && interceptionCandidate(this.players, this.defenseBase, prediction.point,
        prediction.at - f.elapsed, DEFENSE_CONTROL.reachYards * FIELD.yard, (i) => effectiveMaxSpeed(this.players[i]));
      if (prediction && candidate != null && f.crossedLos) {
        f.opportunity = { ...prediction, id: ++this.interceptionSerial, defender: candidate };
        this.controlled = candidate;
      }
    }
    if (crossedNow && !f.opportunity) {
      const nearest = closestDefender(this.players, this.defenseBase, f.to);
      if (nearest !== undefined) this.controlled = nearest;
    }
    if (!f.crossedLos) return false;
    if (f.response && f.elapsed + 1e-6 >= f.response.prompt.at) {
      const { prompt, grade, outcome } = f.response;
      const p = this.players[prompt.defender];
      const reachable = p.recovery <= 0 && !p.action && this.ball.y <= 2.45
        && Math.hypot(p.position.x - this.ball.x, p.position.z - this.ball.z) <= 1.5;
      this.interceptionFeedback = { id: prompt.id, point: prompt.point, grade, outcome: reachable ? outcome : 'miss' };
      f.response = undefined;
      if (reachable && outcome === 'interception') {
        this.catchBall(prompt.defender, true, grade);
        return true;
      }
      if (reachable && outcome === 'breakup') {
        this.syncReception(p, this.specs.has('one_hand') ? 'one_hand' : this.receptionKind(p, this.ball), 0);
        this.startLooseBall('破坏传球', prompt.defender);
        return true;
      }
    }
    if (f.prompt && (f.elapsed > f.prompt.at + DEFENSE_CONTROL.lateTime || f.elapsed >= f.duration)) {
      this.interceptionFeedback = { id: f.prompt.id, point: f.prompt.point, grade: 'miss', outcome: 'miss' };
      f.prompt = undefined;
    }
    const prediction = f.opportunity;
    if (f.promptSpent || !prediction) return false;
    const remaining = prediction.at - f.elapsed;
    if (remaining < DEFENSE_CONTROL.promptMin) { f.opportunity = undefined; f.promptSpent = true; return false; }
    if (remaining > DEFENSE_CONTROL.promptMax) return false;
    const p = this.players[prediction.defender];
    const gap = Math.hypot(p.position.x - prediction.point.x, p.position.z - prediction.point.z);
    if (p.recovery > 0 || p.action || p.attempt || gap > DEFENSE_CONTROL.reachYards * FIELD.yard
      || gap > 1.5 + effectiveMaxSpeed(p) * remaining * .65) return false;
    f.promptSpent = true;
    f.prompt = { ...prediction, window: remaining };
    return false;
  }

  private canDive(p: MatchPlayer): boolean {
    if (p.stars < 2 || !this.specs.has('dive') || this.totalTime < (p.diveReadyAt ?? 0)) return false;
    for (const other of this.players) {
      if (other.team === p.team && (other.action?.kind === 'dive' || other.attempt?.dive)) return false;
    }
    return true;
  }

  private lastChanceDive(p: MatchPlayer, carrier: MatchPlayer, x: number, z: number, gap: number): boolean {
    const d = this.direction(carrier.team);
    const pace = Math.hypot(p.velocity.x, p.velocity.z);
    if (carrier.velocity.z * d < 2 || pace < 2 || (p.velocity.x * x + p.velocity.z * z) < DEFENSE_CONTROL.diveMinAlignment * pace * gap) return false;
    // Keep running if a normal stride closes the gap or another defender has the lane.
    const closing = ((p.velocity.x - carrier.velocity.x) * x + (p.velocity.z - carrier.velocity.z) * z) / gap;
    if (gap - closing * DEFENSE_CONTROL.strideSeconds <= DEFENSE_CONTROL.pullRange) return false;
    const goalGap = FIELD.goal - carrier.position.z * d;
    for (const help of this.players) {
      if (help === p || help.team !== p.team || help.recovery > 0 || help.action || help.staggerTimer > 0) continue;
      const ahead = (help.position.z - carrier.position.z) * d;
      const lateral = Math.abs(help.position.x - carrier.position.x);
      if (Math.hypot(ahead, lateral) <= DEFENSE_CONTROL.pullRange) return false;
      if (ahead > 0 && ahead <= goalGap + .5 && lateral <= Math.min(5, 1.35 + ahead * .7)) return false;
    }
    return true;
  }

  private autoPullFlag(id: number): void {
    if (this.phase !== 'live' || this.owner === null) return;
    const p = this.players[id], carrier = this.players[this.owner];
    if (p.team === carrier.team || p.cooldown > 0 || p.action || p.recovery > 0 || p.attempt
      || this.snapElapsed < this.snapReceiveSeconds) return;
    const x = carrier.position.x - p.position.x, z = carrier.position.z - p.position.z;
    const gap = Math.hypot(x, z);
    if (gap <= DEFENSE_CONTROL.pullRange) {
      this.attemptFlag(id, 'up', true, true);
    } else if (gap <= DEFENSE_CONTROL.diveRange && this.lastChanceDive(p, carrier, x, z, gap)) {
      this.attemptFlag(id, 'up', true, true, true);
    }
  }

  guidedSnap = false;
  guideMove?: (intent: PlayerIntent) => void;
  guidePass?: (target: number, charge: number) => boolean;
  activeOffensePlay: OffensePlaySpec = getOffensePlay('mesh');
  activeDefensePlan: DefensePlan = getDefensePlan('cover2');
  closePressDefense = true;
  rbExchangeRadius = 1.25;
  handoffDone = false;
  rbTask: 'none' | 'approach' | 'carrying' | 'cancelled' = 'none';
  rbIndex = -1;
  snapElapsed = 0;
  // Wave 2 custom edited offense tactic + authoritative stat/audio event hooks
  customOffenseTactic?: EditableTactic;
  activeCustomPlay?: CustomOffensivePlay;
  firstSnapReceiverId = 0;
  hasHandedOffOrLateraledBehindLOS = false;
  hasThrownForwardPass = false;
  private customRoles = new Map<number, CustomPlayerRole>();
  private customZones = new Map<number, { minX: number; maxX: number; minZ: number; maxZ: number }>();

  private qbDropCancelled = false;
  private activeQuarterbackSlot=0;
  private backwardPassUsed=false;
  private exchangeFlight?:{from:{x:number;y:number;z:number};to:{x:number;y:number;z:number};elapsed:number;duration:number;source:number;target:number};
  private returnExchangeAt=-1;
  transferState:'SNAP_IN_FLIGHT'|'QB1_POSSESSION'|'HANDOFF'|'BACKWARD_PASS'|'QB2_POSSESSION'|'FORWARD_PASS'|'BALL_CARRIER'|'DEAD_BALL'='QB1_POSSESSION';
  readonly rushLanes=new RushLaneAvoidance();
  readonly flagDebug={requests:0,resolutions:0,lastRequester:-1,lastRange:0,lastResult:''};
  get snapReceiveSeconds(){return .5+Math.max(0,(this.activeOffensePlay.snapDepth??3)-3)*.045;}
  get snapDepthYards(){return Math.abs(this.players[this.offenseBase+1].position.z-this.players[this.quarterback].position.z)/FIELD.yard;}

  onStatEvent?: (event: StatEvent) => void;
  onRecordedCue?: (cue:MatchCue,playerIndex?:number)=>void;
  /** Restrained juice hook: fires on 3-tier evasion swish, high-speed dive launch/pull, or perfect INT. */
  onEvasionJuice?: (tier: 1 | 2 | 3, moveId: string, actorIndex: number) => void;
  onDiveJuice?: (kind: 'launch' | 'flag_pull' | 'perfect_int', actorIndex: number) => void;
  /** Live diegetic turf micro-cue telemetry (Module 4.2). */
  openLaneCueTimer = 0;
  openLaneCueDir: Vec2 = { x: 0, z: -1 };
  blockedLaneCueTimer = 0;
  blockedLaneCueDir: Vec2 = { x: 0, z: -1 };
  private collisionResult = createCollisionResult();
  private activePassId?: string;
  private activePassStartZ = 0;
  private activePassCatchZ = 0;
  private activePassCompleted = false;
  private flagPullSeq = 0;

  readonly aiCoach=new AICoach();
  readonly aiAnalytics=new MatchAnalytics();
  private coachContext(){const d=this.direction();return {down:this.down,distance:this.distanceYards,goalDistance:(d*FIELD.goal-this.los)*d/FIELD.yard,lead:this.score[this.possession]-this.score[this.possession==='home'?'away':'home'],seconds:this.clock,noRun:this.defensiveCoordinator.rules.noRun(this.los,d,FIELD.goal,FIELD.yard),history:this.aiAnalytics};}
  readonly defensiveCoordinator=new DefensiveCoordinator();
  aiV2=true;
  private aiDecisionAt=0;
  private aiDecisionPhase='';
  private aiDecisionOwner:number|null=null;
  private observedBallVelocity={x:0,y:0,z:0};
  private observedBallAcceleration={x:0,y:0,z:0};
  private observeDefense(): Observation {
    const d = this.direction();
    const runRecognized =
      this.passed ||
      this.activeOffensePlay.kind !== 'run' ||
      (this.handoffDone && this.totalTime >= this.runRecognitionAt);
    return {
      now: this.totalTime,
      los: this.los,
      direction: d,
      lateralSign: d < 0 ? 1 : -1,
      yard: FIELD.yard,
      halfWidth: FIELD.halfWidth,
      halfLength: FIELD.halfLength,
      goal: FIELD.goal,
      phase: this.phase,
      plan: this.activeDefensePlan,
      receivers: this.players.slice(this.offenseBase + 1, this.offenseBase + 5),
      defenders: this.players.slice(this.defenseBase, this.defenseBase + 5),
      qb: this.players[this.quarterback],
      holder: this.owner === null ? undefined : this.players[this.owner],
      passed: this.passed || !!this.exchangeFlight,
      exchanged: this.handoffDone,
      runRecognized,
      ball: this.ball,
      flight: this.flight
        ? { position: this.ball, velocity: this.observedBallVelocity, acceleration: this.observedBallAcceleration }
        : undefined,
    };
  }
  private routes = new Map<number, RouteRuntime>();
  private flightGoals = new Map<number, Vec2>();
  private flightAssignWait = 0;
  private rbLane: Vec2 = { x: 0, z: -1 };
  private rbFeintWait = 0;
  private rbBurstUntil = -1;
  private rbHandoffTime = -1;
  private rbFirstCutUsed = false;
  private runRecognitionAt = -1;
  private ifafFreezeTriggered = false;
  private readonly carrierSteering = new OpenSpaceCarrierSteering();
  private readonly steeringOut = createSteeringOutput();
  private readonly steeringCarrierSample: CarrierKinematicSample = { x: 0, z: 0, vx: 0, vz: 0 };
  private readonly steeringDefSamples: CarrierKinematicSample[] = Array.from({ length: 5 }, () => ({
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
  }));
  private resultApplied = false;
  private rng: number;
  private returning = false;
  private halfPending = false;
  private aiPassAt = 2.3;
  private aiReleaseSeconds=0;
  private prevHumanStickActive = false;
  private slotStickActive = new Map<number,boolean>();
  private recentAiOffense: string[] = [];
  private recentAiDefense: string[] = [];
  private aiIntents: PlayerIntent[] = Array.from({ length: 10 }, () => ({ move: { x: 0, z: 0 }, sprint: true }));

  constructor(readonly specs: ReadonlyMap<MotionKind, ClipSpec>, seed = 20261206) {
    this.rng = seed;
    this.defensiveCoordinator.setSeed(seed);
    for (let i = 0; i < 10; i++) {
      const p = createPlayer(String(i), i < 5 ? 'home' : 'away', 0, 0);
      this.players.push({
        ...p,
        bounds: { x: FIELD.halfWidth + 0.7, z: FIELD.halfLength + 0.7 },
        gestureWindowUntil: 0,
        slot: i % 5,
        stars: 3 as 1 | 2 | 3,
        evadeUntil: 0,
        evadeStartTime: -10,
        lastEvasionMoveId: undefined,
        skillLockUntil: 0,
        duck: false,
        duckClock: 0,
        duckDuration: 0,
        duckCooldownUntil: 0,
        duckWalkCooldownRemaining: 0,
        duckWalkUsedThisDown: false,
        duckVulnerableUntil: -10,
        recovery: 0,
        recoveryChaseUntil: -1,
      });
    }
    this.lineup();
  }

  /** Maps active pitch array index (0..9) to persistent Wave 1 roster ID (never array index). */
  stablePlayerId(index: number): string {
    const p = this.players[index];
    if (!p) return 'home-O-QB';
    const isOff = p.team === this.possession;
    if (isOff) {
      return `${p.team}-O-${OFFENSE_SLOTS[p.slot] ?? 'QB'}`;
    }
    return `${p.team}-D-${DEF_SLOT_BY_INDEX[p.slot] ?? 'LB'}`;
  }

  /** Applies a custom edited offense tactic from Codex's TacticEditor! */
  setCustomOffenseTactic(tactic?: EditableTactic): void {
    this.activeCustomPlay = undefined;
    this.customOffenseTactic = tactic;
    if (tactic) this.userOffensePlayId = tactic.id;
    if (this.phase === 'ready' && this.possession === 'home') this.lineup();
  }

  /** Applies a Round 2 hand-drawn CustomOffensivePlay (snap target, 4 roles, 6/9-zone roam, polyline/curve routes). */
  setCustomOffensivePlay(play?: CustomOffensivePlay, mirrored = false): void {
    this.customOffenseTactic = undefined;
    this.userOffenseMirrored = Boolean(mirrored);
    this.activeCustomPlay = play ? normalizeCustomPlay(mirrored ? mirrorPlay(play) : play) : undefined;
    if (this.activeCustomPlay) this.userOffensePlayId = this.activeCustomPlay.id;
    if (this.phase === 'ready' && this.possession === 'home') this.lineup();
  }

  setOffensePlay(id: string, mirrored = false): void {
    this.customOffenseTactic = undefined;
    this.activeCustomPlay = undefined;
    this.userOffenseMirrored = Boolean(mirrored);
    this.userOffensePlayId = getOffensePlay(id).id;
    if (this.phase === 'ready' && this.possession === 'home') this.lineup();
  }

  /** True whenever LOS is inside a 5-yard No-Run Zone (<=5 yds to midfield first-down OR <=5 yds to goal line). */
  get isNoRunZone(): boolean {
    return this.defensiveCoordinator.rules.noRun(this.los, this.direction(), FIELD.goal, FIELD.yard);
  }

  /** Display name of the currently active offensive play (including hand-drawn custom plays & mirror badge). */
  get activeOffenseDisplayName(): string {
    if (this.possession === 'home' && this.activeCustomPlay && !(this.autoPlay && !this.guidedSnap)) {
      return this.userOffenseMirrored ? `${this.activeCustomPlay.name} (镜像)` : this.activeCustomPlay.name;
    }
    return this.activeOffensePlay.mirrored ? `${this.activeOffensePlay.name} (镜像)` : this.activeOffensePlay.name;
  }

  setAutoPlay(enabled: boolean): void {
    this.autoPlay = enabled;
    if (enabled && this.phase === 'ready') {
      this.lineup();
      this.message = '自动比赛已开启 · AI 战术托管中';
    } else if (!enabled && this.phase === 'ready') {
      this.message = this.possession === 'home' ? '已切回手动 · 点按右摇杆开球' : `已切回手动 · ${this.activeDefensePlan.name}`;
    }
  }

  private customDefense?:CustomDefensivePlay;
  setCustomDefense(play:CustomDefensivePlay, mirrored=false):void {
    this.customDefense=play;
    this.userDefensePlanId=play.id;
    this.userDefenseMirrored=mirrored;
    if(this.phase==='ready'&&this.localDefense)this.lineup();
  }
  setDefensePlan(id: string, mirrored = false): void {
    this.customDefense=undefined;
    this.userDefenseMirrored = Boolean(mirrored);
    this.userDefensePlanId = getDefensePlan(id).id;
    if (this.phase === 'ready' && this.possession === 'away') this.lineup();
  }

  direction(team: Team = this.possession): number {
    return (team === 'home' ? -1 : 1) * (this.half === 1 ? 1 : -1);
  }
  get offenseBase(): number {
    return this.possession === 'home' ? 0 : 5;
  }
  get defenseBase(): number {
    return this.possession === 'home' ? 5 : 0;
  }

  /** Horizontal yards from the current line of scrimmage to the defending goal line. */
  get yardsToGoal(): number {
    const d = this.direction();
    return ((FIELD.goal * d - this.los) * d) / FIELD.yard;
  }

  /** True whenever the offense line of scrimmage is within <= 10 yards of the defending goal line. */
  get inRedZone(): boolean {
    return isRedZone(this.yardsToGoal);
  }

  /** True once IFAF Illegal-Screening prevention (IFAF_FREEZE_NO_SCREEN) has frozen non-carrier teammates. */
  get ifafNoScreenActive(): boolean {
    return this.ifafFreezeTriggered;
  }

  /** Remaining seconds of post-handoff launch burst speed acceleration (0 when inactive). */
  get rbBurstRemaining(): number {
    return Math.max(0, this.rbBurstUntil - this.totalTime);
  }

  /** Computes smooth decaying speed multiplier (up to +20%) during RB launch burst. */
  private carrierBurstMultiplier(playerIndex: number): number {
    if (playerIndex !== this.owner || playerIndex !== this.rbIndex || this.rbBurstUntil <= this.totalTime) return 1.0;
    const u = clamp((this.rbBurstUntil - this.totalTime) / RUN_PLAY_CONFIG.burstDurationSeconds, 0, 1);
    return 1.0 + RUN_PLAY_CONFIG.burstPeakBoost * u;
  }
  get quarterback(): number {
    return this.offenseBase+this.activeQuarterbackSlot;
  }
  get distanceYards(): number {
    return Math.max(0, ((this.firstDown - this.los) * this.direction()) / FIELD.yard);
  }

  private random(): number {
    this.rng ^= this.rng << 13;
    this.rng ^= this.rng >>> 17;
    this.rng ^= this.rng << 5;
    return (this.rng >>> 0) / 4294967296;
  }

  private visual(p: MatchPlayer, kind: MotionKind): void {
    const safe = sanitizeMotionClip(kind, kind.includes('catch') ? 'front_catch' : 'idle');
    if (this.specs.has(safe)) p.visual = { kind: safe, elapsed: 0, serial: ++p.actionSerial };
    else if (safe === 'front_catch' && this.specs.has('catch')) p.visual = { kind: 'catch', elapsed: 0, serial: ++p.actionSerial };
  }

  /** Picks uniformly with equal probability among all similar motion clips present in `this.specs` (never banned clips). */
  private pickEqual<T extends MotionKind>(pool: readonly T[]): T {
    const avail = pool.filter((k) => this.specs.has(k) && !isBannedMotionClip(k));
    if (!avail.length) {
      const clean = pool.find((k) => !isBannedMotionClip(k));
      return (clean ?? ('idle' as T));
    }
    return avail[Math.floor(this.random() * avail.length) % avail.length];
  }

  protected lineup(): void {
    const d = this.direction(),
      off = this.offenseBase,
      def = this.defenseBase;
    this.phase = 'ready';
    this.phaseClock = 0;
    this.playClock = 0;
    this.snapElapsed = 0;
    this.owner = off;
    this.flight = undefined;
    this.looseBall = undefined;
    this.deadBallRelease = undefined;
    this.tdCelebrationActive = false;
    this.tdCelebrationActor = -1;
    this.tdCelebrationElapsed = 0;
    this.tdCelebrationCompleted = false;
    this.tdRunIn = undefined;
    this.tdFoamDivers = undefined;
    this.tdTrailTeammates = [];
    this.catchHoldRemaining = 0;
    this.catchHoldActor = -1;
    this.releaseHandOrigin = undefined;
    this.pendingPass = undefined;
    this.passed = false;
    this.returning = false;
    this.resultApplied = false;
    this.handoffDone = false;
    this.flightGoals.clear();
    this.flightAssignWait = 0;
    this.rbFeintWait = 0;
    this.rbBurstUntil = -1;
    this.rbHandoffTime = -1;
    this.rbFirstCutUsed = false;
    this.runRecognitionAt = -1;
    this.ifafFreezeTriggered = false;
    this.hasHandedOffOrLateraledBehindLOS = false;
    this.hasThrownForwardPass = false;
    this.customRoles.clear();
    this.customZones.clear();
    this.carrierSteering.reset(d as 1 | -1);
    this.playSerial++;
    this.aiPassAt = 1.05 + this.random() * 0.75;
    this.lineupController.switchPossession(this.possession);
    this.carrierFlags = createFlagState(String(off));
    this.droppedFlags = [];
    this.qbState = createQbState(String(off));
    this.skillCooldowns.reset();
    this.activePassId = undefined;
    this.activePassCompleted = false;
    this.flagPullSeq = 0;

    const pickUniformOffense = (): OffensePlaySpec => {
      const noRun = this.coachContext().noRun;
      const legal = noRun ? OFFENSE_PLAYS.filter((p) => p.kind !== 'run') : OFFENSE_PLAYS;
      const fresh = legal.filter((p) => !this.recentAiOffense.includes(p.id));
      const pool = fresh.length ? fresh : legal;
      const picked = pool[Math.floor(this.random() * pool.length) % pool.length] ?? OFFENSE_PLAYS[0];
      this.recentAiOffense.push(picked.id);
      if (this.recentAiOffense.length > 4) this.recentAiOffense.shift();
      return picked;
    };
    const goalDistYards = this.yardsToGoal;
    const inRz = isRedZone(goalDistYards);
    const isGoalLineTight = inRz && goalDistYards <= RED_ZONE_GOAL_LINE_YARDS;
    const endzoneDepthYards = (FIELD.halfLength - FIELD.goal) / FIELD.yard;
    const maxRzDepthYards = inRz ? redZoneMaxDepthYards(goalDistYards, endzoneDepthYards) : 44;

    const pickUniformDefense = (): DefensePlan => {
      if (inRz) {
        const picked = pickRedZoneDefense(() => this.random(), this.recentAiDefense, goalDistYards);
        this.recentAiDefense.push(picked.id);
        if (this.recentAiDefense.length > 2) this.recentAiDefense.shift();
        return picked;
      }
      const openPool = DEFENSE_PLANS.filter((p) => !p.isRedZonePlay);
      const fresh = openPool.filter((p) => !this.recentAiDefense.includes(p.id));
      const pool = fresh.length ? fresh : openPool;
      const picked = pool[Math.floor(this.random() * pool.length) % pool.length] ?? DEFENSE_PLANS[0];
      this.recentAiDefense.push(picked.id);
      if (this.recentAiDefense.length > 3) this.recentAiDefense.shift();
      return picked;
    };
    const openingKickoff = this.half === 1 && this.down === 1 && this.score.home === 0 && this.score.away === 0 && Math.abs(this.clock - this.halfSeconds) < 0.01;
    const pickVariedOffense = (): OffensePlaySpec => {
      if (this.uniformPlayCalling) return pickUniformOffense();
      let picked = this.aiV2?this.aiCoach.offense(this.coachContext(),()=>this.random()):pickAiOffense(() => this.random());
      for (let k = 0; k < 6 && (this.recentAiOffense.includes(picked.id) || (openingKickoff && picked.snapTarget === 'Y')); k++) {
        picked = pickAiOffense(() => this.random());
      }
      if (openingKickoff && picked.snapTarget === 'Y') picked = getOffensePlay('O01');
      this.recentAiOffense.push(picked.id);
      if (this.recentAiOffense.length > 2) this.recentAiOffense.shift();
      return picked;
    };
    const pickVariedDefense = (): DefensePlan => {
      if (inRz) {
        const picked = pickRedZoneDefense(() => this.random(), this.recentAiDefense, goalDistYards);
        this.recentAiDefense.push(picked.id);
        if (this.recentAiDefense.length > 2) this.recentAiDefense.shift();
        return picked;
      }
      if (this.uniformPlayCalling) return pickUniformDefense();
      let picked = this.aiV2?this.aiCoach.defense(this.coachContext(),()=>this.random()):pickAiDefense(() => this.random());
      for (let k = 0; k < 6 && this.recentAiDefense.includes(picked.id); k++) {
        picked = pickAiDefense(() => this.random());
      }
      this.recentAiDefense.push(picked.id);
      if (this.recentAiDefense.length > 2) this.recentAiDefense.shift();
      return picked;
    };

    // Respect user-selected play; when Auto Match is enabled, AI picks varied offense & defense plays!
    if (this.autoPlay && !this.guidedSnap && this.possession === 'home') {
      const picked = pickVariedOffense();
      this.userOffensePlayId = picked.id;
      this.activeOffensePlay = picked;
    } else {
      const baseOff = this.possession === 'home' ? getOffensePlay(this.userOffensePlayId) : pickVariedOffense();
      this.activeOffensePlay = this.possession === 'home' && this.userOffenseMirrored ? mirrorOffensePlay(baseOff) : baseOff;
    }
    if (this.possession === 'away' && ((this.autoPlay && !this.guidedSnap) || (this.defenseAutoPilot && inRz && !this.customDefense && !getDefensePlan(this.userDefensePlanId).isRedZonePlay))) {
      const picked = pickVariedDefense();
      this.userDefensePlanId = picked.id;
      this.activeDefensePlan = picked;
    } else if (this.localDefense && this.customDefense && this.userDefensePlanId===this.customDefense.id) {
      this.activeDefensePlan=compileDefense(this.customDefense,this.userDefenseMirrored,goalDistYards,maxRzDepthYards);
    } else if (this.possession === 'away') {
      // If user enters Red Zone with a forbidden Cover-4/deep-shell play selected, auto-pre-switch to Red Zone Tight 3-2 (still manually changeable!)
      let chosenDef = getDefensePlan(this.userDefensePlanId);
      if (inRz && (chosenDef.forbidInRedZone || chosenDef.deepShell || (this.guidedSnap && this.autoPlay && !chosenDef.isRedZonePlay))) {
        chosenDef = getDefensePlan(isGoalLineTight?'D11':'D10');
        this.userDefensePlanId = chosenDef.id;
      }
      this.activeDefensePlan = this.userDefenseMirrored ? mirrorDefensePlan(chosenDef) : chosenDef;
    } else {
      this.activeDefensePlan = pickVariedDefense();
    }

    if(this.networkPlayCalls?.offense)this.activeOffensePlay=getOffensePlay(this.networkPlayCalls.offense);
    if(this.networkPlayCalls?.defense)this.activeDefensePlan=getDefensePlan(this.networkPlayCalls.defense);
    if(inRz&&(this.activeDefensePlan.forbidInRedZone||this.activeDefensePlan.deepShell))this.activeDefensePlan=getDefensePlan(isGoalLineTight?'D11':'D10');
    const noRunActive = this.coachContext().noRun;
    let useCustomPlay =
      this.possession === 'home' &&
      Boolean(this.activeCustomPlay) &&
      !(this.autoPlay && !this.guidedSnap) &&
      !this.networkPlayCalls?.offense;
    if (useCustomPlay && this.activeCustomPlay!.isRunPlay && noRunActive) {
      // 5-yard No-Run Zone hard enforcement: custom run plays fall back cleanly to a legal pass play!
      useCustomPlay = false;
      this.activeCustomPlay = undefined;
      this.activeOffensePlay = getOffensePlay('O16');
      this.userOffensePlayId = 'O16';
    }
    if(this.aiV2&&!useCustomPlay&&this.activeOffensePlay.kind==='run'&&noRunActive){this.activeOffensePlay=getOffensePlay('O16');if(this.possession==='home')this.userOffensePlayId='O16';}
    this.activeQuarterbackSlot = useCustomPlay
      ? Math.max(0, OFFENSE_SLOTS.indexOf(this.activeCustomPlay!.snapTargetSlot))
      : this.activeOffensePlay.snapTarget === 'Y'
        ? 3
        : 0;
    this.firstSnapReceiverId = this.quarterback;
    this.owner=this.quarterback;this.returnExchangeAt=-1;this.exchangeFlight=undefined;this.backwardPassUsed=false;
    this.qbState=createQbState(this.players[this.firstSnapReceiverId].id);
    if (useCustomPlay) {
      const customRunner = !noRunActive
        ? this.activeCustomPlay!.players.find(
            (pl) => pl.role === 'RUN_CARRIER' && pl.slot !== this.activeCustomPlay!.snapTargetSlot,
          )
        : undefined;
      this.rbIndex = customRunner ? off + OFFENSE_SLOTS.indexOf(customRunner.slot) : -1;
    } else {
      this.rbIndex =
        this.activeOffensePlay.snapTarget!=='Y' && !!this.activeOffensePlay.rbSlot
          ? off + OFFENSE_SLOTS.indexOf(this.activeOffensePlay.rbSlot)
          : -1;
    }
    this.rbTask = this.rbIndex >= 0 ? 'approach' : 'none';
    this.rbLane = { x: 0, z: d };

    this.routes.clear();
    for (let i = 0; i < 10; i++) {
      const p = this.players[i],
        attack = i >= off && i < off + 5,
        s = p.slot;
      if (attack) {
        const slotName = OFFENSE_SLOTS[s];
        const spot = this.activeOffensePlay.formation[slotName];
        p.position.x = clamp(spot.x * (d < 0 ? 1 : -1), -FIELD.halfWidth + 0.7, FIELD.halfWidth - 0.7);
        const rawDz = s === 0 ? -(this.activeOffensePlay.snapDepth??3)*FIELD.yard : Math.min(spot.dz, -0.25) * FIELD.yard;
        p.position.z = clamp(this.los + d * rawDz, -FIELD.halfLength + 0.6, FIELD.halfLength - 0.6);
        p.yaw = d < 0 ? Math.PI : 0;
        p.role = 'runner';
        p.maxSpeed = (s === 0 ? SPEED.carrier : SPEED.receiver) * SPEED.matchScale;
      } else {
        const defSlot = DEF_SLOT_BY_INDEX[s];
        const start = this.activeDefensePlan.starts[defSlot];
        const defAsg = this.activeDefensePlan.assignments[defSlot];
        const isBlitz = this.activeDefensePlan.blitzers.includes(defSlot) || (!this.aiV2 && s === 0);
        const depthYards = this.activeDefensePlan.custom ? start[1]
          : isBlitz ? Math.max(BLITZ_DEPTH_YARDS,start[1])
          : inRz ? compactDepth(start[1],!!defAsg.deep,goalDistYards,maxRzDepthYards,this.activeDefensePlan.id)
          : Math.max(1.2,start[1]);
        const latScale = this.activeDefensePlan.custom ? FIELD.yard : FIELD.halfWidth / 12.5;
        p.position.x = clamp(start[0] * (d < 0 ? 1 : -1) * latScale, -FIELD.halfWidth + 0.7, FIELD.halfWidth - 0.7);
        p.position.z = clamp(this.los + d * depthYards * FIELD.yard, -FIELD.halfLength + 0.6, FIELD.halfLength - 0.6);
        p.yaw = d < 0 ? 0 : Math.PI;
        p.role = isBlitz ? 'rusher' : 'runner';
        p.maxSpeed = SPEED.defender * SPEED.matchScale;
      }
      p.velocity.x = p.velocity.z = p.speed = p.turn = 0;
      p.yawRate = p.longitudinalAccel = 0;
      p.action = undefined;
      p.visual = undefined;
      p.cooldown = 0;
      p.evadeStartTime = -10;
      p.lastDodge = p.diveReadyAt = undefined;
      p.lastEvasionMoveId = undefined;
      p.bounds = { x: FIELD.halfWidth + 0.7, z: FIELD.halfLength + 0.7 };
      p.skillLockUntil = 0;
      p.attempt = undefined;
      p.diveCatch = undefined;
      p.ifafFreezeState = 'NONE';
      p.ifafFreezeTimer = 0;
      p.ifafAnchorX = undefined;
      p.ifafAnchorZ = undefined;
      p.foamVaultY = 0;
      p.foamClamped = false;
      p.duck = false;
      p.duckClock = 0;
      p.duckDuration = 0;
      p.duckCooldownUntil = 0;
      p.duckWalkCooldownRemaining = 0;
      p.duckWalkUsedThisDown = false;
      p.isBlockedByDefenders = false;
      p.bodyCheckTimer = 0;
      p.hipSwivel = 0;
      p.duckVulnerableUntil = -10;
      p.recovery = 0;
      p.receiving = undefined;
      p.recoveryChase = false;
      p.recoveryChaseUntil = -1;
      p.defenseBackpedal = false;
      p.defenseFacing = d < 0 ? 0 : Math.PI;
      p.staggerTimer = 0;
      p.lookTarget = undefined;
      p.routeBurstUntil = 0;
      p.lookbackUntil = 0;
      p.gestureWindowUntil = 0;
      p.hardStopping = false;
      p.reverseBraking = false;
      p.overshootTimer = 0;
      p.overshootCooldown = 0;
      p.plantRemaining = 0;
      p.focusDistance = Infinity;
      p.movementPhase = 'idle';
      // Authentic pre-snap athletic stances: Center crouched snap-ready, WR 2-point (QB-side matched), DB ready stance!
      const wrClip: MotionKind =
        p.position.x * d < 0 && this.specs.has('godot_FB_65b60a9a88') ? 'godot_FB_65b60a9a88' : 'wr_stance';
      p.motion = attack ? (s === 1 ? 'snap' : s >= 2 ? wrClip : 'idle') : 'cb_stance';
      p.lastIntentYaw = p.yaw;
    }

    // Build FF route waypoints & cache RouteCutDetector results per receiver (or Round 2 CustomOffensivePlay!)
    if (useCustomPlay && this.activeCustomPlay) {
      const cp = this.activeCustomPlay;
      for (let s = 0; s < 5; s++) {
        const idx = off + s;
        const slotName = OFFENSE_SLOTS[s];
        const cfg = cp.players.find((pl) => pl.slot === slotName);
        if (!cfg) continue;
        const worldPos = playPointToWorld(cfg.initialOffset, this.los, d, FIELD.halfWidth, FIELD.halfLength);
        this.players[idx].position.x = worldPos.x;
        this.players[idx].position.z = worldPos.z;
        this.players[idx].maxSpeed =
          (idx === this.firstSnapReceiverId || cfg.role === 'RUN_CARRIER' ? SPEED.carrier : SPEED.receiver) *
          SPEED.matchScale;
        this.customRoles.set(idx, cfg.role);
      }
      for (let s = 0; s < 5; s++) {
        const idx = off + s;
        const slotName = OFFENSE_SLOTS[s];
        const cfg = cp.players.find((pl) => pl.slot === slotName);
        if (!cfg) continue;
        const start = { ...this.players[idx].position };
        if (cfg.role === 'ZONE_ROAM') {
          const cell = findZoneCell(cp.zoneGridMode, cfg.targetZoneId);
          if (cell) {
            const rect = zoneCellToWorldRect(cell, this.los, d, FIELD.halfWidth, FIELD.halfLength);
            this.customZones.set(idx, rect);
            const center = { x: (rect.minX + rect.maxX) * 0.5, z: (rect.minZ + rect.maxZ) * 0.5 };
            this.routes.set(idx, {
              points: [center],
              index: 0,
              cuts: [],
              nextCut: 0,
              endPause: 0,
              exitDir: { x: 0, z: d },
              customRole: 'ZONE_ROAM',
            });
          }
        } else if (cfg.route && cfg.route.sampledPoints.length >= 2) {
          const points = cfg.route.sampledPoints.slice(1).map((pt) =>
            playPointToWorld(pt, this.los, d, FIELD.halfWidth, FIELD.halfLength),
          );
          const isCurveOnly = cfg.route.summaryKind === 'curve';
          const cuts = isCurveOnly ? [] : detectRouteCuts(start, points);
          const last = points[points.length - 1] ?? start;
          const prev = points.length > 1 ? points[points.length - 2] : start;
          const ex = last.x - prev.x;
          const ez = last.z - prev.z;
          const el = Math.hypot(ex, ez);
          this.routes.set(idx, {
            points,
            index: 0,
            cuts,
            nextCut: 0,
            endPause: 0,
            exitDir: el > 0.1 ? { x: ex / el, z: ez / el } : { x: 0, z: d },
            customRole: cfg.role,
            isCurveOnly,
          });
        }
      }
    } else {
      const useCustom = this.possession === 'home' && this.customOffenseTactic && this.customOffenseTactic.side === 'offense';
      if (useCustom && this.customOffenseTactic?.formation) {
        for (let s = 0; s < 5; s++) {
          const idx = off + s;
          const pid = this.stablePlayerId(idx);
          const fPt = this.customOffenseTactic.formation[pid];
          if (fPt) {
            this.players[idx].position.x = clamp(fPt.x, -FIELD.halfWidth + 0.7, FIELD.halfWidth - 0.7);
            this.players[idx].position.z = clamp(fPt.z, -FIELD.halfLength + 0.6, FIELD.halfLength - 0.6);
          }
        }
      }
      for (let s = 1; s <= 4; s++) {
        const idx = off + s;
        const slotName = OFFENSE_SLOTS[s] as 'C' | 'X' | 'Y' | 'Z';
        const routeId = this.activeOffensePlay.routes[slotName];
        const start = { ...this.players[idx].position };
        const customRoute = useCustom ? this.customOffenseTactic!.routes.find((r) => r.playerId === this.stablePlayerId(idx)) : undefined;
        const points =
          customRoute && customRoute.waypoints.length > 0
            ? customRoute.waypoints.map((w) => ({ ...w }))
            : buildRouteWaypoints(routeId, start, d, FIELD.halfLength - 0.5, (d < 0 ? -1 : 1) * (this.activeOffensePlay.mirrored ? -1 : 1));
        const cuts = detectRouteCuts(start, points);
        const last = points[points.length - 1] ?? start;
        const prev = points.length > 1 ? points[points.length - 2] : start;
        const ex = last.x - prev.x;
        const ez = last.z - prev.z;
        const el = Math.hypot(ex, ez);
        this.routes.set(idx, {
          points,
          index: 0,
          cuts,
          nextCut: 0,
          endPause: 0,
          exitDir: el > 0.1 ? { x: ex / el, z: ez / el } : { x: 0, z: d },
        });
      }
    }

    this.interceptionFeedback = undefined;
    this.controlled = this.possession === 'home' ? this.quarterback : def + clamp(this.defaultDefenseSlot, 0, 4);
    this.message =
      this.possession === 'home'
        ? this.rbTask === 'approach'
          ? `准备开球 · ${this.activeOffensePlay.name}`
          : `${this.activeOffensePlay.name}`
        : `防守 · ${this.activeDefensePlan.name}`;
    this.updateHeldBall();
  }

  /** Returns authentic waypoint polyline for slot 1..4 (used for pre-snap route preview) */
  routeWaypoints(slot: number): Vec2[] {
    const idx = this.offenseBase + slot;
    const player = this.players[idx];
    const rt = this.routes.get(idx);
    if (!player || !rt) return [];
    return [{ ...player.position }, ...rt.points];
  }

  /** Returns active PRE_SNAP 6/9-zone free-roam rectangles in world coordinates (honors mirror). */
  getPreSnapZoneRects(): { slot: number; minX: number; maxX: number; minZ: number; maxZ: number }[] {
    const out: { slot: number; minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
    for (let slot = 0; slot < 5; slot++) {
      const z = this.customZones.get(this.offenseBase + slot);
      if (z) out.push({ slot, minX: z.minX, maxX: z.maxX, minZ: z.minZ, maxZ: z.maxZ });
    }
    return out;
  }

  /** Sample point along slot 1..4's authentic FF route by time (preserves MatchGame/legacy API) */
  routePoint(slot: number, time: number): Vec2 {
    const poly = this.routeWaypoints(slot);
    if (poly.length < 2) return poly[0] ?? { x: 0, z: this.los };
    let dist = Math.max(0, time * 5.2);
    for (let i = 1; i < poly.length; i++) {
      const a = poly[i - 1],
        b = poly[i];
      const seg = Math.hypot(b.x - a.x, b.z - a.z);
      if (seg > 0.001 && dist <= seg) {
        const t = dist / seg;
        return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
      }
      dist -= seg;
    }
    return poly[poly.length - 1];
  }

  /** FF 0.3.5 pass-window openness score in [0, 1] (>= 0.6 = wide open!) */
  receiverOpenness(id: number): number {
    if (id < this.offenseBase || id === this.quarterback || id >= this.offenseBase + 5) return 0;
    const qb = this.players[this.quarterback];
    const r = this.players[id];
    const defenders = this.players.slice(this.defenseBase, this.defenseBase + 5);
    return computeReceiverOpenness(qb.position, r.position, defenders, this.totalTime < r.lookbackUntil);
  }

  snap(): boolean {
    if (this.phase !== 'ready') return false;
    this.phase = 'live';
    this.transferState='SNAP_IN_FLIGHT';
    this.defensiveCoordinator.snap(this.observeDefense());
    this.aiDecisionAt = -Infinity;
    this.rushLanes.snap(this.players.slice(this.defenseBase,this.defenseBase+5).filter(p=>this.activeDefensePlan.blitzers.includes(DEF_SLOT_BY_INDEX[p.slot])&&this.defensiveCoordinator.rules.legalRush(p.id,false,false)),this.players[this.quarterback].position);
    this.onRecordedCue?.('snap',this.quarterback);
    this.phaseClock = 0;
    this.snapElapsed = 0;
    this.message =
      this.possession === 'home'
        ? this.rbTask === 'approach'
          ? 'RB 自动靠近交递 · 也可提前传球'
          : '点击队友头顶标志传球（长按平快球）'
        : this.defenseAssist ? '贴近持球人自动拔旗 · 传球过线才切人' : '锁定 QB · 右摇杆滑动拔旗';
    this.visual(this.players[this.offenseBase + 1], 'snap');
    const snapVisual=this.players[this.offenseBase+1].visual;
    if(snapVisual){snapVisual.elapsed=0;snapVisual.rate=(this.specs.get('snap')?.length??1.033333)/this.snapReceiveSeconds;}
    this.qbDropCancelled = false;
    if(this.specs.has('qb_snap')){this.visual(this.players[this.quarterback],'qb_snap');this.players[this.quarterback].visual!.rate=(this.specs.get('qb_snap')!.event_seconds??.8)/this.snapReceiveSeconds;}
    return true;
  }

  /** PC keyboard Space action: Snap -> Dive Catch / Active Catch in flight -> Defense Flag Pull -> Next/Restart. */
  requestSpaceAction(): boolean {
    if (this.phase === 'over') {
      this.restart();
      return true;
    }
    if (this.phase === 'dead') {
      this.nextPlay();
      return true;
    }
    if (this.phase === 'ready') {
      return this.snap();
    }
    const p = this.players[this.controlled];
    if (!p || p.recovery > 0 || (this.localDefense && this.defenseAutoPilot)) return false;
    if (this.phase === 'flight' && this.flight) {
      const f = this.flight;
      const distToBall = Math.hypot(this.ball.x - p.position.x, this.ball.z - p.position.z);
      const distToLand = Math.hypot(f.to.x - p.position.x, f.to.z - p.position.z);
      const isDefense = p.team !== this.possession;
      if (isDefense && this.defenseAssist && !this.networkSnap) return this.respondToInterception();
      // If controlled player is close to the ball right now -> active catch / interception!
      if (distToBall <= 1.65 && this.ball.y <= 2.65 && f.elapsed / f.duration >= 0.45) {
        this.catchBall(this.controlled, isDefense);
        return true;
      }
      // If controlled player is within diving reach (1.35m..4.5m) of landing point -> auto Dive Catch lunge!
      if (!p.diveCatch && !p.action && distToLand >= 1.3 && distToLand <= 4.6) {
        const dx = f.to.x - p.position.x;
        const dz = f.to.z - p.position.z;
        const len = Math.max(0.01, Math.hypot(dx, dz));
        const dir = { x: dx / len, z: dz / len };
        p.yaw = Math.atan2(dir.x, dir.z);
        p.diveCatch = { elapsed: 0, duration: 0.42, dir, used: false };
        const diveClip: MotionKind = this.specs.has('catch_dive_right')
          ? (dx >= 0 ? 'catch_dive_right' : (this.specs.has('catch_dive_left') ? 'catch_dive_left' : 'catch_dive_right'))
          : 'dive';
        this.visual(p, diveClip);
        return true;
      }
      return false;
    }
    if (this.phase === 'live' && p.team !== this.possession && (!this.defenseAssist || this.networkSnap)) {
      const carrier = this.owner !== null ? this.players[this.owner] : undefined;
      const dist = carrier ? Math.hypot(carrier.position.x - p.position.x, carrier.position.z - p.position.z) : Infinity;
      if (this.snapElapsed < this.snapReceiveSeconds + 0.2 || dist > 4.6) return false;
      return this.requestFlagPull(this.controlled, 'up');
    }
    return false;
  }

  /** Keyboard opposite-direction / sharp-angle cut: triggers crisp hard-cut / juke burst while running. */
  requestKeyboardCut(dir: 'left' | 'right' | 'back'): boolean {
    if (this.phase !== 'live' && this.phase !== 'flight') return false;
    const p = this.players[this.controlled];
    if (!p || p.speed < 2.2 || p.cooldown > 0 || p.recovery > 0 || p.action || p.attempt || p.skillLockUntil > this.totalTime) return false;
    const preferred: MotionKind = dir === 'left' ? 'cut_left' : dir === 'right' ? 'cut_right' : 'juke';
    const kind: MotionKind = this.specs.has(preferred) ? preferred : this.specs.has('juke') ? 'juke' : preferred;
    if (!this.specs.has(kind)) return false;
    p.action = { kind, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
    p.visual = undefined;
    p.cooldown = 0.95;
    p.skillLockUntil = this.totalTime + 0.55;
    p.evadeUntil = this.totalTime + 0.58;
    p.routeBurstUntil = this.totalTime + 0.48;
    this.lastAction = dir === 'back' ? '急停变向' : dir === 'left' ? '左切变向' : '右切变向';
    return true;
  }

  select(id: number): void {
    if (this.localDefense && !this.defenseAutoPilot && Number.isInteger(id) && id >= this.defenseBase && id < this.defenseBase + 5) {
      if (id !== this.controlled && this.flight?.opportunity) {
        this.flight.prompt = undefined;
        this.flight.opportunity = undefined;
        this.flight.promptSpent = true;
      }
      this.controlled = id;
    }
  }

  eligible(id: number): boolean {
    return (
      this.phase === 'live' &&
      this.snapElapsed >= this.snapReceiveSeconds &&
      this.possession === 'home' &&
      this.owner === this.quarterback &&
      !this.pendingPass &&
      !this.passed &&
      Number.isInteger(id) &&
      id >= this.offenseBase &&
      id !== this.quarterback &&
      id < this.offenseBase + 5 &&
      (this.players[this.quarterback].position.z - this.los) * this.direction() <= 0.1
    );
  }

  requestPass(id: number, ai = false, charge = 0.45, forceJumpCatch = false): boolean {
    if (this.phase !== 'live' || this.snapElapsed < this.snapReceiveSeconds || this.owner !== this.quarterback || this.pendingPass || this.passed || !Number.isInteger(id) || id < this.offenseBase || id === this.quarterback || id >= this.offenseBase + 5)
      return false;
    const qb = this.players[this.quarterback],
      target = this.players[id];
    const d = this.direction();
    const targetRelZ = (target.position.z - qb.position.z) * d;
    const targetBehindLos = (target.position.z - this.los) * d <= -0.15;
    const targetRole = this.customRoles.get(id);
    if (
      targetRelZ < -0.05 ||
      (targetBehindLos && targetRelZ <= 0.18 && (targetRole === 'STAY_BEHIND_LOS' || targetRole === 'RUN_CARRIER'))
    ) {
      return this.backwardPass(id);
    }
    if (!canForwardPass(this.qbState) || (qb.position.z - this.los) * this.direction() > 0.1) {
      if (!ai) this.message = '已越过开球线，不能向前传球';
      return false;
    }
    // FF RB Rule: committing a pass immediately cancels pending RB handoff!
    if (this.rbTask === 'approach') this.rbTask = 'cancelled';
    const targetYaw = Math.atan2(target.position.x - qb.position.x, target.position.z - qb.position.z);
    const relativeAngle=Math.atan2(Math.sin(targetYaw-qb.yaw),Math.cos(targetYaw-qb.yaw));
    qb.action = undefined;
    const rawDistYards = Math.hypot(target.position.x - qb.position.x, target.position.z - qb.position.z) / FIELD.yard;
    // Task 1: Bullet pass beyond 15 yards automatically converts into a standard Lob!
    const rawCharge = clamp(charge, 0, 1);
    const c = rawCharge >= 0.5 && rawDistYards > PASS_RANGE_LIMITS.bulletMaxYards ? 0 : rawCharge;
    const rawSelected=chooseQbPass(rawDistYards,c,relativeAngle,this.random());
    // Avoid 90-degree sideways body snap before throw when target is mostly downfield; keep equal 50/50 lob variants
    const lobPick = this.pickEqual(['lob_pass', 'lob_pass_2']);
    const selected:MotionKind=(rawSelected==='pass_left'||rawSelected==='pass_right')&&Math.abs(relativeAngle)<0.95?(c<0.5?lobPick:'quick_pass'):rawSelected;
    const throwClip:MotionKind=this.specs.has(selected)?selected:(c<.5?lobPick:'pass');
    qb.yaw=targetYaw-(this.specs.get(throwClip)?.release_yaw??0);
    qb.yawRate=0;
    this.visual(qb, throwClip);
    if(qb.visual)qb.visual.rate=2.4;
    this.pendingPass = {
      target: id,
      elapsed: 0,
      release: Math.max(.16,(this.specs.get(throwClip)?.event_seconds??.45)/2.4),
      charge: c,
      rangeLimited: rawDistYards > PASS_RANGE_LIMITS.lobMaxYards,
      forceJumpCatch,
    };
    this.message = c >= 0.6 ? '平快传球' : c <= 0.2 ? '吊高传球' : '传球';
    return true;
  }

  /** PC `KeyX` Throw Away: legally throws the ball past the LOS and outside the nearest sideline out of bounds. */
  requestThrowAway(): boolean {
    if (
      this.phase !== 'live' ||
      this.snapElapsed < this.snapReceiveSeconds ||
      this.owner !== this.quarterback ||
      this.pendingPass ||
      this.passed
    ) {
      return false;
    }
    const qb = this.players[this.quarterback];
    const d = this.direction();
    if (!canForwardPass(this.qbState) || (qb.position.z - this.los) * d > 0.1) {
      this.message = '已越过开球线，无法弃球';
      return false;
    }
    if (this.rbTask === 'approach') this.rbTask = 'cancelled';
    const side = qb.position.x >= 0 ? 1 : -1;
    const toX = side * (FIELD.halfWidth + 2.8);
    const toZ = clamp(this.los + d * (4.5 + this.random() * 2.5), -FIELD.halfLength + 1.0, FIELD.halfLength - 1.0);
    const targetYaw = Math.atan2(toX - qb.position.x, toZ - qb.position.z);
    qb.action = undefined;
    const throwClip = this.pickEqual(['quick_pass', 'pass_left', 'pass_right', 'pass']);
    qb.yaw = targetYaw - (this.specs.get(throwClip)?.release_yaw ?? 0);
    qb.yawRate = 0;
    this.visual(qb, throwClip);
    if (qb.visual) qb.visual.rate = 2.6;
    this.pendingPass = {
      target: this.quarterback,
      elapsed: 0,
      release: 0.16,
      charge: 0.35,
      throwAway: true,
      throwAwayTarget: { x: toX, z: toZ },
    };
    this.message = '弃球出界';
    return true;
  }

  private backwardPass(target:number):boolean {
    if(this.owner===null||this.exchangeFlight||this.backwardPassUsed||this.passed||this.phase!=='live')return false;
    const source=this.owner,a=this.players[source],b=this.players[target],d=this.direction();
    const bBehindLos = (b.position.z - this.los) * d <= -0.1;
    const lateralOrBack = (b.position.z - a.position.z) * d <= 0.18;
    if(!b||b.team!==a.team||source===target||(a.position.z-this.los)*d>0.1||!(bBehindLos && lateralOrBack))return false;
    const distance=Math.hypot(b.position.x-a.position.x,b.position.z-a.position.z);
    this.exchangeFlight={from:{...a.position,y:1.3},to:{...b.position,y:1.3},elapsed:0,duration:clamp(distance/12,.18,.6),source,target};
    this.owner=null;this.backwardPassUsed=true;this.transferState='BACKWARD_PASS';return true;
  }
  private advanceExchange(dt:number):void {
    const f=this.exchangeFlight!;f.elapsed+=dt;const t=Math.min(1,f.elapsed/f.duration);
    this.ball.x=f.from.x+(f.to.x-f.from.x)*t;this.ball.z=f.from.z+(f.to.z-f.from.z)*t;this.ball.y=1.3+Math.sin(t*Math.PI)*.25;
    if(t<1)return;
    this.exchangeFlight=undefined;
    if(!this.receiveReach(this.players[f.target],'catch')){this.endPlay('传球未完成',this.los,false);return;}
    this.owner=f.target;
    this.activeQuarterbackSlot=this.players[f.target].slot;
    this.handoffDone=true;
    this.hasHandedOffOrLateraledBehindLOS=true;
    this.qbState=recordExchange(this.qbState,{fromId:this.players[f.source].id,toId:this.players[f.target].id,legal:true,kind:'pitch'});
    this.carrierFlags=createFlagState(this.players[f.target].id);
    if (this.customRoles.get(f.target) === 'RUN_CARRIER' && !this.isNoRunZone) {
      this.rbHandoffTime = this.totalTime;
      this.rbBurstUntil = this.totalTime + RUN_PLAY_CONFIG.burstDurationSeconds;
      this.rbFirstCutUsed = false;
    }
    this.transferState=f.target===this.firstSnapReceiverId?'QB1_POSSESSION':'QB2_POSSESSION';
    if(this.possession==='home')this.controlled=f.target;
  }
  private releasePass(): void {
    const pending = this.pendingPass!;
    if (this.owner !== this.quarterback) {
      this.pendingPass = undefined;
      return;
    }
    const qb = this.players[this.quarterback];
    const start = { x: qb.position.x + Math.sin(qb.yaw) * 0.35, z: qb.position.z + Math.cos(qb.yaw) * 0.35 };
    if (pending.throwAway && pending.throwAwayTarget) {
      const targetPt = pending.throwAwayTarget;
      const dist = Math.hypot(targetPt.x - start.x, targetPt.z - start.z);
      const duration = clamp(dist / 24, 0.36, 0.76);
      const releaseYaw = this.specs.get(qb.visual?.kind ?? 'pass')?.release_yaw ?? 0;
      qb.yaw = Math.atan2(targetPt.x - qb.position.x, targetPt.z - qb.position.z) - releaseYaw;
      this.flight = {
        from: { x: start.x, y: 1.55, z: start.z },
        to: { x: targetPt.x, y: 0.28, z: targetPt.z },
        elapsed: 0,
        duration,
        arcHeight: 2.2,
        drag: 0.35,
        gravityScale: 1.5,
        high: true,
        charge: 0.35,
        target: this.quarterback,
        catchKind: 'catch',
        anticipated: true,
        tested: new Set(),
        throwAway: true,
      };
      this.owner = null;
      this.pendingPass = undefined;
      this.passed = true;
      this.phase = 'flight';
      this.transferState = 'FORWARD_PASS';
      this.aiReleaseSeconds = this.playClock;
      this.onHighlightEvent?.({
        type: 'throw_away',
        actorId: this.stablePlayerId(this.quarterback),
        actorIndex: this.quarterback,
        position: { x: qb.position.x, y: 1.5, z: qb.position.z },
        title: 'THROW AWAY!',
        subtitle: '果断弃球出界！',
        tone: 'plum',
      });
      return;
    }
    const r = this.players[pending.target];
    const solved = solvePassTrajectory(
      start,
      r.position,
      r.velocity,
      pending.charge,
      {
        x: FIELD.halfWidth - 0.4,
        z: FIELD.halfLength - 0.5,
      },
      FIELD.yard,
    );
    // Codex Wave 1 QB pass precision scatter (scales with distance + QB running speed)
    const runRatio = clamp(qb.speed / Math.max(1, effectiveMaxSpeed(qb)), 0, 1);
    const error=runRatio>1.5/SPEED.carrier?.30+(.08-.30)*.7:0;
    const planned={target:{x:solved.target.x+(this.random()*2-1)*error,z:solved.target.z}};
    const finalTarget = {
      x: clamp(planned.target.x, -FIELD.halfWidth + 0.4, FIELD.halfWidth - 0.4),
      z: clamp(planned.target.z, -FIELD.halfLength + 0.5, FIELD.halfLength - 0.5),
    };
    // Hard 40-yard max horizontal flight cap even after QB run scatter (underthrow clip along throw vector!)
    const maxLobMeters = PASS_RANGE_LIMITS.lobMaxYards * FIELD.yard;
    const dxFinal = finalTarget.x - start.x;
    const dzFinal = finalTarget.z - start.z;
    const distFinal = Math.hypot(dxFinal, dzFinal);
    let underthrown = solved.underthrown || pending.rangeLimited === true;
    if (distFinal > maxLobMeters + 1e-6) {
      underthrown = true;
      const s = maxLobMeters / distFinal;
      finalTarget.x = clamp(start.x + dxFinal * s, -FIELD.halfWidth + 0.4, FIELD.halfWidth - 0.4);
      finalTarget.z = clamp(start.z + dzFinal * s, -FIELD.halfLength + 0.5, FIELD.halfLength - 0.5);
    }
    const releaseYaw=this.specs.get(qb.visual?.kind??'pass')?.release_yaw??0;
    qb.yaw=Math.atan2(finalTarget.x-qb.position.x,finalTarget.z-qb.position.z)-releaseYaw;
    // Task 1 & 2: Underthrown >40yd balls drop short toward turf; valid Lob passes roll 50% JUMP_CATCH (or 100% if forced for trailer)!
    const catchHeight = underthrown
      ? 0.45
      : pending.forceJumpCatch
        ? JUMP_CATCH_HEIGHT_RANGE.default
        : rollCatchHeight(solved.high, () => this.random());
    const isJumpCatch = (pending.forceJumpCatch && !underthrown) || (solved.high && !underthrown && catchHeight >= JUMP_CATCH_HEIGHT_RANGE.min);
    const catchKind: MotionKind = isJumpCatch
      ? 'jump_catch'
      : this.receptionKind(r, { x: finalTarget.x, y: catchHeight, z: finalTarget.z });
    this.flight = {
      from: { x: start.x, y: 1.48, z: start.z },
      to: { x: finalTarget.x, y: catchHeight, z: finalTarget.z },
      elapsed: 0,
      duration: solved.duration,
      arcHeight: solved.arcHeight,
      drag:solved.drag,gravityScale:solved.gravityScale,
      high: solved.high,
      charge: solved.charge,
      target: pending.target,
      catchKind,
      anticipated: false,
      tested: new Set(),
      isJumpCatch,
      underthrown,
      forcedLob: solved.forcedLob,
    };
    this.owner = null;
    this.pendingPass = undefined;
    this.passed = true;
    this.hasThrownForwardPass = true;
    this.phase = 'flight';
    this.transferState='FORWARD_PASS';
    // IFAF Hard Rule: the instant a forward pass is released, ALL 4 non-target offensive teammates brake & freeze!
    this.activateIfafNoScreen(pending.target);
    this.aiReleaseSeconds=this.playClock;
    if(solved.high)this.onRecordedCue?.('lob',this.quarterback);
    this.flightAssignWait = 0;

    // Emit authoritative pass_attempt stat event
    const passId = `play${this.playSerial}:pass`;
    this.activePassId = passId;
    this.activePassStartZ = start.z;
    this.activePassCompleted = false;
    this.onStatEvent?.({
      id: `${passId}:attempt`,
      type: 'pass_attempt',
      passId,
      passerId: this.stablePlayerId(this.quarterback),
    });
  }

  gesture(g: StickGesture, meta?: GestureMeta): void {
    if (g === 'duck_end') {
      // Duck step runs strictly to original clip.duration (LoopOnce) — releasing key NEVER extends or cuts it!
      return;
    }
    if (this.phase === 'over') {
      if (g === 'tap') this.restart();
      return;
    }
    if (this.phase === 'dead') {
      if (g === 'tap') this.nextPlay();
      return;
    }
    if (this.phase === 'ready') {
      if (g === 'tap') this.snap();
      return;
    }
    const p = this.players[this.controlled];
    if (p.recovery > 0 || (this.localDefense && this.defenseAutoPilot)) return;
    if (g === 'tap' && this.phase === 'flight') {
      if (!this.localDefense || !this.defenseAssist) this.requestSpaceAction();
      return;
    }
    if (this.owner !== this.controlled) {
      const explicitDirSwipe = meta?.dirX !== undefined && meta?.dirY !== undefined && g !== 'tap';
      if ((!this.defenseAssist || this.networkSnap || explicitDirSwipe) && p.team !== this.possession && ['left', 'right', 'up', 'down', 'left_left', 'right_right', 'left_right', 'right_left', 'tap'].includes(g)) {
        if (g === 'tap') {
          const carrier = this.owner !== null ? this.players[this.owner] : undefined;
          const dist = carrier ? Math.hypot(carrier.position.x - p.position.x, carrier.position.z - p.position.z) : Infinity;
          if (this.snapElapsed < this.snapReceiveSeconds + 0.25 || dist > 3.5) return;
        }
        const dirHint = meta?.dirX !== undefined && meta?.dirY !== undefined ? { x: meta.dirX, y: meta.dirY } : undefined;
        this.attemptFlag(this.controlled, g, false, false, false, dirHint);
      }
      return;
    }
    const paired = ['left_left', 'right_right', 'left_right', 'right_left'].includes(g);
    const activeActionSpec = p.action ? this.specs.get(p.action.kind) : undefined;
    const activeActionRate = p.action ? (p.action.kind === 'dive' ? GAMEPLAY_V21.skills.dive.animation : p.action.kind.startsWith('spin_') ? GAMEPLAY_V21.skills.spin.animation : p.action.kind.startsWith('cut_') ? GAMEPLAY_V21.skills.cut.animation : GAMEPLAY_V21.skills.juke.animation) : 1;
    const activeEffLen = activeActionSpec ? Math.max(0.18, activeActionSpec.length / activeActionRate) : 1;
    // Last-15% Cancel Window allows crisp chaining straight from one evasion into the next without stalling!
    const inCancelWindow = Boolean(p.action && p.action.kind !== 'dive' && p.action.elapsed >= activeEffLen * 0.85);
    const chain = (paired && p.gestureWindowUntil > this.totalTime) || inCancelWindow;
    if (g !== 'duck_start') {
      if ((p.cooldown > 0 && !chain) || (p.skillLockUntil > this.totalTime && !chain) || (p.action && !chain) || this.pendingPass) return;
    } else if (this.pendingPass) {
      return;
    }
    if (paired) p.gestureWindowUntil = 0;
    else if (g === 'left' || g === 'right') p.gestureWindowUntil = this.totalTime + 0.38;
    const tier = STARS[p.stars - 1];
    let kind: MotionKind | undefined;
    let skill: 'cut_left' | 'cut_right' | 'juke' | 'juke_rl' | 'juke_rl_mirror' | undefined;
    let evasionTier: 1 | 2 | 3 = 2;

    // Module 3: 3-tier distance-mapped evasions (Short: Hip Swivel | Mid: Side Hop | Full: Double Cut) + strict non-repeat lock
    const pickDirectionalEvasion = (dirSide: 'left' | 'right', requestedTier: 0 | 1 | 2 | 3) => {
      const pool: { id: string; tier: 1 | 2 | 3; action: 'juke' | 'hop_right' | 'spin_left' | 'spin_right' | 'juke_rl' | 'juke_rl_mirror'; label: string }[] =
        dirSide === 'left'
          ? [
              { id: 'spin_left', tier: 1, action: 'spin_left', label: '快甩胯' },
              { id: 'juke', tier: 2, action: 'juke', label: '侧向跳步' },
              { id: 'juke_rl', tier: 3, action: 'juke_rl', label: '双重变向' },
            ]
          : [
              { id: 'spin_right', tier: 1, action: 'spin_right', label: '快甩胯' },
              { id: 'hop_right', tier: 2, action: 'hop_right', label: '侧向跳步' },
              { id: 'juke_rl_mirror', tier: 3, action: 'juke_rl_mirror', label: '双重变向' },
            ];
      const available = pool.filter((item) => this.specs.has(item.action));
      const usable = available.length ? available : [pool[0]];
      const nonRepeat = p.lastEvasionMoveId ? usable.filter((item) => item.id !== p.lastEvasionMoveId) : usable;
      const candidates = nonRepeat.length ? nonRepeat : usable;
      let chosen = candidates[0];
      if (requestedTier > 0) {
        const exact = candidates.find((item) => item.tier === requestedTier);
        if (exact) {
          chosen = exact;
        } else {
          chosen = candidates.reduce((best, cur) =>
            Math.abs(cur.tier - requestedTier) < Math.abs(best.tier - requestedTier) ? cur : best,
          );
        }
      } else {
        chosen = !p.lastEvasionMoveId ? candidates[0] : candidates[Math.floor(this.random() * candidates.length) % candidates.length];
      }
      p.lastEvasionMoveId = chosen.id;
      return chosen;
    };

    if (g === 'left' || g === 'right') {
      const dragTier = meta?.tier ?? (meta?.ratio !== undefined ? classifyRightStickTier(meta.ratio) : 0);
      const chosen = pickDirectionalEvasion(g, dragTier);
      evasionTier = chosen.tier;
      if (chosen.action === 'juke_rl' || chosen.action === 'juke_rl_mirror') {
        skill = chosen.action;
      } else {
        kind = chosen.action;
      }
      this.lastAction = chosen.label;
    }
    if (g === 'left_left') {
      kind = 'juke';
      evasionTier = 2;
      this.lastAction = '左侧跳';
    }
    if (g === 'right_right') {
      kind = 'hop_right';
      evasionTier = 2;
      this.lastAction = '右侧跳';
    }
    if (g === 'circle_ccw' || g === 'circle_cw') {
      this.message = '完整旋转暂跳过，后续补充';
      return;
    }
    if (g === 'left_right' || g === 'right_left') {
      if (p.stars < 2) {
        this.message = '连续晃动需要 2 星';
        return;
      }
      evasionTier = 3;
      skill = g === 'left_right' ? 'juke_rl_mirror' : 'juke_rl';
      this.lastAction = '双重变向';
    }
    if (g === 'down') {
      if (p.stars < 2) {
        this.message = '急停需要 2 星';
        return;
      }
      p.hardStopping = true;
      evasionTier = 1;
      kind = this.pickEqual(['stop_45_l', 'stop_45_l_mirror']);
      this.lastAction = '急停';
    }
    if (g === 'duck_start') {
      if (p.stars < 3) {
        this.message = '鸭子步需要 3 星';
        return;
      }
      // Module 3: 1.0s reload cooldown replaces the 1-per-down hard cap!
      const remReload = Math.max(0, p.duckCooldownUntil - this.totalTime);
      p.duckWalkCooldownRemaining = remReload;
      if (p.duck || remReload > 1e-4) {
        return;
      }
      kind = 'duck';
      const duckClipLen = this.specs.get(kind)?.length ?? this.specs.get('duck')?.length ?? 2.0667;
      p.duck = true;
      p.duckWalkUsedThisDown = true;
      p.duckClock = 0;
      p.duckDuration = duckClipLen;
      p.duckVulnerableUntil = this.totalTime + duckClipLen + EVASION_CONFIG.duckPostRecoverySeconds;
      this.lastAction = '鸭子步';
    }
    if (g === 'up_up' || g === 'down_down') {
      this.message = p.stars < 2 ? '此动作需要 2 星' : '伸手 / 放地：尚缺已确认动画，本版未开放';
      return;
    }
    if (g === 'up') {
      if (p.stars < 2) {
        this.message = '前向躲旗需要 2 星';
        return;
      }
      evasionTier = 1;
      kind = this.pickEqual(['spin_left', 'spin_right']);
      if (!this.specs.has(kind)) kind = this.pickEqual(['hop_right', 'juke']);
      this.lastAction = '前向甩胯';
    }
    if (kind || skill || g === 'down') {
      const effectiveCooldown = p.duck ? tier.cooldown : evasionTier === 1 ? 0.55 : evasionTier === 2 ? 0.78 : 0.95;
      p.cooldown = effectiveCooldown;
      p.skillLockUntil = this.totalTime + effectiveCooldown;
      if (this.controlled === this.owner) {
        this.skillCooldowns.reset();
        this.skillCooldowns.activate('fancy', effectiveCooldown);
      }
      if (!p.duck) {
        p.evadeStartTime = this.totalTime;
        p.evadeUntil = this.totalTime + 0.65;
        this.onEvasionJuice?.(evasionTier, skill ?? kind ?? g, this.controlled);
      }
      if (!p.duck && (kind || skill) && g !== 'left' && g !== 'right') {
        p.lastEvasionMoveId = skill ?? kind;
      }
      if (kind) {
        if (kind === 'juke' || kind === 'hop_right' || kind === 'spin_left' || kind === 'spin_right')
          p.action = { kind, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
        else {
          this.visual(p, kind);
          if (p.duck && p.visual) p.visual.rate = 1.0;
        }
      }
      if (skill) {
        p.action = { kind: skill, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
      }
      this.message = this.lastAction;
    }
  }

  requestFlagPull(id: number, g: StickGesture = 'up', ai = false, dirHint?: { x: number; y: number }): boolean {
    if (!ai && this.defenseAssist && !this.networkSnap && !dirHint) return false;
    const before = this.flagDebug.requests;
    if (ai) this.autoPullFlag(id);
    else this.attemptFlag(id, g, false, false, false, dirHint);
    return this.flagDebug.requests > before;
  }

// @studio-start
  /** Trailer Studio deterministic hook: launches a guaranteed diving flag pull on the active ball carrier. */
  trailerForceDivingFlagPull(defenderIndex: number): boolean {
    if (this.owner === null || this.phase !== 'live') return false;
    const carrier = this.players[this.owner];
    const def = this.players[defenderIndex];
    if (!carrier || !def || def.team === carrier.team) return false;
    const dx = carrier.position.x - def.position.x;
    const dz = carrier.position.z - def.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 1.8) {
      const dirX = Math.sin(carrier.yaw);
      const dirZ = Math.cos(carrier.yaw);
      def.position.x = clamp(carrier.position.x - dirX * 1.15 + dirZ * 0.45, -FIELD.halfWidth + 0.6, FIELD.halfWidth - 0.6);
      def.position.z = clamp(carrier.position.z - dirZ * 1.15 - dirX * 0.45, -FIELD.halfLength + 0.6, FIELD.halfLength - 0.6);
    }
    const aimX = carrier.position.x - def.position.x;
    const aimZ = carrier.position.z - def.position.z;
    const aimLen = Math.max(0.01, Math.hypot(aimX, aimZ));
    def.yaw = Math.atan2(aimX, aimZ);
    def.cooldown = 0;
    def.recovery = 0;
    def.staggerTimer = 0;
    carrier.evadeUntil = 0;
    carrier.duck = false;
    def.action = { kind: 'dive', elapsed: 0, startYaw: def.yaw, origin: { ...def.position }, serial: ++def.actionSerial };
    def.attempt = {
      player: defenderIndex,
      elapsed: 0,
      contact: Math.max(0.18, (this.specs.get('dive')?.event_seconds ?? 0.63) / 1.65),
      done: false,
      dive: true,
      direction: { x: aimX / aimLen, z: aimZ / aimLen },
    };
    return true;
  }

// @studio-end
  private attemptFlag(id: number, g: StickGesture = 'up', ai = false, assisted = false, assistedDive = false, dirHint?: { x: number; y: number }): void {
    const p = this.players[id];
    if(this.owner===null||this.players[this.owner].team===p.team||this.phase!=='live')return;
    if (p.cooldown > 0 || p.recovery > 0 || p.attempt || p.staggerTimer > 0) return;
    const tier = STARS[p.stars - 1],
      screen = this.direction('home') < 0 ? 1 : -1;
    const carrier = this.owner !== null ? this.players[this.owner] : undefined;
    const carrierDist = carrier && carrier.team !== p.team
      ? Math.hypot(carrier.position.x - p.position.x, carrier.position.z - p.position.z)
      : Infinity;
    const carrierBlocked = Boolean(carrier?.isBlockedByDefenders);
    const dive = assisted ? assistedDive : carrierDist > DEFENSE_CONTROL.pullRange && p.stars >= 2;
    const reachTime = carrierBlocked ? COLLISION_CONFIG.blockedPullWindowSec :
      this.inRedZone && this.passed && !this.returning && carrier && FIELD.goal-carrier.position.z*this.direction()<=3*FIELD.yard
        ? RED_ZONE.quickReach : .2;
    if (dive && !this.canDive(p)) return;
    let direction = { x: Math.sin(p.yaw), z: Math.cos(p.yaw) };
    if ((ai || assisted) && carrier && carrier.team !== p.team) {
      const leadX = carrier.position.x + carrier.velocity.x * (assisted ? .07 : .14) - p.position.x;
      const leadZ = carrier.position.z + carrier.velocity.z * (assisted ? .07 : .14) - p.position.z;
      const len = Math.hypot(leadX, leadZ);
      if (len > 0.01) direction = { x: leadX / len, z: leadZ / len };
    } else if (dirHint === undefined && p.role === 'rusher' && g === 'up') {
      // Rusher already faces QB: legacy gesture('up') without directional vector lunges along facing yaw toward QB!
      direction = { x: Math.sin(p.yaw), z: Math.cos(p.yaw) };
    } else {
      const fallbackInput = dirHint ?? (
        g === 'tap'
          ? undefined
          : g.startsWith('left')
            ? { x: -1, y: 0 }
            : g.startsWith('right')
              ? { x: 1, y: 0 }
              : g === 'down'
                ? { x: 0, y: 1 }
                : { x: 0, y: -1 }
      );
      const carrierDelta = carrier && carrier.team !== p.team
        ? {
            x: carrier.position.x - p.position.x,
            z: carrier.position.z - p.position.z,
            vx: carrier.velocity.x,
            vz: carrier.velocity.z,
          }
        : undefined;
      direction = resolveTopDownDiveDirection(fallbackInput, screen, carrierDelta);
    }
    if (!assisted || dive) p.yaw = Math.atan2(direction.x, direction.z);
    p.cooldown = tier.cooldown;
    if (dive) {
      p.diveReadyAt = this.totalTime + DEFENSE_CONTROL.diveCooldown;
      // Zero wind-up pause: immediately inject 1.44x top sprint impulse on frame 0!
      const launchSpeed = Math.max(p.speed, effectiveMaxSpeed(p) * 1.44);
      p.velocity.x = direction.x * launchSpeed;
      p.velocity.z = direction.z * launchSpeed;
      p.speed = launchSpeed;
      p.action = { kind: 'dive', elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
      p.visual = undefined;
      this.onDiveJuice?.('launch', id);
    } else {
      const kind: MotionKind = !assisted && p.role === 'rusher'
        ? this.pickEqual(['rusher_stop_flag', 'rusher_stop_flag_mirror', 'flag'])
        : 'flag';
      this.visual(p, kind);
      const reachTarget = reachTime;
      if (p.visual) p.visual.rate = (this.specs.get(kind)?.event_seconds ?? 0.2) / reachTarget;
    }
    const contact = dive ? .24 : reachTime;
    this.flagDebug.lastRange = carrierDist;
    this.flagDebug.requests++;this.flagDebug.lastRequester=id;this.flagDebug.lastResult='requested';
    p.attempt = { player: id, elapsed: 0, contact, done: false, dive, direction };
    if (assisted) p.attempt.assistedOwner = this.owner ?? undefined;
  }

  private contact(a: Attempt): void {
    if (a.done) return;
    a.done = true;
    this.flagDebug.resolutions++;this.flagDebug.lastResult='miss';
    if (this.owner === null || this.phase !== 'live') return;
    const p = this.players[a.player],
      carrier = this.players[this.owner];
    if (p.team === carrier.team || (a.assistedOwner !== undefined && a.assistedOwner !== this.owner)) return;
    if (a.assistedOwner !== undefined) {
      if (!a.dive && p.visual?.kind === 'flag') p.visual.elapsed = this.flagReachContactSeconds;
    }
    const dx = carrier.position.x - p.position.x,
      dz = carrier.position.z - p.position.z,
      distance = Math.hypot(dx, dz),
      isAwayRusher = p.team === 'away' && p.role === 'rusher',
      dot = distance > 0.01 ? (dx * a.direction.x + dz * a.direction.z) / distance : 1;
    const duckVulnerable = carrier.duck || this.totalTime <= carrier.duckVulnerableUntil;
    const evadeElapsed = this.totalTime - carrier.evadeStartTime;
    const inActiveEvasionWindow = !duckVulnerable && evadeElapsed >= EVASION_CONFIG.activeWindowStart && evadeElapsed <= EVASION_CONFIG.activeWindowEnd;
    const evasionShrink = inActiveEvasionWindow ? EVASION_CONFIG.radiusShrinkMeters : 0;
    const baseRadius = a.dive ? DEFENSE_CONTROL.diveRange : DEFENSE_CONTROL.pullContactRange;
    const duckRadiusMult = duckVulnerable ? 1 + EVASION_CONFIG.duckFlagRadiusBoost : 1;
    const radius = Math.max(0.75, (baseRadius - evasionShrink) * duckRadiusMult);
    const relVel = { x: carrier.velocity.x - p.velocity.x, z: carrier.velocity.z - p.velocity.z };
    const minDot = a.dive || isAwayRusher ? .15 : -.30;
    const carrierBlocked = Boolean(carrier.isBlockedByDefenders);
    const accuracy = carrierBlocked ? COLLISION_CONFIG.blockedPullAccuracy
      : a.dive ? DEFENSE_CONTROL.diveAccuracy : EVASION_CONFIG.closePullAccuracy;
    const effectiveAcc = duckVulnerable && !carrierBlocked
      ? Math.min(a.dive ? .95 : .96, accuracy + EVASION_CONFIG.duckFlagAccuracyBoost) : accuracy;
    const effectiveRadius = carrierBlocked ? Math.max(radius, 1.55) : radius;
    const hit =
      (carrierBlocked || dot > minDot) &&
      (distance <= effectiveRadius || sweptFlagContact({ x: dx, z: dz }, relVel, effectiveRadius, 1 / 60, 0.1)) &&
      this.random() < effectiveAcc;
    if (hit) {
      const dodgeActive = !duckVulnerable && !carrierBlocked && (carrier.evadeUntil > this.totalTime || inActiveEvasionWindow);
      const repeated = this.totalTime - (carrier.lastDodge ?? -Infinity) < EVASION_CONFIG.dodgeDecaySeconds;
      const evaded = dodgeActive && this.random() < EVASION_CONFIG.dodgeRate * (repeated ? EVASION_CONFIG.repeatDodgeMultiplier : 1);
      if (evaded) carrier.lastDodge = this.totalTime;
      if (!evaded) {
        // Codex Wave 1 two-flag pull state machine with anatomical left/right waist anchors!
        const rightX = Math.cos(carrier.yaw);
        const rightZ = -Math.sin(carrier.yaw);
        const flagCarrier = {
          id: carrier.id,
          team: carrier.team,
          position: { x: carrier.position.x, y: 0.92, z: carrier.position.z },
          yaw: carrier.yaw,
          anchors: {
            left: { x: carrier.position.x - rightX * 0.24, y: 0.92, z: carrier.position.z - rightZ * 0.24 },
            right: { x: carrier.position.x + rightX * 0.24, y: 0.92, z: carrier.position.z + rightZ * 0.24 },
          },
        };
        const flagDefender = {
          id: p.id,
          team: p.team,
          position: { x: p.position.x, y: 0.92, z: p.position.z },
          yaw: p.yaw,
        };
        if (this.carrierFlags.playerId !== carrier.id) {
          this.carrierFlags = createFlagState(carrier.id);
        }
        const cfg = {
          ...DEFAULT_FLAG_CONFIG,
          reach: Math.max(DEFAULT_FLAG_CONFIG.reach, radius + 0.3),
          maxBodyDistance: Math.max(DEFAULT_FLAG_CONFIG.maxBodyDistance, radius + 0.45),
          halfAngle: Math.PI,
        };
        const res = pullFlag(this.carrierFlags, { defender: flagDefender, carrier: flagCarrier, config: cfg });
        this.carrierFlags = res.state;
        let pulledAny = false;
        for (const ev of res.events) {
          if (ev.type === 'flag_pulled') {
            pulledAny = true;
            this.droppedFlags.push({
              side: ev.side,
              x: ev.dropPosition.x,
              y: ev.dropPosition.y,
              z: ev.dropPosition.z,
              carrierIndex: this.owner,
              defenderIndex: a.player,
            });
            this.flagPullSeq++;
            this.onStatEvent?.({ id: `play${this.playSerial}:fp${this.flagPullSeq}:${ev.side}`, type: 'flag_pull', playerId: this.stablePlayerId(a.player) });
            this.onRecordedCue?.('velcro', a.player);
            if (a.dive) this.onDiveJuice?.('flag_pull', a.player);
          }
        }
        // Single-flag dead-ball rule: pulling either side's flag immediately ends the play!
        if (pulledAny) {
          const isSack = carrier.slot === 0 && !this.passed && !this.handoffDone && (carrier.position.z - this.los) * this.direction() < -0.3;
          const sackLoss = Math.max(1, Math.round(Math.abs((carrier.position.z - this.los) / FIELD.yard)));
          if (isSack) {
            this.onHighlightEvent?.({
              type: 'sack',
              actorId: this.stablePlayerId(a.player),
              actorIndex: a.player,
              secondaryActorIndex: this.owner,
              position: { x: carrier.position.x, y: 1.0, z: carrier.position.z },
              title: `SACK -${sackLoss} YDS!`,
              subtitle: `后场擒杀 -${sackLoss} 码！`,
              tone: 'coral',
              yards: -sackLoss,
            });
          } else if (a.dive) {
            this.onHighlightEvent?.({
              type: 'diving_flag_pull',
              actorId: this.stablePlayerId(a.player),
              actorIndex: a.player,
              secondaryActorIndex: this.owner,
              position: { x: carrier.position.x, y: 0.9, z: carrier.position.z },
              title: 'DIVING FLAG!',
              subtitle: '飞扑绝杀拔旗！',
              tone: 'gold',
            });
          }
          this.endPlay('拔旗', carrier.position.z);
        }
      } else {
        // 44047200 Ankle-Breaker reaction: whiffed defender briefly stumbles!
        p.staggerTimer = 0.65;
        this.message = '躲过拔旗';
      }
    }
  }

  private receptionKind(p: MatchPlayer, ball: { x: number; y: number; z: number }): MotionKind {
    return selectReception({
      height: ball.y,
      lateral: receivingLateral(p.position, p.yaw, ball),
      edgeDistance: FIELD.halfWidth - Math.abs(ball.x),
    }, this.specs).kind;
  }

  private receptionMotion(p: MatchPlayer, category: MotionKind, ball: { x: number; y: number; z: number }): MotionKind {
    // Independent variation avoids consuming the seeded outcome RNG.
    const sample = Math.imul(this.playSerial + 1, 0x9e3779b1) ^ Math.imul(p.slot + 1, 0x85ebca77);
    const variation = ((sample ^ (sample >>> 16)) >>> 0) / 0x100000000;
    return selectReceptionMotion(category, {
      height: ball.y, lateral: receivingLateral(p.position, p.yaw, ball),
      edgeDistance: FIELD.halfWidth - Math.abs(ball.x), speed: p.speed, turn: p.turn, stars: p.stars, variation,
    }, this.specs);
  }

  private syncReception(p: MatchPlayer, kind: MotionKind, remaining: number): void {
    const contact = receptionContact(this.specs.get(kind)!);
    if (p.visual?.kind !== kind || !p.receiving || p.receiving.serial !== p.visual.serial) {
      this.visual(p, kind);
      if (!p.visual) return;
      const clock = prepareReceptionClock({ kind, contactSeconds: contact.seconds, estimated: contact.estimated }, remaining);
      p.receiving = { serial: p.visual.serial, contact: contact.seconds, rate: clock.rate };
    }
    if (p.visual && p.receiving) {
      p.visual.elapsed = Math.max(0, contact.seconds - Math.max(0, remaining) * p.receiving.rate);
      p.visual.rate = remaining > 0 ? p.receiving.rate : 1;
    }
  }

  private receiveReach(p: MatchPlayer, kind: MotionKind): boolean {
    return canReceiveBall({
      player: p.position, ball: this.ball, kind,
      available: p.recovery <= 0 && !p.action && !p.attempt,
      halfWidth: FIELD.halfWidth, halfLength: FIELD.halfLength,
    });
  }

  private catchBall(id: number, interception = false, grade?: InterceptionGrade): void {
    this.onRecordedCue?.(Math.abs(this.players[id].position.z-this.los)>12*FIELD.yard?'deep_catch':'catch',id);
    const p = this.players[id];
    const kind = grade ? 'jump_catch' : !interception && this.flight?.target === id
      ? this.flight.catchMotion ?? this.flight.catchKind
      : this.receptionMotion(p, this.receptionKind(p, this.ball), this.ball);
    this.syncReception(p, kind, 0);
    this.flight = undefined;
    this.owner = id;
    this.carrierSteering.reset(this.direction(p.team) as 1 | -1);
    {
      const steerDir = this.direction(p.team) as 1 | -1;
      const oppBase = p.team === this.possession ? this.defenseBase : this.offenseBase;
      this.steeringCarrierSample.x = p.position.x;
      this.steeringCarrierSample.z = p.position.z;
      this.steeringCarrierSample.vx = p.velocity.x;
      this.steeringCarrierSample.vz = p.velocity.z;
      for (let k = 0; k < 5; k++) {
        const opp = this.players[oppBase + k];
        const dst = this.steeringDefSamples[k];
        dst.x = opp.position.x;
        dst.z = opp.position.z;
        dst.vx = opp.velocity.x;
        dst.vz = opp.velocity.z;
      }
      const lane = this.carrierSteering.steer(
        {
          carrier: this.steeringCarrierSample,
          defenders: this.steeringDefSamples,
          attackDirection: steerDir,
          halfWidth: FIELD.halfWidth,
          dt: 1 / 60,
        },
        this.steeringOut,
      );
      if (lane.nearestThreatDist >= 1.65) {
        this.openLaneCueTimer = 0.80;
        this.openLaneCueDir.x = lane.dirX;
        this.openLaneCueDir.z = lane.dirZ;
      }
    }
    if (!interception) {
      this.activateIfafNoScreen(id);
    }
    this.catchHoldActor = id;
    this.catchHoldRemaining = interception ? 0.35 : CATCH_CRADLE_TRANSITION_SECONDS;
    this.carrierFlags = createFlagState(p.id);
    this.phase = 'live';
    this.controlled = p.team === 'home' ? id : this.controlled;
    p.maxSpeed = SPEED.carrier * SPEED.matchScale;
    const isOneHand = !interception && (kind === 'one_hand' || kind === 'catch_one_left');
    const isDiveCatch = !interception && (kind.startsWith('catch_dive') || isFoamPitMotion(kind) || !!p.diveCatch);
    const isJumpCatch = !interception && (kind === 'jump_catch' || kind.startsWith('catch_jump'));
    p.diveCatch = undefined;
    let nearestDefMeters = Infinity;
    if (isJumpCatch) {
      for (let dIdx = this.defenseBase; dIdx < this.defenseBase + 5; dIdx++) {
        const def = this.players[dIdx];
        const gap = Math.hypot(def.position.x - p.position.x, def.position.z - p.position.z);
        if (gap < nearestDefMeters) nearestDefMeters = gap;
      }
    }
    const contestedJumpCatch = isJumpCatch && nearestDefMeters < 1.8 * FIELD.yard;
    this.message = interception ? (grade === 'perfect' ? 'PERFECT 抄截！' : '抄截 · 回攻')
      : isOneHand ? '单手接球'
      : isDiveCatch ? '飞身接球'
      : kind.startsWith('catch_sideline') ? '边线接球'
      : isJumpCatch ? '跳起接球' : '接球成功';
    if (interception) {
      this.onHighlightEvent?.({
        type: 'interception',
        actorId: this.stablePlayerId(id),
        actorIndex: id,
        position: { x: p.position.x, y: 1.4, z: p.position.z },
        title: grade === 'perfect' ? 'PERFECT INTERCEPTION!' : 'INTERCEPTION!',
        subtitle: grade === 'perfect' ? 'PERFECT 抄截！' : '预判抄截！攻防转换！',
        tone: 'coral',
      });
    } else if (isOneHand) {
      this.onHighlightEvent?.({
        type: 'one_hand_catch',
        actorId: this.stablePlayerId(id),
        actorIndex: id,
        position: { x: p.position.x, y: 1.5, z: p.position.z },
        title: 'ONE-HAND CATCH!',
        subtitle: '神仙单手接球！',
        tone: 'gold',
      });
    } else if (isDiveCatch) {
      this.onHighlightEvent?.({
        type: 'dive_catch',
        actorId: this.stablePlayerId(id),
        actorIndex: id,
        position: { x: p.position.x, y: 0.9, z: p.position.z },
        title: 'DIVE CATCH!',
        subtitle: '飞身鱼跃接球！',
        tone: 'gold',
      });
    } else if (contestedJumpCatch) {
      this.onHighlightEvent?.({
        type: 'one_hand_catch',
        actorId: this.stablePlayerId(id),
        actorIndex: id,
        position: { x: p.position.x, y: JUMP_CATCH_HEIGHT_RANGE.default, z: p.position.z },
        title: 'SKY HIGH CATCH!',
        subtitle: '力压防守高点跳接！',
        tone: 'gold',
      });
    }
    if (this.activePassId) {
      const passId = this.activePassId;
      if (interception) {
        this.onStatEvent?.({ id: `${passId}:incomplete`, type: 'pass_incomplete', passId });
        this.onStatEvent?.({ id: `${passId}:int`, type: 'interception', playerId: this.stablePlayerId(id) });
        this.activePassId = undefined;
      } else {
        const yards = netYards(this.activePassStartZ, p.position.z, this.direction(p.team) as 1 | -1, FIELD.yard);
        this.onStatEvent?.({ id: `${passId}:complete`, type: 'pass_complete', passId, receiverId: this.stablePlayerId(id), yards });
        this.activePassCatchZ = p.position.z;
        this.activePassCompleted = true;
      }
    }
    if (interception) {
      this.returning = true;
      this.possession = p.team;
      this.pendingPass = undefined;
      this.passed = true;
      this.extra = false;
      this.firstDown = this.direction() * FIELD.goal;
      for (const q of this.players) {
        q.role = 'runner';
        q.defenseBackpedal = false;
        q.recoveryChase = false;
      }
    }
    this.updateHeldBall();
  }

  private updateFlightDefenseAssignments(): void {
    if (!this.flight) return;
    this.flightGoals.clear();
    const d = this.direction();
    const land = this.flight.to;
    const remaining = Math.max(0.08, this.flight.duration - this.flight.elapsed);
    const candidates: number[] = [];
    for (let i = this.defenseBase; i < this.defenseBase + 5; i++) {
      const p = this.players[i];
      if (!this.autoPlay && i === this.controlled && p.team === 'home') continue;
      if (p.recovery > 0 || p.action?.kind === 'dive') continue;
      candidates.push(i);
    }
    if (!candidates.length) return;
    candidates.sort(
      (a, b) =>
        Math.hypot(this.players[a].position.x - land.x, this.players[a].position.z - land.z) -
        Math.hypot(this.players[b].position.x - land.x, this.players[b].position.z - land.z),
    );
    // Primary Pass Breaker undercuts the throw lane (-0.65m) if reachable
    const breaker = candidates.shift()!;
    const tx = land.x - this.flight.from.x,
      tz = land.z - this.flight.from.z,
      tl = Math.max(0.01, Math.hypot(tx, tz));
    const lane = { x: land.x - (tx / tl) * 0.65, z: land.z - (tz / tl) * 0.65 };
    const breakerDist = Math.hypot(this.players[breaker].position.x - lane.x, this.players[breaker].position.z - lane.z);
    this.flightGoals.set(breaker, breakerDist < effectiveMaxSpeed(this.players[breaker]) * remaining + 0.7 ? lane : { x: land.x, z: land.z });

    // Deepest remaining defender takes +3.0m over-the-top safety cap
    if (candidates.length) {
      candidates.sort((a, b) => this.players[b].position.z * d - this.players[a].position.z * d);
      const safety = candidates[0];
      this.flightGoals.set(safety, {
        x: clamp(land.x, -FIELD.halfWidth + 0.8, FIELD.halfWidth - 0.8),
        z: clamp(land.z + d * 3.0, -FIELD.halfLength + 0.8, FIELD.halfLength - 0.8),
      });
    }
  }

  private advanceFlight(dt: number): void {
    const f = this.flight!;
    const oldElapsed = f.elapsed;
    f.elapsed += dt;
    this.flightAssignWait -= dt;
    if (this.flightAssignWait <= 0) {
      this.flightAssignWait = 0.15;
      this.updateFlightDefenseAssignments();
    }

    if (f.throwAway) {
      const t = clamp(f.elapsed / f.duration, 0, 1);
      const arc = sampleGodotPass(f.from, f.to, f.duration, f.elapsed, f.drag, f.gravityScale);
      Object.assign(this.ball, arc.position);
      Object.assign(this.observedBallVelocity, arc.velocity);
      if (t >= 1) {
        this.startLooseBall('弃球出界');
      }
      return;
    }

    const receiver = this.players[f.target];
    const remaining = Math.max(0, f.duration - f.elapsed);
    const passDistMeters = Math.hypot(f.to.x - f.from.x, f.to.z - f.from.z);
    const passDistYards = passDistMeters / FIELD.yard;
    const deep = passDistYards >= DEEP_TRACK_YARDS;
    const incomingX = (f.from.x - f.to.x) / Math.max(.01, passDistMeters);
    const incomingZ = (f.from.z - f.to.z) / Math.max(.01, passDistMeters);
    const backToPasser = Math.sin(receiver.yaw) * incomingX + Math.cos(receiver.yaw) * incomingZ < 0.25;
    if ((deep || (passDistYards >= 14 && backToPasser)) && remaining <= DEEP_TRACK_SECONDS) {
      (receiver.lookTarget ??= { x: 0, z: 0 }).x = receiver.position.x + incomingX * 3;
      receiver.lookTarget.z = receiver.position.z + incomingZ * 3;
      receiver.lookbackUntil = this.totalTime + .08;
    }
    let nearestDefMeters = Infinity;
    for (let i = this.defenseBase; i < this.defenseBase + 5; i++) {
      const def = this.players[i];
      const dDef = Math.hypot(def.position.x - receiver.position.x, def.position.z - receiver.position.z);
      if (dDef < nearestDefMeters) nearestDefMeters = dDef;
    }
    const nearestDefYards = nearestDefMeters / FIELD.yard;
    const isShortOrOpen =
      passDistYards <= CATCH_PROBABILITY_CONFIG.shortPassMaxYards ||
      nearestDefYards >= CATCH_PROBABILITY_CONFIG.openReceiverYards;
    // Final 0.25s smooth homing step for short/open receivers so they cleanly arrive under the pass!
    if (
      isShortOrOpen &&
      remaining > 0 &&
      remaining <= CATCH_PROBABILITY_CONFIG.homingFinalWindowSeconds &&
      !receiver.action &&
      receiver.recovery <= 0
    ) {
      const aimX = deep ? f.to.x - incomingX * CATCH_HAND_FORWARD_OFFSET_METERS : f.to.x;
      const aimZ = deep ? f.to.z - incomingZ * CATCH_HAND_FORWARD_OFFSET_METERS : f.to.z;
      const dxTo = aimX - receiver.position.x;
      const dzTo = aimZ - receiver.position.z;
      const gapTo = Math.hypot(dxTo, dzTo);
      if (gapTo > 0.05 && gapTo < 1.85) {
        const pullStep = Math.min(gapTo, dt * 1.45);
        receiver.position.x = clamp(receiver.position.x + (dxTo / gapTo) * pullStep, -FIELD.halfWidth + 0.35, FIELD.halfWidth - 0.35);
        receiver.position.z = clamp(receiver.position.z + (dzTo / gapTo) * pullStep, -FIELD.halfLength + 0.35, FIELD.halfLength - 0.35);
      }
    }

    // Task 4: Forced Turn-to-Ball in final 0.35s arrival span (eliminates ball passing through back/torso!)
    if (remaining <= TURN_TO_BALL_WINDOW_SECONDS && !receiver.action && receiver.recovery <= 0) {
      let toBallX = deep ? incomingX : this.ball.x - receiver.position.x;
      let toBallZ = deep ? incomingZ : this.ball.z - receiver.position.z;
      if (Math.hypot(toBallX, toBallZ) < 0.25) {
        toBallX = f.from.x - receiver.position.x;
        toBallZ = f.from.z - receiver.position.z;
      }
      if (Math.hypot(toBallX, toBallZ) > 0.05) {
        const faceBallYaw = Math.atan2(toBallX, toBallZ);
        const turnDelta = angleDelta(receiver.yaw, faceBallYaw);
        // Fast athletic turn (~18 rad/s completes full 180° turnaround in ~0.17s, well before ball contact)
        receiver.yaw += clamp(turnDelta, -18 * dt, 18 * dt);
        receiver.lookTarget = { x: this.ball.x, z: this.ball.z };
        // Keep intercept point on the receiver's front hand plane (+0.35m ahead of chest) so ball never penetrates torso
        if (!f.handOffsetApplied && !f.underthrown && Math.hypot(receiver.position.x - f.to.x, receiver.position.z - f.to.z) <= 1.35) {
          const toLen = Math.hypot(toBallX, toBallZ);
          const ux = toBallX / toLen;
          const uz = toBallZ / toLen;
          const handX = clamp(receiver.position.x + ux * CATCH_HAND_FORWARD_OFFSET_METERS, -FIELD.halfWidth + 0.3, FIELD.halfWidth - 0.3);
          const handZ = clamp(receiver.position.z + uz * CATCH_HAND_FORWARD_OFFSET_METERS, -FIELD.halfLength + 0.3, FIELD.halfLength - 0.3);
          const shift = Math.hypot(handX - f.to.x, handZ - f.to.z);
          if (shift <= 0.65) {
            f.to.x = handX;
            f.to.z = handZ;
          } else {
            f.to.x = clamp(f.to.x + ux * CATCH_HAND_FORWARD_OFFSET_METERS, -FIELD.halfWidth + 0.3, FIELD.halfWidth - 0.3);
            f.to.z = clamp(f.to.z + uz * CATCH_HAND_FORWARD_OFFSET_METERS, -FIELD.halfLength + 0.3, FIELD.halfLength - 0.3);
          }
          f.handOffsetApplied = true;
        }
      }
    }

    let catchMotion = f.catchMotion ?? this.receptionMotion(receiver, f.catchKind, f.to);
    if (this.venueHasFoamPit && !this.networkSnap && !f.anticipated && catchMotion.startsWith('catch_dive')
      && (nearestDefMeters < 2.6 || receiver.speed > 4.5) && !receiver.action && receiver.recovery <= 0) {
      const variant = FOAM_PIT_MOTIONS[(this.playSerial + receiver.slot) % FOAM_PIT_MOTIONS.length];
      const spec = this.specs.get(variant);
      const contact = spec?.event_seconds ?? Infinity;
      if (remaining >= contact && remaining <= contact + .12) {
        catchMotion = variant;
        f.catchMotion = variant;
        f.anticipated = true;
        this.syncReception(receiver, variant, remaining);
      }
    }
    const event = receptionContact(this.specs.get(catchMotion)!).seconds;
    // Task 2: Jump catch triggers strictly 0.30s..0.40s BEFORE ball arrival so outstretched hands meet ball at apex!
    const prepareWindow = f.isJumpCatch
      ? clamp(
          Math.max(JUMP_CATCH_PRE_TAKEOFF_SECONDS.min, Math.min(JUMP_CATCH_PRE_TAKEOFF_SECONDS.max, event * 0.65)),
          JUMP_CATCH_PRE_TAKEOFF_SECONDS.min,
          JUMP_CATCH_PRE_TAKEOFF_SECONDS.max,
        )
      : Math.min(catchMotion === f.catchKind ? 0.58 : 0.86, Math.max(0.18, event / 1.15));
    if (!receiver.action && receiver.recovery <= 0 && remaining <= prepareWindow
      && (f.isJumpCatch || catchMotion === f.catchKind || Math.hypot(receiver.position.x - f.to.x, receiver.position.z - f.to.z) < 1.5 + receiver.speed * remaining)) {
      f.catchMotion = catchMotion;
      f.anticipated = true;
      this.syncReception(receiver, catchMotion, remaining);
      receiver.lookTarget = { x: this.ball.x, z: this.ball.z };
    }
    const t = clamp(f.elapsed / f.duration, 0, 1);
    const previousX = this.ball.x, previousY = this.ball.y, previousZBeforeSample = this.ball.z;
    const arc=sampleGodotPass(f.from,f.to,f.duration,f.elapsed,f.drag,f.gravityScale);
    Object.assign(this.ball,arc.position);
    const previous={...this.observedBallVelocity};
    Object.assign(this.observedBallVelocity,arc.velocity);
    for(const axis of ['x','y','z'] as const)this.observedBallAcceleration[axis]=f.elapsed>dt*1.5?(arc.velocity[axis]-previous[axis])/Math.max(dt,.001):0;

    // FF 0.3.3/0.3.4: High reachable defenders also jump-contest; elevated pass deflection & contested incomplete odds
    // Compute the LOS crossing against consecutive samples of this pass,
    // including the release sample when the animation puts the hand over LOS.
    const releaseDepth = (f.from.z - this.los) * this.direction();
    const previousZ = oldElapsed <= 0 && releaseDepth <= .45
      ? f.from.z - Math.max(0, releaseDepth) * this.direction() : oldElapsed <= 0 ? f.from.z : previousZBeforeSample;
    if (this.updateInterception(f, previousZ)) return;
    const manualDefense = this.manualInterception;
    const maxContestY = f.high ? 2.75 : 2.42;
    if (!f.prompt && !f.response && t > 0.34 && this.ball.y < maxContestY) {
      for (let i = this.defenseBase; i < this.defenseBase + 5; i++) {
        const p = this.players[i],
          distance = Math.hypot(p.position.x - this.ball.x, p.position.z - this.ball.z);
        if (distance > 1.72 || f.tested.has(i) || (manualDefense && i === this.controlled)) continue;
        const contestKind = this.receptionKind(p, this.ball);
        if (!this.receiveReach(p, contestKind)) continue;
        f.tested.add(i);
        const tier = STARS[p.stars - 1],
          rush = p.slot === 0,
          intercept = rush ? [0, 0, 0.01][p.stars - 1] : tier.intercept,
          breakup = rush ? [0.06, 0.18, 0.34][p.stars - 1] : tier.breakup,
          roll = this.random();
        if (this.ball.y > 1.55) this.syncReception(p, contestKind, 0);
        if (!manualDefense && roll < intercept) {
          this.catchBall(i, true);
          if (rush) this.message = '破坏传球后接回 · 回攻';
          return;
        }
        if (roll >= intercept && roll < intercept + breakup) {
          this.syncReception(p, contestKind, 0);
          this.startLooseBall('破坏传球', i);
          return;
        }
      }
    }
    if (t >= 1) {
      const p = this.players[f.target];
      const ctrl = this.players[this.controlled];
      if (!deep && !manualDefense && ctrl && ctrl.diveCatch && !ctrl.diveCatch.used && Math.hypot(ctrl.position.x - this.ball.x, ctrl.position.z - this.ball.z) <= 2.4) {
        ctrl.diveCatch.used = true;
        this.catchBall(this.controlled, ctrl.team !== this.possession);
        return;
      }
      let closestDef: MatchPlayer | undefined;
      let closestDefIdx = -1;
      let closestDist = Infinity;
      for (let i = this.defenseBase; i < this.defenseBase + 5; i++) {
        const def = this.players[i];
        const dDef = Math.hypot(def.position.x - p.position.x, def.position.z - p.position.z);
        if (dDef < closestDist) {
          closestDist = dDef;
          closestDef = def;
          closestDefIdx = i;
        }
      }
      const arrivalDefYards = closestDist / FIELD.yard;
      const handPt = {
        x: p.position.x + Math.sin(p.yaw) * CATCH_HAND_FORWARD_OFFSET_METERS,
        z: p.position.z + Math.cos(p.yaw) * CATCH_HAND_FORWARD_OFFSET_METERS,
      };
      const handReach = canReceiveBall({
        player: handPt,
        ball: this.ball,
        kind: f.catchKind,
        available: p.recovery <= 0 && !p.action && !p.attempt,
        halfWidth: FIELD.halfWidth,
        halfLength: FIELD.halfLength,
      });
      if (deep) {
        const frontX = Math.sin(p.yaw), frontZ = Math.cos(p.yaw);
        const facing = frontX * incomingX + frontZ * incomingZ;
        const dx = this.ball.x - previousX, dz = this.ball.z - previousZBeforeSample;
        const segment = dx * dx + dz * dz;
        const hit = segment > 1e-6 ? clamp(((handPt.x - previousX) * dx + (handPt.z - previousZBeforeSample) * dz) / segment, 0, 1) : 1;
        const x = previousX + dx * hit, z = previousZBeforeSample + dz * hit;
        const y = previousY + (this.ball.y - previousY) * hit;
        const reachesHands = facing > DEEP_RECEIVE_MIN_DOT &&
          (x - p.position.x) * frontX + (z - p.position.z) * frontZ >= .05 &&
          canReceiveBall({ player: handPt, ball: { x, y, z }, kind: f.catchKind,
            available: p.recovery <= 0 && !p.action && !p.attempt, halfWidth: FIELD.halfWidth, halfLength: FIELD.halfLength });
        if (!reachesHands) {
          this.startLooseBall('传球未完成');
          return;
        }
      }
      const canMagnetCatch =
        !f.underthrown &&
        (passDistYards <= CATCH_PROBABILITY_CONFIG.shortPassMaxYards ||
          arrivalDefYards >= CATCH_PROBABILITY_CONFIG.openReceiverYards) &&
        p.recovery <= 0 &&
        !p.action &&
        !p.attempt &&
        Math.abs(p.position.x) <= FIELD.halfWidth &&
        Math.abs(p.position.z) <= FIELD.halfLength &&
        Math.abs(this.ball.x) <= FIELD.halfWidth &&
        Math.abs(this.ball.z) <= FIELD.halfLength &&
        Math.min(
          Math.hypot(p.position.x - this.ball.x, p.position.z - this.ball.z),
          Math.hypot(handPt.x - this.ball.x, handPt.z - this.ball.z),
        ) <=
          1.25 + CATCH_PROBABILITY_CONFIG.shortOpenMagnetBonusMeters;

      if (!deep && !this.receiveReach(p, f.catchKind) && !handReach && !canMagnetCatch) {
        this.startLooseBall('传球未完成');
        return;
      }

      // Preserve tight-coverage (< 1.5 yards) competitive pass break-ups (PBU); never rob open receivers!
      const tightCoverageMeters = CATCH_PROBABILITY_CONFIG.tightCoverageYards * FIELD.yard;
      if (closestDef && closestDist < tightCoverageMeters) {
        const proximity = clamp((tightCoverageMeters - closestDist) / tightCoverageMeters, 0, 1);
        const arrivalBreakup = 0.16 + proximity * 0.24;
        if (this.random() < arrivalBreakup) {
          this.syncReception(closestDef, this.receptionKind(closestDef, this.ball), 0);
          this.startLooseBall('破坏传球', closestDefIdx);
          return;
        }
      }

      const catchProb = computeCatchProbability({
        passDistYards,
        nearestDefenderDistYards: arrivalDefYards,
        catchKind: f.catchKind,
        nearSideline: FIELD.halfWidth - Math.abs(p.position.x) < 1.2,
      });
      if (this.random() >= catchProb) {
        this.startLooseBall('传球未完成');
        return;
      }
      f.catchMotion ??= this.receptionMotion(p, f.catchKind, this.ball);
      this.catchBall(f.target);
    }
  }

  /** Transitions an incomplete, batted, or thrown-away pass into realistic turf bounce & roll physics before whistling dead. */
  private startLooseBall(reason: '传球未完成' | '破坏传球' | '弃球出界', battedBy?: number): void {
    this.flight = undefined;
    const vx0 = this.observedBallVelocity.x;
    const vy0 = this.observedBallVelocity.y;
    const vz0 = this.observedBallVelocity.z;
    const sideKick = (this.random() < 0.5 ? -1 : 1) * (2.2 + this.random() * 2.1);
    const velocity =
      reason === '破坏传球'
        ? { x: vx0 * 0.32 + sideKick, y: Math.max(2.6, Math.abs(vy0) * 0.45 + 2.4), z: vz0 * 0.25 + (this.random() - 0.5) * 2.4 }
        : { x: vx0 * 0.55 + (this.random() - 0.5) * 1.1, y: Math.min(-3.4, vy0 * 0.72), z: vz0 * 0.55 };
    this.looseBall = {
      reason,
      velocity,
      spin: { x: 8 + this.random() * 10, y: (this.random() - 0.5) * 14, z: (this.random() - 0.5) * 14 },
      rotation: { x: 0.4, y: Math.atan2(velocity.x, velocity.z || 1), z: 0 },
      elapsed: 0,
      duration: reason === '弃球出界' ? 0.68 : 1.02 + this.random() * 0.22,
      bounces: 0,
      battedBy,
    };
    this.message = reason;
    if (reason === '破坏传球' && battedBy !== undefined && battedBy >= 0) {
      this.onHighlightEvent?.({
        type: 'pass_breakup',
        actorId: this.stablePlayerId(battedBy),
        actorIndex: battedBy,
        position: { x: this.ball.x, y: this.ball.y, z: this.ball.z },
        title: 'PASS BREAKUP!',
        subtitle: '关键拍飞破坏！',
        tone: 'cobalt',
      });
    }
  }

  private advanceLooseBall(dt: number): void {
    const lb = this.looseBall;
    if (!lb) return;
    lb.elapsed += dt;
    lb.velocity.y -= 15.8 * dt;
    const maxX = lb.reason === '弃球出界' ? FIELD.halfWidth + 4.5 : FIELD.halfWidth + 1.5;
    this.ball.x = clamp(this.ball.x + lb.velocity.x * dt, -maxX, maxX);
    this.ball.y += lb.velocity.y * dt;
    this.ball.z = clamp(this.ball.z + lb.velocity.z * dt, -FIELD.halfLength - 1.5, FIELD.halfLength + 1.5);
    lb.rotation.x += lb.spin.x * dt;
    lb.rotation.y += lb.spin.y * dt;
    lb.rotation.z += lb.spin.z * dt;

    const turfY = 0.14;
    if (this.ball.y <= turfY) {
      this.ball.y = turfY;
      const impactSpeed = Math.abs(lb.velocity.y);
      if (lb.velocity.y < -0.95 && lb.bounces < 3) {
        lb.bounces++;
        const restitution = lb.bounces === 1 ? 0.56 : lb.bounces === 2 ? 0.46 : 0.34;
        lb.velocity.y = impactSpeed * (restitution + this.random() * 0.08);
        lb.velocity.x = lb.velocity.x * 0.68 + (this.random() - 0.5) * 3.4;
        lb.velocity.z = lb.velocity.z * 0.68 + (this.random() - 0.5) * 2.8;
        lb.spin.x = (this.random() - 0.5) * 18;
        lb.spin.y = (this.random() - 0.5) * 18;
        lb.spin.z = (this.random() - 0.5) * 18;
        this.onBallBounce?.(this.ball.x, this.ball.z, clamp(impactSpeed / 7.5, 0.3, 1));
      } else {
        lb.velocity.y = 0;
        const damp = Math.exp(-3.6 * dt);
        lb.velocity.x *= damp;
        lb.velocity.z *= damp;
        lb.spin.x *= damp;
        lb.spin.y *= damp;
        lb.spin.z *= damp;
      }
    }
    if (!lb.decorative && lb.elapsed >= lb.duration) {
      const reason = lb.reason;
      this.looseBall = undefined;
      this.endPlay(reason, this.los, false);
    }
  }

  /** Called by renderer with exact world-space `BallSocket` hand coordinates so post-play spikes/tosses detach seamlessly. */
  syncReleaseOrigin(x: number, y: number, z: number): void {
    this.releaseHandOrigin = { x, y, z };
  }

  private triggerDeadBallRelease(rel: DeadBallReleaseState): void {
    rel.released = true;
    const actor = this.players[rel.actorIndex];
    const yaw = actor?.yaw ?? 0;
    const fwdX = Math.sin(yaw);
    const fwdZ = Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    const origin = this.releaseHandOrigin ?? {
      x: (actor?.position.x ?? this.ball.x) + fwdX * 0.25 - rightX * 0.22,
      y: rel.kind === 'td_spike' ? 1.48 : 1.18,
      z: (actor?.position.z ?? this.ball.z) + fwdZ * 0.25 - rightZ * 0.22,
    };
    this.ball.x = origin.x;
    this.ball.y = Math.max(0.25, origin.y);
    this.ball.z = origin.z;

    let reason: LooseBallState['reason'] = '死球放球';
    let vx = 0;
    let vy = 0;
    let vz = 0;
    let spinScale = 14;

    if (rel.kind === 'td_spike') {
      // Authoritative downward spike into the endzone turf -> energetic irregular bounce!
      reason = '达阵砸球';
      vx = fwdX * 1.45 + (this.random() - 0.5) * 0.9;
      vy = -7.8;
      vz = fwdZ * 1.45 + (this.random() - 0.5) * 0.9;
      spinScale = 22;
    } else if (rel.kind === 'td_toss') {
      // Casual celebratory side-toss onto nearby grass
      reason = '达阵抛球';
      const side = this.random() < 0.5 ? 1 : -1;
      vx = fwdX * 1.9 + rightX * side * 1.75;
      vy = 2.65;
      vz = fwdZ * 1.9 + rightZ * side * 1.75;
      spinScale = 14;
    } else if (rel.kind === 'int_toss') {
      // Interception secure cradle -> toss aside before celebrating
      reason = '抄截抛球';
      const side = this.random() < 0.5 ? 1 : -1;
      vx = fwdX * 1.5 + rightX * side * 1.6;
      vy = 2.35;
      vz = fwdZ * 1.5 + rightZ * side * 1.6;
      spinScale = 13;
    } else {
      // Flag-pull / OOB dead-ball natural gentle drop beside carrier's feet
      reason = '死球放球';
      vx = fwdX * 0.85 - rightX * 0.95;
      vy = 0.85;
      vz = fwdZ * 0.85 - rightZ * 0.95;
      spinScale = 9;
    }

    this.owner = null;
    this.catchHoldRemaining = 0;
    this.catchHoldActor = -1;
    this.looseBall = {
      reason,
      velocity: { x: vx, y: vy, z: vz },
      spin: {
        x: (this.random() - 0.5) * spinScale,
        y: (this.random() - 0.5) * spinScale,
        z: (this.random() - 0.5) * spinScale,
      },
      rotation: { x: 0.25, y: yaw, z: 0.2 },
      elapsed: 0,
      duration: 2.4,
      bounces: 0,
      decorative: true,
    };

    if (actor && rel.pendingCelebration && !isFoamPitMotion(rel.pendingCelebration) && this.specs.has(rel.pendingCelebration)) {
      if (!this.tdRunIn || this.tdRunIn.arrived || this.tdRunIn.actorIndex !== rel.actorIndex) {
        this.visual(actor, rel.pendingCelebration);
      }
    }
  }

  /**
   * Activates IFAF Illegal-Screening prevention for ALL 4 offensive teammates except `exemptIndex`
   * (called immediately on forward pass release with `exemptIndex = flight.target`, on catch, or when a run crosses LOS).
   */
  private activateIfafNoScreen(exemptIndex?: number): void {
    const keepActive = exemptIndex ?? this.owner;
    if (keepActive === null || keepActive === undefined) return;
    this.ifafFreezeTriggered = true;
    for (let k = this.offenseBase; k < this.offenseBase + 5; k++) {
      const pl = this.players[k];
      if (k === keepActive) {
        pl.ifafFreezeState = 'NONE';
        pl.ifafFreezeTimer = 0;
      } else if (pl.ifafFreezeState !== 'FROZEN' && pl.ifafFreezeState !== 'BRAKING' && pl.ifafFreezeState !== 'YIELDING') {
        pl.ifafFreezeState = 'BRAKING';
        pl.ifafFreezeTimer = RUN_PLAY_CONFIG.ifafBrakeSeconds;
        pl.ifafAnchorX = undefined;
        pl.ifafAnchorZ = undefined;
      }
    }
  }

  /**
   * Zero-GC 6-Zone / 9-Zone Dynamic Free Roaming:
   * Sprints into the assigned zone box, then scans a 3x3 candidate grid inside the box to find
   * the soft void farthest from all 5 defenders with the clearest passing lane from the current passer!
   */
  private driveZoneRoam(i: number, out: PlayerIntent): Vec2 {
    const p = this.players[i];
    const rect = this.customZones.get(i);
    if (!rect) return { x: p.position.x, z: p.position.z };
    const cx = (rect.minX + rect.maxX) * 0.5;
    const cz = (rect.minZ + rect.maxZ) * 0.5;
    const inside =
      p.position.x >= rect.minX - 0.8 &&
      p.position.x <= rect.maxX + 0.8 &&
      p.position.z >= rect.minZ - 0.8 &&
      p.position.z <= rect.maxZ + 0.8;
    const qb = this.players[this.owner ?? this.quarterback];
    p.lookTarget = qb ? { x: qb.position.x, z: qb.position.z } : undefined;
    if (!inside) {
      p.maxSpeed = SPEED.receiver * SPEED.matchScale;
      return { x: cx, z: cz };
    }

    // Evaluate 3x3 candidate grid inside zone box (zero heap allocations!)
    let bestX = cx;
    let bestZ = cz;
    let bestScore = -Infinity;
    const marginX = Math.min(0.75, (rect.maxX - rect.minX) * 0.16);
    const marginZ = Math.min(0.75, (rect.maxZ - rect.minZ) * 0.16);
    const x0 = rect.minX + marginX;
    const x1 = rect.maxX - marginX;
    const z0 = rect.minZ + marginZ;
    const z1 = rect.maxZ - marginZ;
    const qx = qb ? qb.position.x : 0;
    const qz = qb ? qb.position.z : this.los;

    for (let gx = 0; gx < 3; gx++) {
      const tx = gx === 0 ? x0 : gx === 1 ? (x0 + x1) * 0.5 : x1;
      for (let gz = 0; gz < 3; gz++) {
        const tz = gz === 0 ? z0 : gz === 1 ? (z0 + z1) * 0.5 : z1;
        let minDefDist = Infinity;
        let laneBlockedPenalty = 0;
        const ldx = tx - qx;
        const ldz = tz - qz;
        const laneLenSq = ldx * ldx + ldz * ldz;
        for (let dIdx = this.defenseBase; dIdx < this.defenseBase + 5; dIdx++) {
          const def = this.players[dIdx];
          const dd = Math.hypot(def.position.x - tx, def.position.z - tz);
          if (dd < minDefDist) minDefDist = dd;
          if (laneLenSq > 1.0) {
            const proj = clamp(((def.position.x - qx) * ldx + (def.position.z - qz) * ldz) / laneLenSq, 0.12, 0.92);
            const perp = Math.hypot(def.position.x - (qx + ldx * proj), def.position.z - (qz + ldz * proj));
            if (perp < 1.8) laneBlockedPenalty += (1.8 - perp) * 1.1;
          }
        }
        const distFromSelf = Math.hypot(tx - p.position.x, tz - p.position.z);
        // Strong reward for separation from defenders, clear passing window, and smooth hysteresis
        const score = Math.min(minDefDist, 9.0) * 1.65 - laneBlockedPenalty - distFromSelf * 0.18;
        if (score > bestScore) {
          bestScore = score;
          bestX = tx;
          bestZ = tz;
        }
      }
    }

    if (Math.hypot(bestX - p.position.x, bestZ - p.position.z) < 0.75) {
      out.brake = true;
      out.faceTarget = qb ? qb.position : undefined;
      return { x: p.position.x, z: p.position.z };
    }
    p.maxSpeed = SPEED.receiver * 0.94 * SPEED.matchScale;
    return { x: bestX, z: bestZ };
  }

  /**
   * Drives a non-carrier offensive teammate under IFAF_FREEZE_NO_SCREEN:
   * 1. Smoothly brakes over 0.25s to complete standstill (velocity -> 0) — NEVER continues downfield!
   * 2. Stands in clean idle facing the ball carrier as a spectator.
   * 3. Passively yields a tiny half-step perpendicular/backward if a pursuing defender charges within <1.4m.
   */
  private driveIfafNoScreen(i: number, out: PlayerIntent, dt: number): void {
    const p = this.players[i];
    const d = this.direction();
    const carrier = this.owner !== null ? this.players[this.owner] : undefined;
    out.sprint = false;
    out.skill = undefined;
    out.move.x = 0;
    out.move.z = 0;
    if (carrier) {
      out.faceTarget = carrier.position;
      p.lookTarget = carrier.position;
    }

    if (p.ifafFreezeState === 'BRAKING') {
      p.ifafFreezeTimer = Math.max(0, (p.ifafFreezeTimer ?? RUN_PLAY_CONFIG.ifafBrakeSeconds) - dt);
      out.brake = true;
      const damp = Math.exp(-dt * 14);
      p.velocity.x *= damp;
      p.velocity.z *= damp;
      p.speed = Math.hypot(p.velocity.x, p.velocity.z);
      if (p.ifafFreezeTimer <= 0 || p.speed < 0.08) {
        p.velocity.x = p.velocity.z = p.speed = 0;
        p.movementPhase = 'idle';
        p.motion = 'idle';
        p.ifafFreezeState = 'FROZEN';
        p.ifafAnchorX = p.position.x;
        p.ifafAnchorZ = p.position.z;
      }
      return;
    }

    // Frozen spectator: check if any pursuing defender is charging directly into us (< 1.4m) -> passive yield!
    p.ifafAnchorX ??= p.position.x;
    p.ifafAnchorZ ??= p.position.z;
    let yieldX = 0;
    let yieldZ = 0;
    let threatened = false;
    for (let k = this.defenseBase; k < this.defenseBase + 5; k++) {
      const def = this.players[k];
      const defSpd = Math.hypot(def.velocity.x, def.velocity.z);
      if (defSpd < 0.8) continue;
      const toMeX = p.position.x - def.position.x;
      const toMeZ = p.position.z - def.position.z;
      const dist = Math.hypot(toMeX, toMeZ);
      if (dist <= 0.01 || dist >= RUN_PLAY_CONFIG.ifafYieldRadiusMeters) continue;
      const approachDot = (def.velocity.x * toMeX + def.velocity.z * toMeZ) / (defSpd * dist);
      if (approachDot < 0.35) continue;
      // Step strictly perpendicular to defender velocity (choosing side away from defender) + slight backward bias
      const perpAX = -def.velocity.z / defSpd;
      const perpAZ = def.velocity.x / defSpd;
      const sideSign = perpAX * toMeX + perpAZ * toMeZ >= 0 ? 1 : -1;
      yieldX = perpAX * sideSign;
      yieldZ = perpAZ * sideSign;
      // HARD IFAF INVARIANT: NEVER yield forward toward the attacking endzone!
      if (yieldZ * d > 0) yieldZ = -0.25 * d;
      threatened = true;
      break;
    }

    if (threatened) {
      const yLen = Math.hypot(yieldX, yieldZ);
      const offsetFromAnchor = Math.hypot(p.position.x - p.ifafAnchorX, p.position.z - p.ifafAnchorZ);
      if (yLen > 1e-4 && offsetFromAnchor < RUN_PLAY_CONFIG.ifafMaxYieldOffsetMeters) {
        p.ifafFreezeState = 'YIELDING';
        p.maxSpeed = 1.65;
        out.brake = false;
        out.move.x = (yieldX / yLen) * 0.45;
        out.move.z = (yieldZ / yLen) * 0.45;
        return;
      }
    }

    p.ifafFreezeState = 'FROZEN';
    out.brake = true;
    p.velocity.x = p.velocity.z = p.speed = 0;
    p.movementPhase = 'idle';
    p.motion = 'idle';
  }

  /**
   * Unified Zero-GC Open-Space Carrier AI (serves BOTH Run-Play RB & Post-Catch YAC receivers!):
   * Uses OpenSpaceCarrierSteering 11/13-sector potential field + dynamic first-defender Burst Cut / Juke.
   */
  private driveOpenSpaceCarrier(i: number, out: PlayerIntent, dt: number): void {
    const runner = this.players[i];
    const d = this.direction(runner.team) as 1 | -1;
    const isOffenseCarrier = runner.team === this.possession;
    const defBase = isOffenseCarrier ? this.defenseBase : this.offenseBase;

    this.steeringCarrierSample.x = runner.position.x;
    this.steeringCarrierSample.z = runner.position.z;
    this.steeringCarrierSample.vx = runner.velocity.x;
    this.steeringCarrierSample.vz = runner.velocity.z;
    for (let k = 0; k < 5; k++) {
      const def = this.players[defBase + k];
      const dst = this.steeringDefSamples[k];
      dst.x = def.position.x;
      dst.z = def.position.z;
      dst.vx = def.velocity.x;
      dst.vz = def.velocity.z;
    }

    // On Outside Jet Sweep initial launch (first 0.55s after handoff), bias gently toward wide-open strong edge
    let sideBias = 0;
    if (
      i === this.rbIndex &&
      this.activeOffensePlay.runStyle === 'outside_sweep' &&
      this.rbHandoffTime >= 0 &&
      this.totalTime - this.rbHandoffTime < 0.55
    ) {
      sideBias = d < 0 ? 0.8 : -0.8;
    }

    const steer = this.carrierSteering.steer(
      {
        carrier: this.steeringCarrierSample,
        defenders: this.steeringDefSamples,
        attackDirection: d,
        halfWidth: FIELD.halfWidth,
        dt,
        preferredSideBias: sideBias,
      },
      this.steeringOut,
    );

    const burstMul = this.carrierBurstMultiplier(i);
    runner.maxSpeed = SPEED.carrier * burstMul * SPEED.matchScale;
    out.move.x = steer.dirX;
    out.move.z = steer.dirZ;
    out.sprint = true;
    this.rbLane.x = steer.dirX;
    this.rbLane.z = steer.dirZ;

    // First-defender Burst Cut during first 1.2s after RB handoff (shakes first defender WITHOUT losing forward stride!)
    const inFirstDefenderBurst =
      i === this.rbIndex &&
      !this.rbFirstCutUsed &&
      this.rbHandoffTime >= 0 &&
      this.totalTime - this.rbHandoffTime <= RUN_PLAY_CONFIG.firstDefenderBurstSeconds;
    if (
      inFirstDefenderBurst &&
      steer.nearestThreatDist < RUN_PLAY_CONFIG.firstDefenderTriggerMeters &&
      !runner.action &&
      runner.recovery <= 0
    ) {
      this.rbFirstCutUsed = true;
      // Athletic stride-preserving burst cut toward the open corridor (zero backward root-motion stall!)
      const cutDirX = Math.abs(steer.dirX) > 0.2 ? Math.sign(steer.dirX) : (runner.position.x >= 0 ? -1 : 1);
      runner.velocity.x = cutDirX * SPEED.carrier * 0.72;
      runner.velocity.z = d * SPEED.carrier * 1.12;
      runner.speed = Math.hypot(runner.velocity.x, runner.velocity.z);
      runner.evadeUntil = this.totalTime + 0.78;
      this.rbBurstUntil = Math.max(this.rbBurstUntil, this.totalTime + 0.45);
      this.rbFeintWait = this.totalTime + 0.95;
      this.onTurfDust?.(runner.position.x, runner.position.z, 0.72);
      return;
    }

    // Dynamic star-runner juke / duck ONLY when a defender is genuinely right on top (< 1.95m)
    if (
      this.totalTime < this.rbFeintWait ||
      runner.action ||
      runner.duck ||
      runner.cooldown > 0 ||
      runner.skillLockUntil > this.totalTime ||
      steer.inOpenField
    ) {
      return;
    }
    if (steer.nearestThreatDist >= 1.95) return;
    const tier = STARS[runner.stars - 1];
    if (steer.nearestThreatDist < 1.55 && runner.stars >= 3 && !runner.duck && !runner.duckWalkUsedThisDown && runner.duckWalkCooldownRemaining <= 0 && this.totalTime >= runner.duckCooldownUntil && this.random() < 0.25) {
      runner.duck = true;
      runner.duckWalkUsedThisDown = true;
      runner.duckClock = 0;
      runner.duckDuration = this.specs.get('duck')?.length ?? 2.0667;
      runner.duckVulnerableUntil = this.totalTime + runner.duckDuration + EVASION_CONFIG.duckPostRecoverySeconds;
      runner.cooldown = tier.cooldown;
      this.visual(runner, 'duck');
      if (runner.visual) runner.visual.rate = 1;
      this.rbFeintWait = this.totalTime + 1.0;
    } else if (steer.shouldHardCut && steer.nearestThreatDist < 1.85) {
      const kind: MotionKind = steer.dirX < 0 ? 'juke' : 'hop_right';
      runner.action = {
        kind,
        elapsed: 0,
        startYaw: runner.yaw,
        origin: { ...runner.position },
        serial: ++runner.actionSerial,
      };
      runner.cooldown = tier.cooldown;
      runner.skillLockUntil = this.totalTime + tier.cooldown;
      runner.evadeUntil = this.totalTime + 0.68;
      this.rbFeintWait = this.totalTime + 1.0;
      this.onTurfDust?.(runner.position.x, runner.position.z, 0.55);
    }
  }

  private flipDefender(defender: MatchPlayer, markedId: string | undefined): void {
    if (defender.role === 'rusher') return;
    const direction = this.direction();
    const speed = Math.hypot(defender.velocity.x, defender.velocity.z);
    const movingDownfield = speed > effectiveMaxSpeed(defender) * MOVE.backpedalSpeedRatio
      && defender.velocity.z * direction / speed > 0.25;
    let gap = Infinity;
    for (let k = this.offenseBase + 1; k < this.offenseBase + 5; k++) {
      const rec = this.players[k];
      if (rec.id !== markedId && Math.abs(rec.position.x - defender.position.x) >= 4.5) continue;
      gap = Math.min(gap, (defender.position.z - rec.position.z) * direction);
    }
    const ballAdvanced = this.phase === 'flight' || this.passed || this.handoffDone
      || (this.owner !== null && this.owner !== this.quarterback);
    if (gap < COVERAGE_CUSHION_YARDS * FIELD.yard || movingDownfield || ballAdvanced) {
      defender.recoveryChaseUntil = this.totalTime + COVERAGE_TURN_HOLD;
    }
    defender.recoveryChase = this.totalTime < defender.recoveryChaseUntil;
    if (defender.recoveryChase) {
      defender.defenseBackpedal = false;
      if (defender.visual?.kind === 'back_turn' || defender.visual?.kind === 'godot_FB_30dd9eb407') defender.visual = undefined;
    }
  }

  private ai(i: number, out: PlayerIntent, dt: number, movementOnly = false): void {
    const p = this.players[i],
      d = this.direction(),
      attack = p.team === this.possession;
    out.move.x = out.move.z = 0;
    out.faceTarget = undefined;
    out.skill = undefined;
    out.brake = false;
    out.sprint = true;
    p.defenseBackpedal = false;
    p.recoveryChase = false;
    p.lookTarget = undefined;

    let target: Vec2 | undefined;
    let coverageMark: string | undefined;

    if (attack) {
      // IFAF Illegal-Screening prevention: once triggered (on forward pass release OR run crossing LOS),
      // ALL 4 non-target/non-carrier offensive teammates immediately brake & freeze!
      const activeOffenseRunner =
        this.owner !== null
          ? this.owner
          : this.flight && !this.flight.throwAway
            ? this.flight.target
            : null;
      // Christmas Stadium approaching-TD trail run: 2 closest teammates sprint excitedly BEHIND the carrier toward the foam pit (zero teleporting!)
      if (this.venueHasFoamPit && this.owner !== null && i !== this.owner && this.tdTrailTeammates.includes(i)) {
        const carrier = this.players[this.owner];
        const rank = this.tdTrailTeammates.indexOf(i);
        const sideSign = rank === 0 ? -1 : 1;
        const trailX = clamp(carrier.position.x + sideSign * 1.75, -FIELD.halfWidth + 1.2, FIELD.halfWidth - 1.2);
        const trailZ = clamp(carrier.position.z - d * 1.85, -FIELD.halfLength + 0.8, FIELD.halfLength - 0.8);
        const tdx = trailX - p.position.x;
        const tdz = trailZ - p.position.z;
        const tdist = Math.hypot(tdx, tdz);
        p.maxSpeed = SPEED.receiver * 1.12 * SPEED.matchScale;
        p.lookTarget = carrier.position;
        out.sprint = true;
        if (tdist > 0.35) {
          out.move.x = tdx / tdist;
          out.move.z = tdz / tdist;
        } else {
          out.move.x = 0;
          out.move.z = d;
        }
        return;
      }
      if (this.ifafFreezeTriggered && activeOffenseRunner !== null && i !== activeOffenseRunner) {
        this.driveIfafNoScreen(i, out, dt);
        return;
      }
      if(this.owner===i&&this.handoffDone&&this.activeOffensePlay.option==='double'&&!this.coachContext().noRun&&Math.max(...this.players.slice(this.offenseBase,this.offenseBase+5).map((_,slot)=>this.receiverOpenness(this.offenseBase+slot)))<.55){this.driveOpenSpaceCarrier(i,out,dt);return;}
      if (this.owner === i) {
        if (i === this.quarterback && !this.passed) {
          // Run-play QB handoff mesh: hold crisp position facing incoming RB so the handoff connects at full stride!
          if (this.rbTask === 'approach' && this.activeOffensePlay.kind === 'run' && this.rbIndex >= 0) {
            out.brake = true;
            out.faceTarget = this.players[this.rbIndex].position;
            return;
          }
          // AI QB: pocket evasion away from incoming rusher + fast openness/pressure pass read + safe out-of-endzone clamp
          let nearestDef: MatchPlayer | undefined;
          let nearestDist = Infinity;
          for (let k = this.defenseBase; k < this.defenseBase + 5; k++) {
            const def = this.players[k];
            const dist = Math.hypot(def.position.x - p.position.x, def.position.z - p.position.z);
            if (dist < nearestDist) {
              nearestDist = dist;
              nearestDef = def;
            }
          }
          const safePocketZ = clamp(this.los - d * 2.2, -FIELD.goal + 1.35, FIELD.goal - 1.35);
          if (nearestDef && nearestDist < 5.4) {
            // Evade laterally away from rusher while staying behind LOS and well outside own end zone!
            const awayX = p.position.x >= nearestDef.position.x ? 1 : -1;
            const evadeX = clamp(p.position.x + awayX * 3.4, -FIELD.halfWidth + 1.4, FIELD.halfWidth - 1.4);
            const stepUpZ = clamp(this.los - d * 1.35, -FIELD.goal + 1.5, FIELD.goal - 1.5);
            target = { x: evadeX, z: stepUpZ };
            // Auto-dodge flag pull if rusher closes inside 2.65m (respects strict skill cooldown)
            if (!movementOnly && p.recovery <= 0 && nearestDist < 2.65 && p.cooldown <= 0 && p.skillLockUntil <= this.totalTime && !p.action && !this.pendingPass) {
              const kind: MotionKind = awayX < 0 ? 'juke' : 'hop_right';
              p.action = { kind, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
              p.cooldown = STARS[p.stars - 1].cooldown;
              p.skillLockUntil = this.totalTime + STARS[p.stars - 1].cooldown;
              p.evadeUntil = this.totalTime + 0.7;
            }
          } else {
            target = { x: Math.sin(this.playClock * 1.4) * 1.2, z: safePocketZ };
          }
          if (this.rbTask === 'approach') {
            // Wait up to 1.4s for RB handoff before passing
            if (this.playClock > 3 && !this.pendingPass) this.rbTask = 'cancelled';
          } else if (
            p.recovery <= 0 &&
            !movementOnly && this.returnExchangeAt<0 && !this.pendingPass &&
            this.snapElapsed >= this.snapReceiveSeconds + 0.18 &&
            (this.playClock > this.aiPassAt || nearestDist < 3.9)
          ) {
            let best = this.offenseBase + 2,
              bestScore = -Infinity;
            for (let j = this.offenseBase; j < this.offenseBase + 5; j++) {
              if(j===this.quarterback)continue;
              const readIndex=this.activeOffensePlay.readOrder?.indexOf(OFFENSE_SLOTS[this.players[j].slot])??-1;
              const advance=(this.players[j].position.z-this.los)*d/FIELD.yard;
              const score = this.receiverOpenness(j)+Math.min(advance,25)*.006+(advance>=this.distanceYards?.12:0)+(readIndex>=0?(4-readIndex)*.025:0);
              if (score > bestScore) {
                bestScore = score;
                best = j;
              }
            }
            const dist = Math.hypot(this.players[best].position.x - p.position.x, this.players[best].position.z - p.position.z);
            const aiCharge = dist > 16 ? 0.15 : 0.78; // Lob deep, crisp bullet short!
            if(p.team!=='home'||!this.guidePass?.(best,aiCharge))this.requestPass(best, true, aiCharge);
          }
        } else if (i === this.rbIndex && this.rbTask === 'carrying') {
          this.driveOpenSpaceCarrier(i, out, dt);
          return;
        } else {
          // Unified Open-Space Steering for ALL post-catch YAC receivers & non-QB carriers!
          this.driveOpenSpaceCarrier(i, out, dt);
          return;
        }
      } else if (i === this.rbIndex && this.rbTask === 'approach') {
        const holder = this.owner !== null ? this.players[this.owner] : this.players[this.quarterback];
        if (this.activeOffensePlay.runStyle === 'inside_draw' && this.playClock < RUN_PLAY_CONFIG.insideDrawHesitateSeconds) {
          // Inside Zone / Draw: brief 0.22s play-action hesitate beat to sell pass before bursting into handoff!
          out.brake = true;
          out.faceTarget = holder.position;
          return;
        }
        if (this.activeOffensePlay.runStyle === 'outside_sweep') {
          // Outside Jet Sweep: sprint full-stride straight across QB's handoff mesh toward the open strong edge!
          const strongSign = (d < 0 ? 1 : -1) * (this.activeOffensePlay.mirrored ? -1 : 1);
          const distToQb = Math.hypot(holder.position.x - p.position.x, holder.position.z - p.position.z);
          target =
            distToQb > 0.9
              ? { x: holder.position.x, z: holder.position.z }
              : { x: holder.position.x + strongSign * 1.4, z: holder.position.z + d * 0.25 };
          p.maxSpeed = SPEED.carrier * 1.12 * SPEED.matchScale;
        } else {
          // Inside Draw approach cleanly into QB's mesh point
          target = { x: holder.position.x, z: holder.position.z };
        }
      } else if (i === this.rbIndex && this.rbTask === 'cancelled') {
        // FF RB rule: cancelled handoff stops cleanly, does not steal pass
        out.brake = true;
        return;
      } else if (i !== this.quarterback || this.customRoles.has(i)) {
        if (this.flight?.target === i) {
          // Track airborne ball & look at ball (44047200 LookAt IK); short/open passes get snappy final homing speed
          p.lookTarget = { x: this.ball.x, z: this.ball.z };
          target = { x: this.flight.to.x, z: this.flight.to.z };
          const rem = Math.max(0, this.flight.duration - this.flight.elapsed);
          const fDistYds = Math.hypot(this.flight.to.x - this.flight.from.x, this.flight.to.z - this.flight.from.z) / FIELD.yard;
          if (rem <= CATCH_PROBABILITY_CONFIG.homingFinalWindowSeconds || fDistYds <= CATCH_PROBABILITY_CONFIG.shortPassMaxYards) {
            p.maxSpeed = SPEED.receiver * 1.16 * SPEED.matchScale;
          }
        } else if (this.customRoles.get(i) === 'ZONE_ROAM' && this.customZones.has(i)) {
          // 6-Zone / 9-Zone Dynamic Free Roaming inside assigned grid cell!
          target = this.driveZoneRoam(i, out);
          if (out.brake) return;
        } else if (this.customRoles.get(i) === 'STAY_BEHIND_LOS') {
          // STAY_BEHIND_LOS: follow any drawn behind-LOS path or hold a clean lateral/pitch pocket behind LOS
          const rt = this.routes.get(i);
          const qbPos = this.players[this.owner ?? this.quarterback]?.position;
          p.lookTarget = qbPos ? { x: qbPos.x, z: qbPos.z } : undefined;
          if (rt && rt.index < rt.points.length) {
            while (rt.index < rt.points.length) {
              const wp = rt.points[rt.index];
              if (Math.hypot(wp.x - p.position.x, wp.z - p.position.z) < 0.75) rt.index++;
              else break;
            }
            if (rt.index < rt.points.length) {
              target = {
                x: rt.points[rt.index].x,
                z: d < 0 ? Math.max(this.los + 0.55, rt.points[rt.index].z) : Math.min(this.los - 0.55, rt.points[rt.index].z),
              };
            } else {
              out.brake = true;
              out.faceTarget = qbPos;
              return;
            }
          } else {
            out.brake = true;
            out.faceTarget = qbPos;
            return;
          }
        } else {
          const rt = this.routes.get(i);
          if (rt) {
            while (rt.index < rt.points.length) {
              const wp = rt.points[rt.index];
              if (Math.hypot(wp.x - p.position.x, wp.z - p.position.z) < 0.95) rt.index++;
              else break;
            }
            // FF 0.3.5 RouteCutDetector: trigger single plant + 0.40s burst + 1.0s lookback on sharp >=30° cuts
            if (rt.nextCut < rt.cuts.length) {
              const cut = rt.cuts[rt.nextCut];
              if (Math.hypot(cut.position.x - p.position.x, cut.position.z - p.position.z) < 0.95) {
                rt.nextCut++;
                p.routeBurstUntil = this.totalTime + 0.4;
                p.lookbackUntil = this.totalTime + 1.0;
                p.plantRemaining = 0.09;
                p.plantSpeed = Math.max(1.8, p.speed * 0.52);
              }
            }
            if (rt.index < rt.points.length) {
              target = rt.points[rt.index];
            } else if (rt.customRole === 'STRICT_ROUTE') {
              // Custom STRICT_ROUTE reached endpoint: stay near endpoint facing passer with subtle separation
              p.lookTarget = { ...this.players[this.quarterback].position };
              const endPt = rt.points[rt.points.length - 1] ?? p.position;
              const swayX = Math.sin(this.playClock * 2.2 + i) * 0.85;
              const anchor = {
                x: clamp(endPt.x + swayX, -FIELD.halfWidth + 1.0, FIELD.halfWidth - 1.0),
                z: endPt.z,
              };
              if (Math.hypot(anchor.x - p.position.x, anchor.z - p.position.z) < 0.55) {
                out.brake = true;
                out.faceTarget = this.players[this.quarterback].position;
                return;
              }
              target = anchor;
            } else if (rt.endPause < 0.5) {
              // FF 0.3.3/0.3.5: 0.5s pause at route end looking back at QB, then extend!
              rt.endPause += dt;
              p.lookTarget = { ...this.players[this.quarterback].position };
              out.brake = true;
              return;
            } else {
              // Extend along exit direction into open field
              p.lookTarget = { ...this.players[this.quarterback].position };
              target = {
                x: clamp(p.position.x + rt.exitDir.x * 4.5, -FIELD.halfWidth + 1.1, FIELD.halfWidth - 1.1),
                z: clamp(p.position.z + (Math.abs(rt.exitDir.z) > 0.2 ? rt.exitDir.z : d) * 4.5, -FIELD.halfLength + 1.0, FIELD.halfLength - 1.0),
              };
            }
            if (this.totalTime < p.lookbackUntil) p.lookTarget = { ...this.players[this.quarterback].position };
            p.maxSpeed = (this.totalTime < p.routeBurstUntil ? SPEED.receiver * 1.1 : SPEED.receiver) * SPEED.matchScale;
          }
        }
      }
    } else {
      if(this.aiV2){
        const decision=this.defensiveCoordinator.decisions.get(p.id);
        p.maxSpeed=SPEED.defender*SPEED.matchScale;
        if(decision){target=decision.target;p.role=decision.state==='RUSH_QB'?'rusher':'runner';
          coverageMark = decision.primary;
          if(!this.passed && this.activeDefensePlan.custom?.defenders.some(d=>d.slot===decision.role && d.role==='ROBBER_SPY')){
            p.lookTarget=this.players[this.quarterback].position;
          }
          p.defenseBackpedal=(decision.state==='ZONE_DROP'||decision.state==='DEEP_PROTECTION')&&(target.z-p.position.z)*d>.15;
          p.defenseFacing=d>0?Math.PI:0;
          if(p.role==='rusher' && !this.activeDefensePlan.custom && !this.activeDefensePlan.isRedZonePlay) {
            const qb = this.players[this.quarterback];
            out.faceTarget = qb.position;
            // Re-sample the pocket every tick. Coverage assignments retain their normal decision interval.
            target = { x: qb.position.x + qb.velocity.x * 0.18, z: qb.position.z + qb.velocity.z * 0.18 };
          }
          if (this.interceptionOpportunity?.defender === i) target = this.interceptionOpportunity.point;
        }
      } else {
      // === FF 0.3.4 / 0.3.5 DEFENSE AI ===
      const defSlot = DEF_SLOT_BY_INDEX[p.slot];
      const assignment = this.activeDefensePlan.assignments[defSlot];
      const holder = this.owner === null ? undefined : this.players[this.owner];
      // If user controls LB and stays in coverage instead of rushing, let an uncontrolled underneath teammate auto-blitz!
      const lbIdx = this.defenseBase;
      const lbNotRushing =
        !this.autoPlay &&
        this.possession === 'away' &&
        this.controlled === lbIdx &&
        this.playClock > 1.15 &&
        holder !== undefined &&
        Math.hypot(this.players[lbIdx].position.x - holder.position.x, this.players[lbIdx].position.z - holder.position.z) > 4.2;
      const fallbackBlitzer = lbNotRushing && p.slot === 1 && !assignment?.deep;
      const isBlitzer = this.activeDefensePlan.blitzers.includes(defSlot) || (p.slot === 0 && !assignment?.deep) || fallbackBlitzer;
      p.maxSpeed = SPEED.defender * SPEED.matchScale;

      if (this.phase === 'flight' && this.flight) {
        p.role = 'runner';
        p.lookTarget = { x: this.ball.x, z: this.ball.z };
        target = this.flightGoals.get(i) ?? { x: this.flight.to.x, z: this.flight.to.z };
      } else if (holder && (this.passed || (this.handoffDone && this.totalTime >= this.runRecognitionAt) || holder.slot !== 0 && !this.handoffDone)) {
        // Ball carrier after catch/handoff -> high-speed closing pursuit + aggressive accurate flag pull!
        p.role = 'runner';
        p.maxSpeed = SPEED.defender * 1.18 * SPEED.matchScale;
        target = { x: holder.position.x + holder.velocity.x * 0.22, z: holder.position.z + holder.velocity.z * 0.22 };
      } else if (isBlitzer && holder && this.defensiveCoordinator.rules.legalRush(p.id, this.passed, this.handoffDone)) {
        // Blitz / Pass Rush (opponent AI rusher is slower & less oppressive on human QB)
        p.role = 'rusher';
        out.faceTarget = holder.position;
        const dist = Math.hypot(holder.position.x - p.position.x, holder.position.z - p.position.z);
        p.maxSpeed =
          p.team === 'away'
            ? SPEED.defender * (0.48 + 0.24 * clamp((dist - 1) / 5.0, 0, 1)) * SPEED.matchScale
            : SPEED.defender * (0.64 + 0.34 * clamp((dist - 1) / 4.5, 0, 1)) * SPEED.matchScale;
        target = holder.position;
      } else {
        // Coverage: Deep Safety / Zone / Man + 5-yard Close Press
        p.role = 'runner';
        let markIdx = this.offenseBase + OFFENSE_SLOTS.indexOf(assignment?.target ?? 'X');
        if (assignment?.mode === 'zone' && assignment.zone) {
          const zone = assignment.zone;
          if (assignment.deep) {
            // FF 0.3.4 Deep Safety: predict threats in zone 0.65s ahead, keep +2.5m deep buffer
            const minX = Math.min(zone.a[0], zone.b[0]),
              maxX = Math.max(zone.a[0], zone.b[0]);
            let deepest = Math.min(zone.a[1], zone.b[1]) * FIELD.yard;
            let threatX = ((minX + maxX) * 0.5) * d;
            for (let k = this.offenseBase + 1; k < this.offenseBase + 5; k++) {
              if (k === this.owner) continue;
              const rec = this.players[k];
              const px = rec.position.x + rec.velocity.x * 0.65;
              const pz = rec.position.z + rec.velocity.z * 0.65;
              const lat = px * d;
              if (lat < minX - 1.5 || lat > maxX + 1.5) continue;
              const recDepth = (pz - this.los) * d + 2.5;
              if (recDepth > deepest) {
                deepest = recDepth;
                threatX = px;
              }
            }
            target = clampToZone({ x: threatX, z: this.los + deepest * d }, zone, this.los, d);
          } else {
            // Underneath zone: track nearest threat inside/near zone
            let bestDist = Infinity;
            let bestPt: Vec2 = clampToZone({ x: p.position.x, z: p.position.z }, zone, this.los, d);
            for (let k = this.offenseBase + 1; k < this.offenseBase + 5; k++) {
              if (k === this.owner) continue;
              const rec = this.players[k];
              const pred = { x: rec.position.x + rec.velocity.x * 0.25, z: rec.position.z + rec.velocity.z * 0.25 };
              const clamped = clampToZone(pred, zone, this.los, d);
              const score = Math.hypot(pred.x - clamped.x, pred.z - clamped.z) * 3.0 + Math.hypot(p.position.x - pred.x, p.position.z - pred.z) * 0.3;
              if (score < bestDist) {
                bestDist = score;
                bestPt = { x: clamped.x, z: clamped.z + d * 1.1 };
                markIdx = k;
              }
            }
            target = clampToZone(bestPt, zone, this.los, d);
          }
        } else {
          const rec = this.players[markIdx];
          target = { x: rec.position.x, z: rec.position.z + d * 1.5 };
        }

        // FF 0.3.5 Close Press within -1..5 yards of LOS & <= 5 yards separation (non-deep only!)
        if (this.closePressDefense && !assignment?.deep && markIdx >= this.offenseBase + 1 && markIdx < this.offenseBase + 5) {
          const rec = this.players[markIdx];
          const recDepthYards = ((rec.position.z - this.los) * d) / FIELD.yard;
          const gap = Math.hypot(rec.position.x - p.position.x, rec.position.z - p.position.z);
          const inZone = !assignment?.zone || zoneContainsPoint(rec.position, assignment.zone, this.los, d, 0.5);
          if (inZone && recDepthYards >= -1.0 && recDepthYards <= 5.0 && gap <= 5.0 * FIELD.yard) {
            const cushion = assignment?.press ? 0.34 : 0.44;
            target = {
              x: rec.position.x + rec.velocity.x * 0.12,
              z: rec.position.z + rec.velocity.z * 0.12 + d * cushion,
            };
            if (assignment?.zone) target = clampToZone(target, assignment.zone, this.los, d);
          }
        }

        // Keep non-rush defenders on defense side of LOS before pass/handoff
        if (!this.handoffDone && !this.passed && target) {
          target.z = d > 0 ? Math.max(target.z, this.los + 0.55) : Math.min(target.z, this.los - 0.55);
        }

        coverageMark = this.players[markIdx]?.id;
        if (target) {
          const moveZ = target.z - p.position.z;
          const movingAwayFromOffense = moveZ * d > 0.15;
          p.defenseFacing = d > 0 ? Math.PI : 0;
          p.defenseBackpedal = movingAwayFromOffense;
        }
      }
    }

    }
    if (!attack) this.flipDefender(p, coverageMark);
    if(this.returnExchangeAt>=0&&i===this.owner)target=this.players[this.offenseBase].position;
    if(target&&attack&&i!==this.owner&&this.activeOffensePlay.rushLaneAvoidance)target=this.rushLanes.target(p.position,p.velocity,target,this.players.slice(this.defenseBase,this.defenseBase+5),this.passed||this.handoffDone);
    if (target) {
      const dx = target.x - p.position.x,
        dz = target.z - p.position.z,
        length = Math.hypot(dx, dz);
      if (length > 0.15) {
        // Rushers charge straight through LOS with zero Arrive deceleration
        const scale = p.role === 'rusher' ? 1 / length : Math.min(1, length / 1.3) / length;
        out.move.x = dx * scale;
        out.move.z = dz * scale;
      }
    }
  }

  step(dt: number, human: PlayerIntent): void {
    if (this.phase === 'over') return;
    this.totalTime += dt;
    this.phaseClock += dt;
    if (this.phase === 'dead') {
      if (this.deadBallRelease && !this.deadBallRelease.released && this.phaseClock >= this.deadBallRelease.releaseDelay) {
        this.triggerDeadBallRelease(this.deadBallRelease);
      }
      if (this.looseBall?.decorative) {
        this.advanceLooseBall(dt);
      }
      const released = !this.deadBallRelease || this.deadBallRelease.released;
      const celebrationLength = TD_CELEBRATION_DURATION_SECONDS;
      const activeTdMovers = new Set<number>();
      if (this.tdCelebrationActive && this.tdFoamDivers && this.tdFoamDivers.length > 0) {
        // Christmas Stadium: 3 offensive players sprint to foam pit edge and leap in with foam_pit_dive_1..3!
        let allDone = true;
        for (const diver of this.tdFoamDivers) {
          const dp = this.players[diver.actorIndex];
          if (!dp) continue;
          activeTdMovers.add(diver.actorIndex);
          if (diver.state === 'run') {
            allDone = false;
            const dx = diver.targetX - dp.position.x;
            const dz = diver.targetZ - dp.position.z;
            const dist = Math.hypot(dx, dz);
            if (dist <= 0.45) {
              if (released) {
                diver.state = 'stagger';
                diver.waitClock = 0;
              }
              dp.velocity.x = dp.velocity.z = dp.speed = 0;
              dp.yaw = diver.endSign > 0 ? 0 : Math.PI;
              dp.movementPhase = 'idle';
              dp.motion = 'idle';
            } else if (this.phaseClock >= 3.2) {
              if (dist <= 1.25) {
                diver.state = 'stagger';
                diver.waitClock = diver.stagger;
                dp.velocity.x = dp.velocity.z = dp.speed = 0;
                dp.yaw = diver.endSign > 0 ? 0 : Math.PI;
              } else {
                // Far teammate never teleports: stops cleanly outside pit instead of flashing!
                diver.state = 'skipped';
                dp.velocity.x = dp.velocity.z = dp.speed = 0;
                dp.movementPhase = 'idle';
                dp.motion = 'idle';
              }
            } else {
              const spd = 6.4;
              dp.velocity.x = (dx / dist) * spd;
              dp.velocity.z = (dz / dist) * spd;
              dp.position.x += dp.velocity.x * dt;
              dp.position.z += dp.velocity.z * dt;
              dp.speed = spd;
              dp.yaw = Math.atan2(dx, dz);
              dp.movementPhase = 'cruising';
              dp.motion = 'run';
            }
          } else if (diver.state === 'stagger') {
            allDone = false;
            diver.waitClock += dt;
            dp.yaw = diver.endSign > 0 ? 0 : Math.PI;
            if (diver.waitClock >= diver.stagger) {
              diver.state = 'dive';
              diver.diveElapsed = 0;
              if (this.specs.has(diver.clip)) {
                this.visual(dp, diver.clip);
                if (dp.visual) dp.visual.rate = 1.0;
              }
            }
          } else if (diver.state === 'dive') {
            diver.diveElapsed += dt;
            const clipLen = this.specs.get(diver.clip)?.length ?? 1.6;
            const timing = isFoamPitMotion(diver.clip) ? FOAM_PIT_TIMING[diver.clip as FoamPitMotion] : { takeoff: 0.25, apex: 0.65, landing: 1.05 };
            const flightStart = Math.max(0, timing.takeoff * 0.65);
            const flightEnd = Math.max(flightStart + 0.42, timing.landing);
            const u = clamp((diver.diveElapsed - flightStart) / (flightEnd - flightStart), 0, 1);
            // Smooth horizontal leap across front cushion wall into pit center
            dp.position.x = diver.targetX;
            dp.position.z = diver.targetZ + (diver.pitLandingZ - diver.targetZ) * u;
            // High parabolic wall-clearing arc: peak clears wallTopY (0.67m) + 0.90m (~1.57m) before settling into foamSurfaceY!
            const peakBonus = (TD_CELEBRATION_CONFIG.wallTopY + TD_CELEBRATION_CONFIG.vaultApexClearance) - 0.14;
            let vaultY: number;
            if (u < 1) {
              const sinPeak = Math.sin(Math.PI * Math.pow(u, 0.88));
              vaultY = u * TD_CELEBRATION_CONFIG.pitSettleY + peakBonus * sinPeak;
            } else {
              const sinkT = clamp((diver.diveElapsed - flightEnd) / 0.35, 0, 1);
              vaultY = TD_CELEBRATION_CONFIG.pitSettleY - sinkT * 0.06;
              diver.landed = true;
            }
            dp.foamVaultY = vaultY;
            if (vaultY > diver.peakVaultY) diver.peakVaultY = vaultY;
            dp.yaw = diver.endSign > 0 ? 0 : Math.PI;
            dp.velocity.x = dp.velocity.z = dp.speed = 0;
            if (diver.diveElapsed >= clipLen) {
              diver.state = 'done';
              diver.landed = true;
              dp.foamClamped = true;
              dp.foamVaultY = TD_CELEBRATION_CONFIG.pitSettleY - 0.06;
              if (dp.visual) {
                dp.visual.elapsed = clipLen;
                dp.visual.rate = 0;
              }
            } else {
              allDone = false;
            }
          } else if (diver.state === 'done') {
            // Permanently clamp diver on the final in-pit resting frame until play resets (NEVER stand back up in pit!)
            dp.foamClamped = true;
            dp.foamVaultY = TD_CELEBRATION_CONFIG.pitSettleY - 0.06;
            dp.velocity.x = dp.velocity.z = dp.speed = 0;
            dp.yaw = diver.endSign > 0 ? 0 : Math.PI;
          }
        }
        if (allDone || this.phaseClock >= 5.8) {
          this.tdCelebrationElapsed += dt;
          this.tdCelebrationCompleted = true;
        }
      } else if (this.tdCelebrationActive && this.tdRunIn && !this.tdRunIn.arrived) {
        // Standard stadium: sprint deep into the endzone (2.5..7.0 yds past goal line) before stopping to celebrate!
        const run = this.tdRunIn;
        const sp = this.players[run.actorIndex];
        if (sp) {
          activeTdMovers.add(run.actorIndex);
          run.elapsed += dt;
          const dx = run.targetX - sp.position.x;
          const dz = run.targetZ - sp.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist <= 0.45 || run.elapsed >= run.maxRunTime) {
            run.arrived = true;
            sp.velocity.x = sp.velocity.z = sp.speed = 0;
            sp.movementPhase = 'idle';
            sp.motion = 'idle';
            const celeb = this.deadBallRelease?.pendingCelebration;
            if (released && celeb && !isFoamPitMotion(celeb) && this.specs.has(celeb)) {
              this.visual(sp, celeb);
            }
          } else {
            const spd = 4.6;
            sp.velocity.x = (dx / dist) * spd;
            sp.velocity.z = (dz / dist) * spd;
            sp.position.x = clamp(sp.position.x + sp.velocity.x * dt, -FIELD.halfWidth + 1.0, FIELD.halfWidth - 1.0);
            sp.position.z = clamp(sp.position.z + sp.velocity.z * dt, -FIELD.halfLength + 1.0, FIELD.halfLength - 1.0);
            sp.speed = spd;
            sp.yaw = Math.atan2(dx, dz);
            sp.movementPhase = 'cruising';
            sp.motion = 'run';
          }
        } else {
          run.arrived = true;
        }
      } else if (this.tdCelebrationActive && released) {
        if (this.tdCelebrationElapsed === 0) {
          const sp = this.players[this.tdCelebrationActor];
          const celeb = this.deadBallRelease?.pendingCelebration;
          if (sp && celeb && !sp.visual && !isFoamPitMotion(celeb) && this.specs.has(celeb)) {
            this.visual(sp, celeb);
          }
        }
        this.tdCelebrationElapsed += dt;
        if (this.tdCelebrationElapsed >= celebrationLength) {
          this.tdCelebrationCompleted = true;
        }
      }
      for (let pi = 0; pi < this.players.length; pi++) {
        const p = this.players[pi];
        if (p.action) {
          const diving = p.action.kind === 'dive';
          stepPlayer(p, { move: { x: 0, z: 0 }, sprint: false }, dt, this.specs);
          if (!p.action) {
            p.velocity.x = p.velocity.z = p.speed = 0;
            p.movementPhase = 'idle';
            p.motion = 'idle';
            if (diving) {
              this.visual(p, 'recover');
              p.recovery = this.specs.get('recover')?.length ?? 2;
              p.attempt = undefined;
            }
          }
        } else if (p.recovery > 0) {
          p.recovery = Math.max(0, p.recovery - dt);
          p.velocity.x = p.velocity.z = p.speed = 0;
          p.movementPhase = 'idle';
          p.motion = 'idle';
        } else if (!activeTdMovers.has(pi)) {
          // Dead-ball rule: all non-diving/non-recovering/non-TD-sprint players stand cleanly still!
          p.velocity.x = p.velocity.z = p.speed = 0;
          p.yawRate = p.longitudinalAccel = 0;
          p.defenseBackpedal = false;
          p.recoveryChase = false;
          p.duck = false;
          p.movementPhase = 'idle';
          p.motion = 'idle';
        }
        if (p.visual) {
          const isTdScorer = this.tdCelebrationActive && pi === this.tdCelebrationActor;
          const rate = p.visual.kind === 'recover' ? 1.0 : isTdScorer ? 1.0 : 1.15;
          p.visual.elapsed += dt * (p.visual.rate ?? rate);
          const clipLen = this.specs.get(p.visual.kind)?.length ?? 1;
          if (p.visual.elapsed >= clipLen) {
            // Keep TD celebration seamlessly alive for the ENTIRE 2.0s celebration window!
            const isFoamDiverVisual = isFoamPitMotion(p.visual.kind);
            if (p.foamClamped || (isFoamDiverVisual && Boolean(this.tdFoamDivers?.length))) {
              p.visual.elapsed = clipLen;
              p.visual.rate = 0;
            } else if (isTdScorer && !isFoamDiverVisual && this.tdCelebrationElapsed < celebrationLength) {
              p.visual.elapsed = clipLen > 0.05 ? p.visual.elapsed % clipLen : 0;
            } else {
              p.visual = undefined;
            }
          }
        }
      }
      // Touchdown: wait for full deep-endzone/3-player foam-pit celebration (+0.12s handoff) before nextPlay()!
      if (this.tdCelebrationActive) {
        const doneDelay = this.tdFoamDivers?.length ? 0.72 : celebrationLength + 0.12;
        if (this.tdCelebrationCompleted && this.tdCelebrationElapsed >= doneDelay) {
          this.nextPlay();
        }
      } else if (this.phaseClock > (this.autoPlay ? 1.45 : 1.5)) {
        this.nextPlay();
      }
      return;
    }
    if (this.phase === 'ready') {
      // Guarantee offense always faces defense and defense always faces offense pre-snap!
      const d = this.direction();
      const offYaw = d < 0 ? Math.PI : 0;
      const defYaw = d < 0 ? 0 : Math.PI;
      for (let i = 0; i < 10; i++) {
        const p = this.players[i];
        const isOff = i >= this.offenseBase && i < this.offenseBase + 5;
        p.yaw = isOff ? offYaw : defYaw;
        p.lastIntentYaw = p.yaw;
      }
      if(this.aiV2&&!!this.activeOffensePlay.motionSlot&&this.rbIndex>=0){
        const motion=this.players[this.rbIndex];
        motion.position.x=clamp(motion.position.x+dt*d*1.5,-6,6);motion.velocity.x=d*1.5;motion.velocity.z=0;motion.speed=1.5;motion.motion='jog';motion.yaw=d>0?Math.PI/2:-Math.PI/2;
      }
      const qb=this.players[this.quarterback];
      if(qb){
        qb.speed=0;qb.velocity.x=qb.velocity.z=0;
        const kind:MotionKind=this.playSerial%2?'qb_signal':'qb_motion';
        if(this.specs.has(kind)){
          if(qb.visual?.kind!==kind)this.visual(qb,kind);
          qb.visual!.elapsed=this.phaseClock%(this.specs.get(kind)!.length);
        }
      }
      // Keep Center frozen in crouched pre-snap stance until snap() fires!
      const center = this.players[this.offenseBase + 1];
      if (center?.visual?.kind === 'snap') {
        center.visual.elapsed = 0.02;
      }
      const aiDefSnapWait = 2.0 + this.preSnapBufferSeconds;
      const aiAutoSnapWait = 0.85 + this.preSnapBufferSeconds;
      if (!this.guidedSnap && !this.networkSnap && ((this.possession === 'away' && this.phaseClock > aiDefSnapWait) || (this.autoPlay && this.phaseClock > aiAutoSnapWait))) this.snap();
      return;
    }

    this.skillCooldowns.step(dt);
    if (this.catchHoldRemaining > 0) {
      this.catchHoldRemaining = Math.max(0, this.catchHoldRemaining - dt);
      if (this.catchHoldRemaining === 0) this.catchHoldActor = -1;
    }
    this.clock = Math.max(0, this.clock - dt);
    if (this.clock === 0) this.halfPending = true;
    this.playClock += dt;
    this.snapElapsed += dt;
    if(this.aiV2&&this.defensiveCoordinator.rules.qbExpired(this.playClock,!this.passed&&!this.handoffDone&&this.owner===this.quarterback)){this.endPlay('七秒出球超时',this.los);return;}
    if (this.playClock > 18) {
      this.endPlay('进攻时间到', this.players[this.owner ?? this.quarterback].position.z);
      return;
    }

    // FF RB auto-handoff check: <= 1.25m behind LOS while QB holds ball and has not committed a pass
    if(this.activeOffensePlay.option==='rpo'&&this.coachContext().noRun)this.rbTask='cancelled';
    if (this.phase === 'live' && this.snapElapsed >= this.snapReceiveSeconds && this.rbTask === 'approach' && this.rbIndex >= 0 && !this.pendingPass && !this.passed && this.owner === this.quarterback) {
      const qb = this.players[this.quarterback],
        rb = this.players[this.rbIndex];
      const gap = Math.hypot(qb.position.x - rb.position.x, qb.position.z - rb.position.z);
      if (this.activeOffensePlay.option==='rpo'&&this.playClock>1.1&&this.receiverOpenness(this.offenseBase+2)>.65){this.rbTask='cancelled';}
      if (this.rbTask==='approach'&&gap <= this.rbExchangeRadius && (qb.position.z - this.los) * this.direction() <= 0.1) {
        const d = this.direction();
        this.owner = this.rbIndex;
        this.transferState='HANDOFF';
        this.handoffDone = true;
        this.hasHandedOffOrLateraledBehindLOS = true;
        this.rbTask = 'carrying';
        this.rbHandoffTime = this.totalTime;
        this.rbBurstUntil = this.totalTime + RUN_PLAY_CONFIG.burstDurationSeconds;
        this.rbFirstCutUsed = false;
        this.runRecognitionAt = Math.max(
          this.totalTime + 0.16,
          this.totalTime - this.playClock + this.snapReceiveSeconds + RUN_PLAY_CONFIG.recognitionDelaySeconds,
        );
        this.carrierSteering.reset(d as 1 | -1);
        this.carrierFlags = createFlagState(rb.id);
        this.qbState = recordExchange(this.qbState, { fromId: qb.id, toId: rb.id, legal: true, kind: 'handoff' });
        // Launch burst acceleration (+20% decaying over 0.70s) + preserve full-stride momentum on outside sweep!
        rb.maxSpeed = SPEED.carrier * (1 + RUN_PLAY_CONFIG.burstPeakBoost) * SPEED.matchScale;
        if (this.activeOffensePlay.runStyle === 'outside_sweep') {
          const strongSign = (d < 0 ? 1 : -1) * (this.activeOffensePlay.mirrored ? -1 : 1);
          rb.velocity.x = strongSign * SPEED.carrier * 0.92;
          rb.velocity.z = d * SPEED.carrier * 0.42;
          rb.speed = Math.hypot(rb.velocity.x, rb.velocity.z);
        } else if (this.activeOffensePlay.runStyle === 'inside_draw') {
          rb.velocity.z = d * SPEED.carrier * 0.72;
          rb.speed = Math.hypot(rb.velocity.x, rb.velocity.z);
        }
        this.onTurfDust?.(rb.position.x, rb.position.z, 0.75);
        if (rb.team === 'home') this.controlled = this.rbIndex;
        this.message = '跑锋爆发 · 寻空突破（过线前仍可前传）';
        if (this.activeCustomPlay) {
          this.activeQuarterbackSlot = rb.slot;
          this.transferState = 'QB2_POSSESSION';
        } else if(this.activeOffensePlay.option&&this.activeOffensePlay.option!=='rpo'){this.activeQuarterbackSlot=3;this.transferState='QB2_POSSESSION';if(this.activeOffensePlay.option==='return')this.returnExchangeAt=this.totalTime+.4;}
        else this.transferState='BALL_CARRIER';
      }
    }

    // Trigger IFAF_FREEZE_NO_SCREEN on run plays once RB crosses LOS OR 0.90s after handoff!
    if (
      !this.ifafFreezeTriggered &&
      this.phase === 'live' &&
      this.handoffDone &&
      this.owner !== null &&
      !this.returning &&
      this.players[this.owner].team === this.possession
    ) {
      const carrier = this.players[this.owner];
      const crossedLos = (carrier.position.z - this.los) * this.direction() >= 0;
      const postHandoffElapsed = this.rbHandoffTime >= 0 ? this.totalTime - this.rbHandoffTime : 0;
      const presetAutoFreeze = !this.activeCustomPlay && postHandoffElapsed >= RUN_PLAY_CONFIG.ifafRunFreezeAfterHandoffSeconds;
      if (crossedLos || presetAutoFreeze) {
        this.activateIfafNoScreen(this.owner);
      }
    }

    if(this.returnExchangeAt>=0&&this.owner===this.offenseBase+3&&!this.pendingPass&&!this.passed){
      const second=this.players[this.owner],first=this.players[this.offenseBase];
      if(this.totalTime>=this.returnExchangeAt&&Math.hypot(second.position.x-first.position.x,second.position.z-first.position.z)<=this.rbExchangeRadius&&(first.position.z-this.los)*this.direction()<0){
        this.qbState=recordExchange(this.qbState,{fromId:second.id,toId:first.id,legal:true,kind:'handoff'});this.owner=this.offenseBase;this.activeQuarterbackSlot=0;this.returnExchangeAt=-1;this.handoffDone=true;this.carrierFlags=createFlagState(first.id);this.transferState='QB1_POSSESSION';if(first.team==='home')this.controlled=this.owner;
      }
    }
    if(this.aiV2&&(this.totalTime>=this.aiDecisionAt||this.aiDecisionPhase!==this.phase||this.aiDecisionOwner!==this.owner)){
      this.defensiveCoordinator.update(this.observeDefense(),true);this.aiDecisionAt=this.totalTime+this.defensiveCoordinator.decisionInterval*(this.inRedZone?RED_ZONE.reaction:1);this.aiDecisionPhase=this.phase;this.aiDecisionOwner=this.owner;
    }
    // Christmas Stadium approaching-TD detector: when carrier is <= 8 yds from goal OR on a clean breakaway, launch 2 closest teammates into trail-run!
    if (this.venueHasFoamPit && this.phase === 'live' && this.owner !== null && !this.returning) {
      const carrier = this.players[this.owner];
      const dir = this.direction();
      if (carrier && carrier.team === this.possession && (this.passed || this.handoffDone || (carrier.position.z - this.los) * dir > 0.5)) {
        const distToGoalYards = (FIELD.goal - carrier.position.z * dir) / FIELD.yard;
        let breakaway = distToGoalYards <= 18;
        if (breakaway) {
          for (let dIdx = this.defenseBase; dIdx < this.defenseBase + 5; dIdx++) {
            const def = this.players[dIdx];
            if ((def.position.z - carrier.position.z) * dir >= -1.0) {
              breakaway = false;
              break;
            }
          }
        }
        if ((distToGoalYards <= TD_CELEBRATION_CONFIG.approachTrailYards || breakaway) && this.tdTrailTeammates.length === 0) {
          const cands: { idx: number; dist: number }[] = [];
          for (let k = this.offenseBase; k < this.offenseBase + 5; k++) {
            if (k === this.owner) continue;
            const tm = this.players[k];
            cands.push({ idx: k, dist: Math.hypot(tm.position.x - carrier.position.x, tm.position.z - carrier.position.z) });
          }
          cands.sort((a, b) => a.dist - b.dist);
          this.tdTrailTeammates = cands.slice(0, TD_CELEBRATION_CONFIG.christmasDiversCount - 1).map((c) => c.idx);
          for (const tmIdx of this.tdTrailTeammates) {
            const tm = this.players[tmIdx];
            tm.ifafFreezeState = 'NONE';
            tm.ifafFreezeTimer = 0;
          }
        }
      }
    }

    for (let i = 0; i < 10; i++) {
      const p = this.players[i],
        input = this.aiIntents[i];
      const slotHuman=this.externalControllers?this.slotIntents.get(i):undefined;
      const assigned = this.externalControllers ? !!slotHuman : i === this.controlled && !this.autoPlay && !(this.localDefense && this.defenseAutoPilot);
      const commandHuman = slotHuman ?? human;
      const humanDriven = assigned && hasActivePlayerMoveInput(commandHuman.move);
      const freezeHumanPasser =
        this.ifafFreezeTriggered &&
        this.phase === 'flight' &&
        Boolean(this.flight && !this.flight.throwAway && i !== this.flight.target) &&
        p.team === this.possession;
      if (freezeHumanPasser) {
        this.driveIfafNoScreen(i, input, dt);
      } else if (humanDriven) {
        input.move.x = commandHuman.move.x;
        input.move.z = commandHuman.move.z;
        input.sprint = commandHuman.sprint;
        input.brake = commandHuman.brake;
        input.skill = commandHuman.skill;
        input.faceTarget = undefined;
        // Pushing the left stick again cancels any active skill/action/visual and switches straight into running!
        const wasActive=this.externalControllers?(this.slotStickActive.get(i)??false):this.prevHumanStickActive;
        const freshStickPush = !wasActive;
        if(this.externalControllers)this.slotStickActive.set(i,true);else this.prevHumanStickActive = true;
        const canCancelIntoRun =
          !p.duck && !p.attempt?.dive && !(p.attempt?.assistedOwner !== undefined && !p.attempt.done) &&
          !(i === this.quarterback && (this.pendingPass || this.snapElapsed < this.snapReceiveSeconds));
        if (freshStickPush && canCancelIntoRun) {
          p.action = undefined;
          if (p.visual?.kind !== 'qb_drop' && p.visual?.kind !== 'qb_snap') p.visual = undefined;
          p.attempt = undefined;
          p.recovery = 0;
          p.hardStopping = false;
          p.reverseBraking = false;
        }
        p.role = 'runner';
        p.defenseBackpedal = false;
        p.recoveryChase = false;
        const defenseBoost = p.team !== this.possession && commandHuman.boost ? 1.16 : 1;
        const burstMul = this.carrierBurstMultiplier(i);
        p.maxSpeed = (p.team === this.possession ? SPEED.carrier * burstMul : SPEED.defender * defenseBoost) * SPEED.matchScale;
      } else {
        if (assigned) {
          if (this.externalControllers) this.slotStickActive.set(i, false);
          else this.prevHumanStickActive = false;
        }
        // Neutral human input delegates locomotion, preserving pass timing and manual interceptions.
        this.ai(i, input, dt, assigned);
        if (assigned && commandHuman.skill) input.skill = commandHuman.skill;
        if (!assigned && i === this.controlled) this.guideMove?.(input);
      }

      const qb = i === this.quarterback;
      const dropTime = this.snapElapsed - this.snapReceiveSeconds;
      const dropClip = qb ? this.specs.get('qb_drop') : undefined;
      if (qb && humanDriven && !this.qbDropCancelled && dropTime < QB_DROP_SECONDS) {
        this.qbDropCancelled = true;
        if (p.visual?.kind === 'qb_drop' || p.visual?.kind === 'qb_snap') {
          // Discard only momentum owned by the automatic drop; the live command starts this tick.
          p.visual = undefined;
          p.velocity.x = p.velocity.z = p.speed = 0;
          p.lastIntentYaw = Math.atan2(input.move.x, input.move.z);
        }
      }
      const drop = dropClip && !this.qbDropCancelled && this.owner === i && !this.handoffDone
        && !(this.rbTask === 'approach' && this.activeOffensePlay.kind === 'run')
        && !this.pendingPass && !p.action && p.recovery <= 0 && dropTime >= 0 && dropTime - dt < QB_DROP_SECONDS;
      const receivingSnap = qb && this.specs.has('qb_snap') && dropTime < 0 && !this.qbDropCancelled;
      if (drop || receivingSnap) {
        input.move.x = input.move.z = 0;
        p.velocity.x = p.velocity.z = p.speed = 0;
      } else if (qb && (p.visual?.kind === 'qb_drop' || (p.visual?.kind === 'qb_snap' && dropTime >= 0))) {
        p.visual = undefined;
      }
      if (this.pendingPass && i === this.quarterback) {
        input.move.x = input.move.z = 0;
        input.brake = true;
      }
      if (p.recovery > 0) {
        p.recovery = Math.max(0, p.recovery - dt);
        input.move.x = input.move.z = 0;
        input.brake = true;
      }
      if (p.duck) {
        p.duckClock += dt;
        // Strictly exit once elapsed reaches original clip.duration (+ 0.35s cooldown) and restore clean base speed
        const baseCarrierSpeed = SPEED.carrier * this.carrierBurstMultiplier(i) * SPEED.matchScale;
        const targetDur = p.duckDuration > 0 ? p.duckDuration : (this.specs.get('duck')?.length ?? 2.0667);
        if (p.duckClock >= targetDur) {
          p.duck = false;
          p.duckClock = 0;
          p.duckDuration = 0;
          p.duckCooldownUntil = this.totalTime + DUCK_RETRIGGER_COOLDOWN_SECONDS;
          p.duckVulnerableUntil = this.totalTime + EVASION_CONFIG.duckPostRecoverySeconds;
          p.maxSpeed = baseCarrierSpeed;
          if (p.visual?.kind === 'duck' || p.visual?.kind === 'godot_FB_8b9b03dfa0') {
            p.visual = undefined;
          }
        } else {
          p.maxSpeed = (baseCarrierSpeed / GAMEPLAY_V21.normalRun) * GAMEPLAY_V21.skills.duck.peak;
        }
      }
      const attempt = p.attempt;
      if (attempt) {
        attempt.elapsed += dt;
        const waistTargetIdx = attempt.assistedOwner ?? (this.owner !== null && this.players[this.owner].team !== p.team ? this.owner : undefined);
        const waist = waistTargetIdx !== undefined && !attempt.dive && !attempt.done ? this.players[waistTargetIdx] : undefined;
        if (waist) {
          const rightX = Math.cos(waist.yaw), rightZ = -Math.sin(waist.yaw);
          const side = (p.position.x - waist.position.x) * rightX + (p.position.z - waist.position.z) * rightZ >= 0 ? 1 : -1;
          const dx = waist.position.x + side * .19 * rightX - p.position.x;
          const dz = waist.position.z + side * .19 * rightZ - p.position.z;
          p.yaw += clamp(angleDelta(p.yaw, Math.atan2(dx, dz)), -dt * 12, dt * 12);
        }
        if (attempt.dive && attempt.elapsed < attempt.contact) {
          input.move.x = attempt.direction.x * 0.8;
          input.move.z = attempt.direction.z * 0.8;
        }
        if (attempt.elapsed >= attempt.contact) this.contact(attempt);
        if (this.resultApplied) return;
        if (attempt.elapsed > (this.specs.get(attempt.dive ? 'dive' : 'flag')?.length ?? 1)) {
          p.attempt = undefined;
          if (attempt.dive) {
            this.visual(p, 'recover');
            p.recovery = this.specs.get('recover')?.length ?? 1.5;
          }
        }
      }
      // Snappier skill execution rate for crisp arcade feel (dive/recover retain full authored timing)
      if(i===this.offenseBase+1&&this.snapElapsed<this.snapReceiveSeconds){input.move.x=input.move.z=0;input.brake=true;}
      if(i===this.quarterback&&p.visual&&['pass','quick_pass','lob_pass','pass_left','pass_right','lob_pass_2'].includes(p.visual.kind)){
        const clip=this.specs.get(p.visual.kind);
        if(clip){const a=sampleRoot(clip,p.visual.elapsed),b=sampleRoot(clip,p.visual.elapsed+dt*(p.visual.rate??2.2));
          const dx=b.x-a.x,dz=b.z-a.z;
          p.position.x+=dx*Math.cos(p.yaw)+dz*Math.sin(p.yaw);
          p.position.z+=dz*Math.cos(p.yaw)-dx*Math.sin(p.yaw);
        }
      }
      if (p.diveCatch) {
        p.diveCatch.elapsed += dt;
        input.move.x = p.diveCatch.dir.x;
        input.move.z = p.diveCatch.dir.z;
        input.sprint = true;
        p.maxSpeed = SPEED.receiver * 1.32 * SPEED.matchScale;
        if (this.flight && !this.manualInterception && !p.diveCatch.used && Math.hypot(p.position.x - this.ball.x, p.position.z - this.ball.z) <= 1.85 && this.ball.y <= 2.35) {
          p.diveCatch.used = true;
          this.catchBall(i, p.team !== this.possession);
          return;
        }
        if (p.diveCatch.elapsed >= p.diveCatch.duration) {
          p.diveCatch = undefined;
          p.recovery = 0.45;
        }
      }
      const prevZ = p.position.z;
      const direction = this.direction();
      const legalRush = p.team !== this.possession && this.defensiveCoordinator.rules.legalRush(p.id, this.passed, this.handoffDone);
      // A short-aligned LB cannot blitz by switching to manual control.
      const blitz = legalRush ? this.activeDefensePlan.custom?.defenders.find(d=>d.slot===DEF_SLOT_BY_INDEX[p.slot]) : undefined;
      const canCrossLos = legalRush && (!blitz || this.passed || this.handoffDone ||
        (blitz.role==='RUSHER' && this.snapElapsed >= (blitz.delayedRushSec??0)));
      input.lateralAcceleration = !humanDriven && p.team!==this.possession && this.inRedZone && p.role!=='rusher' ? RED_ZONE.lateral : 1;
      input.rushThroughLine = canCrossLos && p.role === 'rusher' && input.move.z * direction < -0.05;
      if (input.rushThroughLine && input.faceTarget && Math.hypot(input.move.x, input.move.z) > 0.05 && !humanDriven) {
        const length = Math.hypot(input.move.x, input.move.z);
        input.move.x /= length;
        input.move.z /= length;
      }
      const turningToBall =
        this.phase === 'flight' &&
        Boolean(this.flight && !this.flight.throwAway && i === this.flight.target) &&
        Math.max(0, this.flight!.duration - this.flight!.elapsed) <= TURN_TO_BALL_WINDOW_SECONDS &&
        !p.action &&
        p.recovery <= 0;
      if (this.defenseAssist && !this.networkSnap && this.phase === 'live' && p.team !== this.possession && this.owner !== null
          && this.snapElapsed >= this.snapReceiveSeconds + .2) {
        const carrier = this.players[this.owner];
        if (!humanDriven) flagAssist(input.move, p.position, carrier.position);
      }
      const preStepYaw = p.yaw;
      const actionStepDt = p.action && p.action.kind !== 'dive' ? dt * 1.65 : dt;
      stepPlayer(p, input, actionStepDt, this.specs);
      if (turningToBall) {
        // Yield yaw authority cleanly to advanceFlight() turn-to-ball rotation (zero tug-of-war!)
        p.yaw = preStepYaw;
      }
      if (attempt?.assistedOwner !== undefined && !attempt.dive && !attempt.done) p.yaw = preStepYaw;
      if (this.aiV2 && p.team !== this.possession && !canCrossLos) {
        const boundary = this.los + this.direction() * 0.25;
        if ((p.position.z - boundary) * this.direction() < 0) {
          p.position.z = boundary;
          p.velocity.z = 0;
        }
      }
      if (drop) {
        const startTime = clamp((dropTime - dt) / QB_DROP_SECONDS, 0, 1) * dropClip.length;
        const time = clamp(dropTime / QB_DROP_SECONDS, 0, 1) * dropClip.length;
        const a = sampleRoot(dropClip, startTime), b = sampleRoot(dropClip, time);
        const x = p.position.x, z = p.position.z;
        p.position.x = clamp(x + (b.x - a.x) * direction, -FIELD.halfWidth + 0.6, FIELD.halfWidth - 0.6);
        p.position.z = clamp(z + (b.z - a.z) * direction, -FIELD.halfLength + 0.8, FIELD.halfLength - 0.8);
        p.velocity.x = (p.position.x - x) / dt;
        p.velocity.z = (p.position.z - z) / dt;
        p.speed = Math.hypot(p.velocity.x, p.velocity.z);
        p.yaw = direction < 0 ? Math.PI : 0;
        if (p.visual?.kind !== 'qb_drop') this.visual(p, 'qb_drop');
        p.visual!.elapsed = time;
        p.visual!.rate = 0;
      }

      // Codex Wave 1 IFAF QB LOS lock: prevent first snap receiver from running across LOS before a legal exchange
      const dir = this.direction() as 1 | -1;
      if (p.id === this.qbState.qbId && this.owner === i && (prevZ - this.los) * dir <= 0.1) {
        const clamped = constrainQbRun(
          this.qbState,
          { playerId: p.id, hasBall: true, position: p.position, leadingExtent: 0.15 },
          this.los,
          dir,
        );
        if (clamped.blocked) {
          p.position.z = clamped.position.z;
          p.velocity.z = 0;
          if (humanDriven) {
            this.message = '第一接球人不可越线冲跑，请传球或线后交递';
          }
        }
      }
      // 5-yard No-Run Zone hard LOS lock for behind-LOS carriers (blocks running across LOS even after handoff!)
      if (
        this.owner === i &&
        p.team === this.possession &&
        !this.hasThrownForwardPass &&
        this.hasHandedOffOrLateraledBehindLOS &&
        this.isNoRunZone &&
        (prevZ - this.los) * dir <= 0.1 &&
        (p.position.z - this.los) * dir + 0.15 > 0
      ) {
        p.position.z = this.los - dir * 0.15;
        p.velocity.z = 0;
        if (humanDriven) this.message = '5码禁跑区：不可带球越线，请传球';
      }
      // Enforce STAY_BEHIND_LOS boundary for non-carrying teammates assigned to stay behind LOS
      if (
        p.team === this.possession &&
        this.owner !== i &&
        this.customRoles.get(i) === 'STAY_BEHIND_LOS' &&
        (p.position.z - this.los) * dir > -0.35
      ) {
        p.position.z = this.los - dir * 0.35;
        p.velocity.z = 0;
      }
      if (this.owner === i) {
        this.qbState = observeBallCrossing(this.qbState, p.position.z, this.los, dir);
      }
      if (p.visual) {
        const k = p.visual.kind;
        const isDuckVisual = k === 'duck' || k === 'godot_FB_8b9b03dfa0';
        const rate =
          k === 'pass' || k === 'quick_pass' || k === 'lob_pass'
            ? 2.2
            : k === 'flag'
              ? 2.25
              : k === 'back_turn'
                ? 1.65
                : isDuckVisual
                  ? 1.0
                  : k === 'recover'
                    ? 1.0
                    : 1.45;
        p.visual.elapsed += dt * (p.visual.rate ?? rate);
        const length = this.specs.get(k)?.length ?? 1;
        if (p.visual.elapsed >= length && !drop) {
          p.visual = undefined;
          if (isDuckVisual && p.duck) {
            p.duck = false;
            p.duckClock = 0;
            p.duckDuration = 0;
            p.duckCooldownUntil = this.totalTime + DUCK_RETRIGGER_COOLDOWN_SECONDS;
            p.duckVulnerableUntil = this.totalTime + EVASION_CONFIG.duckPostRecoverySeconds;
            p.maxSpeed = SPEED.carrier * this.carrierBurstMultiplier(i) * SPEED.matchScale;
          }
        }
      }
    }

    // Update per-player duck reload cooldowns & diegetic cue timers
    for (let i = 0; i < 10; i++) {
      const pl = this.players[i];
      pl.duckWalkCooldownRemaining = pl.duck ? 0 : Math.max(0, pl.duckCooldownUntil - this.totalTime);
    }
    if (this.openLaneCueTimer > 0) this.openLaneCueTimer = Math.max(0, this.openLaneCueTimer - dt);
    if (this.blockedLaneCueTimer > 0) this.blockedLaneCueTimer = Math.max(0, this.blockedLaneCueTimer - dt);

    // Module 1: 2-iteration soft-capsule collision solver (r=0.42m, minCenter=0.84m, no ghosting, blocked-lane detection)
    const prevBlocked = this.owner !== null ? Boolean(this.players[this.owner]?.isBlockedByDefenders) : false;
    const colRes = solvePlayerCollisions(
      this.players,
      {
        ownerIndex: this.owner,
        possessionTeam: this.possession,
        attackDirection: this.direction(),
        normalCarrierSpeed: SPEED.carrier * SPEED.matchScale,
        halfWidth: FIELD.halfWidth,
        halfLength: FIELD.halfLength,
        dt,
        totalTime: this.totalTime,
        skipSameTeam: this.rbTask === 'approach',
        carrierInBurst: this.totalTime < this.rbBurstUntil,
      },
      this.collisionResult,
    );
    if(this.inRedZone&&!this.returning){
      const d=this.direction(), edge=FIELD.halfLength-RED_ZONE.margin;
      for(let i=this.defenseBase;i<this.defenseBase+5;i++){
        const p=this.players[i];
        if(p.position.z*d>edge){p.position.z=d*edge;if(p.velocity.z*d>0)p.velocity.z=0}
      }
    }
    if (colRes.isBlockedByDefenders && (!prevBlocked || this.blockedLaneCueTimer <= 0.05)) {
      this.blockedLaneCueTimer = 0.25;
      this.blockedLaneCueDir.x = colRes.blockedFrontX;
      this.blockedLaneCueDir.z = colRes.blockedFrontZ;
    }

    if (this.pendingPass) {
      this.pendingPass.elapsed += dt;
      if (this.pendingPass.elapsed >= this.pendingPass.release) this.releasePass();
    }
    if (this.phase === 'live' && this.owner !== null) {
      for (let i = this.defenseBase; i < this.defenseBase + 5; i++) {
        this.autoPullFlag(i);
      }
    }
    if (this.flight) this.advanceFlight(dt);
    else if (this.looseBall) this.advanceLooseBall(dt);
    else if(this.exchangeFlight)this.advanceExchange(dt);
    else this.updateHeldBall();

    if (this.phase === 'live' && this.owner !== null) {
      const p = this.players[this.owner],
        d = this.direction(p.team);
      if (p.position.z * d >= FIELD.goal) {
        this.score[p.team] += this.extra ? 1 : 6;
        this.message = this.extra ? '加分成功' : '达阵 +6';
        if (!this.extra) {
          this.onStatEvent?.({ id: `play${this.playSerial}:td`, type: 'touchdown', playerId: this.stablePlayerId(this.owner) });
          this.onRecordedCue?.('touchdown', this.owner);
          this.onHighlightEvent?.({
            type: 'touchdown',
            actorId: this.stablePlayerId(this.owner),
            actorIndex: this.owner,
            position: { x: p.position.x, y: 1.25, z: p.position.z },
            title: 'TOUCHDOWN!',
            subtitle: '达阵得分 +6！',
            tone: 'gold',
          });
        }
        this.endPlay(this.message, p.position.z, true, true);
      } else if (Math.abs(p.position.x) > FIELD.halfWidth || Math.abs(p.position.z) > FIELD.halfLength) this.endPlay('出界', p.position.z);
    }
  }

  private updateHeldBall(): void {
    if (this.owner === null) return;
    const p = this.players[this.owner];
    this.ball.x = p.position.x + Math.sin(p.yaw) * 0.26;
    this.ball.y = 1.15;
    this.ball.z = p.position.z + Math.cos(p.yaw) * 0.26;
  }

  /** Wave 2 animation trigger: 2-set fall + full authored recovery (dive+recover placeholder until dedicated FallLeft/FallRight clips arrive). */
  triggerFall(playerIndex: number, side: 'left' | 'right'): boolean {
    const p = this.players[playerIndex];
    if (!p || p.recovery > 0 || p.action?.kind === 'dive') return false;
    p.yaw += side === 'left' ? -0.35 : 0.35;
    p.action = { kind: 'dive', elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
    p.attempt = {
      player: playerIndex,
      elapsed: 0,
      contact: 99,
      done: true,
      dive: true,
      direction: { x: Math.sin(p.yaw), z: Math.cos(p.yaw) },
    };
    return true;
  }

  /** Wave 2 animation trigger: 3-star exclusive Fancy showcase move (spin/jump_catch placeholder until dedicated Fancy clips arrive). */
  triggerFancyMove(playerIndex: number): boolean {
    const p = this.players[playerIndex];
    if (!p || p.stars < 3 || p.cooldown > 0 || p.recovery > 0) return false;
    const tier = STARS[2];
    if (!this.skillCooldowns.activate('fancy', tier.cooldown)) return false;
    p.cooldown = tier.cooldown;
    p.evadeUntil = this.totalTime + 0.85;
    p.action = { kind: 'spin_left', elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
    p.visual = undefined;
    this.lastAction = '三星专属花式';
    this.message = '三星专属花式！';
    return true;
  }

  /** Marks a defender pass tip/deflection in Codex's QB rule state. */
  notifyDefenderTouch(): void {
    this.qbState = recordDefenderTouch(this.qbState);
  }

  private endPlay(reason: string, spot: number, advance = true, scored = false): void {
    if (this.resultApplied) return;
    this.resultApplied = true;
    this.lastPlayYards=(spot-this.los)*this.direction()/FIELD.yard;
    if(reason==='拔旗')this.flagDebug.lastResult='success';
    if(this.aiV2)this.aiAnalytics.record({yards:(spot-this.los)*this.direction()/FIELD.yard,depth:Math.max(0,(this.ball.z-this.los)*this.direction()/FIELD.yard),receiver:this.owner===null?undefined:this.players[this.owner].id,releaseSeconds:this.aiReleaseSeconds,run:!this.passed});
    this.onRecordedCue?.(scored?(this.extra?'score':'whistle'):(reason==='传球未完成'||reason==='破坏传球')?'incomplete':'whistle');
    if(reason==='拔旗'&&this.possession==='away')this.onRecordedCue?.('defense_stop');
    // Resolve any pending pass or commit final YAC / rushing yards to MatchStats
    if (this.activePassId && !this.activePassCompleted) {
      this.onStatEvent?.({ id: `${this.activePassId}:incomplete`, type: 'pass_incomplete', passId: this.activePassId });
      this.activePassId = undefined;
    } else if (this.activePassId && this.activePassCompleted && this.owner !== null) {
      const yac = netYards(this.activePassCatchZ, spot, this.direction(this.players[this.owner].team) as 1 | -1, FIELD.yard);
      const totalGain = netYards(this.los, spot, this.direction(this.players[this.owner].team) as 1 | -1, FIELD.yard);
      if (Math.abs(yac) > 0.05) {
        this.onStatEvent?.({ id: `${this.activePassId}:yac`, type: 'receiving_gain', passId: this.activePassId, yards: yac });
      }
      if (!scored && totalGain >= 4 && yac >= 2) {
        const carrier = this.players[this.owner];
        const totalRounded = Math.round(totalGain);
        const yacRounded = Math.round(yac);
        this.onHighlightEvent?.({
          type: 'yac_gain',
          actorId: this.stablePlayerId(this.owner),
          actorIndex: this.owner,
          position: { x: carrier.position.x, y: 1.0, z: carrier.position.z },
          title: `+${totalRounded} YDS (YAC +${yacRounded})`,
          subtitle: `接球推进 +${totalRounded} 码 (YAC +${yacRounded} 码)`,
          tone: 'cobalt',
          yards: totalRounded,
          yacYards: yacRounded,
        });
      }
      this.activePassId = undefined;
      this.activePassCompleted = false;
    } else if (!this.passed && this.owner !== null && !this.returning) {
      const rushYards = netYards(this.los, spot, this.direction(this.players[this.owner].team) as 1 | -1, FIELD.yard);
      if (Math.abs(rushYards) > 0.05) {
        this.onStatEvent?.({ id: `play${this.playSerial}:rush`, type: 'rush', playerId: this.stablePlayerId(this.owner), yards: rushYards });
      }
    }
    const d = this.direction();
    if(advance&&!scored&&(spot-this.firstDown)*d>=0)this.onRecordedCue?.('advance');
    this.flight = undefined;
    this.looseBall = undefined;
    this.exchangeFlight=undefined;
    this.pendingPass = undefined;
    this.phase = 'dead';
    this.transferState='DEAD_BALL';
    this.phaseClock = 0;
    this.lastResult = reason;
    // Freeze non-diving players immediately into clean standing idle on dead ball;
    // Schedule realistic post-play ball release (TD spike/toss, INT toss, or flag-pull gentle drop) — NEVER vanish ball!
    const holderIdx = this.owner !== null ? this.owner : -1;
    const isTdScore = scored && holderIdx >= 0;
    const isIntEnd = !scored && this.returning && holderIdx >= 0;
    const celebPool: readonly MotionKind[] = [
      'celebrate',
      'godot_Celebration02',
      'godot_Celebration03',
      'godot_Celebration04',
      'godot_Celebration05',
      'godot_Celebration06',
    ];
    if (isTdScore) {
      const scorer = this.players[holderIdx];
      const endSign: -1 | 1 = scorer.position.z < 0 ? -1 : 1;
      const availableFoam = !this.networkSnap && this.venueHasFoamPit
        ? FOAM_PIT_MOTIONS.filter((clip) => this.specs.has(clip))
        : [];
      if (availableFoam.length > 0) {
        // Christmas Stadium ONLY: use the 2 trailing/closest teammates + scorer, front-center 3 lanes [-1.6, 0, +1.6] & wave stagger [0, 0.22, 0.42]!
        const teammates: number[] = this.tdTrailTeammates.filter((k) => k !== holderIdx);
        if (teammates.length < TD_CELEBRATION_CONFIG.christmasDiversCount - 1) {
          const rest: { idx: number; dist: number }[] = [];
          for (let k = this.offenseBase; k < this.offenseBase + 5; k++) {
            if (k === holderIdx || teammates.includes(k)) continue;
            const tm = this.players[k];
            rest.push({ idx: k, dist: Math.hypot(tm.position.x - scorer.position.x, tm.position.z - scorer.position.z) });
          }
          rest.sort((a, b) => a.dist - b.dist);
          for (const c of rest) {
            if (teammates.length >= TD_CELEBRATION_CONFIG.christmasDiversCount - 1) break;
            teammates.push(c.idx);
          }
        }
        // Sort the 2 teammates left-to-right by current X so left teammate takes -1.6m and right takes +1.6m (zero path crossing!)
        const pair = teammates.slice(0, 2).sort((a, b) => this.players[a].position.x - this.players[b].position.x);
        const laneAssignments: { idx: number; laneX: number; order: number }[] = [
          { idx: holderIdx, laneX: TD_CELEBRATION_CONFIG.lanesX[1], order: 0 },
        ];
        if (pair[0] !== undefined) laneAssignments.push({ idx: pair[0], laneX: TD_CELEBRATION_CONFIG.lanesX[0], order: 1 });
        if (pair[1] !== undefined) laneAssignments.push({ idx: pair[1], laneX: TD_CELEBRATION_CONFIG.lanesX[2], order: 2 });
        const launchZ = endSign * (TD_CELEBRATION_CONFIG.wallFrontZ - TD_CELEBRATION_CONFIG.launchOffsetFromWall);
        const pitLandingZ = endSign * TD_CELEBRATION_CONFIG.pitCenterZ;
        this.tdFoamDivers = laneAssignments.map(({ idx, laneX, order }) => {
          this.players[idx].bounds = { x: FIELD.halfWidth - 0.5, z: TD_CELEBRATION_CONFIG.pitCenterZ + 1.5 };
          this.players[idx].foamVaultY = 0;
          this.players[idx].foamClamped = false;
          return {
            actorIndex: idx,
            targetX: laneX,
            targetZ: launchZ,
            pitLandingZ,
            endSign,
            clip: availableFoam[order % availableFoam.length],
            stagger: TD_CELEBRATION_CONFIG.staggerSeconds[order] ?? order * 0.21,
            waitClock: 0,
            state: 'run',
            diveElapsed: 0,
            peakVaultY: 0,
            landed: false,
          };
        });
        this.tdRunIn = undefined;
        this.deadBallRelease = {
          actorIndex: holderIdx,
          kind: this.random() < 0.55 ? 'td_spike' : 'td_toss',
          releaseDelay: 0.25,
          released: false,
        };
      } else {
        // Non-foam-pit venues (Shenzhen, Montreal snow, etc.): strictly exclude foam_pit_dive_* and sprint 2.5..7.0 yds deep into endzone!
        const stdPool = celebPool.filter((clip) => this.specs.has(clip));
        const celeb = stdPool.length ? this.pickEqual(stdPool) : (this.specs.has('celebrate') ? 'celebrate' : undefined);
        const depthYards = TD_CELEBRATION_CONFIG.minDepthYards + this.random() * (TD_CELEBRATION_CONFIG.maxDepthYards - TD_CELEBRATION_CONFIG.minDepthYards);
        const maxZ = FIELD.halfLength - TD_CELEBRATION_CONFIG.boundaryMarginMeters;
        const maxX = FIELD.halfWidth - TD_CELEBRATION_CONFIG.boundaryMarginMeters;
        const targetZ = clamp(endSign * (FIELD.goal + depthYards * FIELD.yard), -maxZ, maxZ);
        const targetX = clamp(scorer.position.x + (this.random() - 0.5) * 6.5, -maxX, maxX);
        this.tdRunIn = { actorIndex: holderIdx, targetX, targetZ, arrived: false, elapsed: 0, maxRunTime: 1.35 };
        this.tdFoamDivers = undefined;
        this.deadBallRelease = {
          actorIndex: holderIdx,
          kind: this.random() < 0.55 ? 'td_spike' : 'td_toss',
          releaseDelay: 0.25,
          released: false,
          pendingCelebration: celeb,
        };
      }
      this.tdCelebrationActive = true;
      this.tdCelebrationActor = holderIdx;
      this.tdCelebrationElapsed = 0;
      this.tdCelebrationCompleted = false;
    } else if (isIntEnd) {
      this.tdRunIn = undefined;
      this.tdFoamDivers = undefined;
      this.tdCelebrationActive = false;
      this.tdCelebrationActor = -1;
      this.tdCelebrationElapsed = 0;
      this.tdCelebrationCompleted = false;
      const celeb = this.specs.has('celebrate') ? this.pickEqual(celebPool) : undefined;
      this.deadBallRelease = {
        actorIndex: holderIdx,
        kind: 'int_toss',
        releaseDelay: 0.35,
        released: false,
        pendingCelebration: celeb,
      };
    } else if (holderIdx >= 0) {
      this.tdRunIn = undefined;
      this.tdFoamDivers = undefined;
      this.tdCelebrationActive = false;
      this.tdCelebrationActor = -1;
      this.tdCelebrationElapsed = 0;
      this.tdCelebrationCompleted = false;
      this.deadBallRelease = {
        actorIndex: holderIdx,
        kind: 'flag_drop',
        releaseDelay: 0.35,
        released: false,
      };
    } else {
      this.tdRunIn = undefined;
      this.tdFoamDivers = undefined;
      this.tdCelebrationActive = false;
      this.tdCelebrationActor = -1;
      this.tdCelebrationElapsed = 0;
      this.tdCelebrationCompleted = false;
      this.deadBallRelease = undefined;
    }

    for (let i = 0; i < this.players.length; i++) {
      const pl = this.players[i];
      if (pl.action?.kind === 'dive' || pl.recovery > 0) continue;
      pl.action = undefined;
      pl.attempt = undefined;
      pl.velocity.x = pl.velocity.z = pl.speed = 0;
      pl.yawRate = pl.longitudinalAccel = 0;
      pl.defenseBackpedal = false;
      pl.recoveryChase = false;
      pl.duck = false;
      pl.movementPhase = 'idle';
      pl.motion = 'idle';
      pl.visual = undefined;
    }
    if (!scored && spot * -d >= FIELD.goal) {
      const defense: Team = this.possession === 'home' ? 'away' : 'home';
      this.score[defense] += 2;
      this.lastResult = this.message = '安全分 +2';
      this.possession = defense;
      this.down = 1;
      this.extra = false;
      this.los = -this.direction() * 17;
      this.firstDown = 0;
      return;
    }
    if (scored) {
      if (!this.extra) {
        this.extra = true;
        this.down = 1;
        this.los = d * (FIELD.goal - 5 * FIELD.yard);
        this.firstDown = d * FIELD.goal;
      } else {
        this.extra = false;
        this.possession = this.possession === 'home' ? 'away' : 'home';
        this.down = 1;
        this.los = -this.direction() * 17;
        this.firstDown = 0;
      }
      return;
    }
    if (this.extra) {
      this.extra = false;
      this.possession = this.possession === 'home' ? 'away' : 'home';
      this.down = 1;
      this.los = -this.direction() * 17;
      this.firstDown = 0;
      this.message = '附加分失败';
      return;
    }
    if (this.returning) {
      this.returning = false;
      this.down = 1;
      this.los = clamp(spot, -FIELD.goal + 1, FIELD.goal - 1);
      this.firstDown = this.los * d >= 0 ? d * FIELD.goal : 0;
      this.message = reason;
      return;
    }
    const nextSpot = advance ? clamp(spot, -FIELD.goal + 1, FIELD.goal - 1) : this.los;
    if (this.firstDown === 0 && nextSpot * d >= 0) {
      this.down = 1;
      this.los = nextSpot;
      this.firstDown = d * FIELD.goal;
      this.message = '过中线 · 新的四档';
      return;
    }
    this.los = nextSpot;
    if (this.down >= 4) {
      // IFAF Flag Football turnover on downs: new offense takes over from their own 5-yard line!
      this.possession = this.possession === 'home' ? 'away' : 'home';
      this.down = 1;
      this.los = -this.direction() * 17;
      this.firstDown = 0;
      this.message = '四档未成 · 换边5码线进攻';
    } else {
      this.down++;
      this.message = reason;
    }
  }

  private nextPlay(): void {
    if (this.players.some((p) => p.action?.kind === 'dive' || p.recovery > 0)) return;
    if (this.halfPending) {
      this.halfPending = false;
      if (this.half === 1) {
        this.half = 2;
        this.clock = this.halfSeconds;
        this.possession = 'away';
        this.down = 1;
        this.extra = false;
        this.los = -this.direction() * 17;
        this.firstDown = 0;
        this.lineup();
        this.message = '下半场 · 交换方向';
        return;
      }
      this.phase = 'over';
      this.message = `终场 ${this.score.home} : ${this.score.away} · 点按右摇杆重赛`;
      return;
    }
    this.lineup();
  }

  restart(side: Team = 'home'): void {
    this.half = 1;
    this.clock = this.halfSeconds;
    this.score = { home: 0, away: 0 };
    this.possession = side;
    this.down = 1;
    this.extra = false;
    this.halfPending = false;
    this.los = -this.direction() * 17;
    this.firstDown = 0;
    this.lineup();
  }
}
