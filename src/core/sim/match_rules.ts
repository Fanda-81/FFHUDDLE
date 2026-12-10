import {RushLaneAvoidance} from '../rush_lane_avoidance';
import {GAMEPLAY_V21} from '../gameplay_v21';
import {AICoach,MatchAnalytics} from '../ai/coach';
import {DefensiveCoordinator, type Observation} from '../ai/coordinator';
import {sampleRoot} from '../simulation';
import {sampleGodotPass,chooseQbPass} from '../passing';
import type {MatchCue} from '../match_recordings';
import type { ClipSpec, MotionKind, PlayerIntent, Team, Vec2 } from '../../contracts';
import type { StickGesture } from '../../controllers/stick_gestures';
import { clamp, createPlayer, stepPlayer, type PlayerState } from '../simulation';
import { MOVE } from '../movement';
import {
  BLITZ_DEPTH_YARDS,
  buildRouteWaypoints,
  clampToZone,
  detectRouteCuts,
  FIELD_YARD,
  getDefensePlan,
  getOffensePlay,
  OFFENSE_SLOTS,
  pickAiDefense,
  pickAiOffense,
  zoneContainsPoint,
  type DefensePlan,
  type DefenseSlot,
  type OffensePlaySpec,
  type RouteCut,
} from '../playbook';
import { computeReceiverOpenness, solvePassTrajectory, sweptFlagContact } from '../passing';
import { canReceiveBall, prepareReceptionClock, receivingLateral, receptionContact, rollCatchHeight, selectReception, selectReceptionMotion } from '../../logic/receiving';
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
  type FieldEffect,
  type FlagSide,
  type FlagState,
  type QbState,
  type StatEvent,
} from '../../logic';

export const FIELD = { halfWidth: 13.35, halfLength: 29.75, goal: 21.25, yard: FIELD_YARD };

/** Snappy high-tempo speed baseline (scaled cleanly with fast action cadence) */
const SPEED = {
  matchScale: 1.06 * GAMEPLAY_V21.normalRun,
  defender: 5.65,
  receiver: 6.2,
  carrier: 5.75,
} as const;
export const QB_DROP_SECONDS = 0.55;
const QB_DROP_CANCEL_INPUT = 0.15;
const COVERAGE_CUSHION_YARDS = 3;
const COVERAGE_TURN_HOLD = 0.24;

/** Probabilities & flag radii tuned for crisp flag-pull efficiency & strict non-spam skill cooldowns. */
export const STARS = [
  { cooldown: 2.35, dive: 0, flagRadius: 1.32, oneHand: 0, fancy: 0, intercept: 0.04, breakup: 0.16 },
  { cooldown: 2.05, dive: 0.35, flagRadius: 1.56, oneHand: 0.14, fancy: 0, intercept: 0.1, breakup: 0.3 },
  { cooldown: 1.85, dive: 0.72, flagRadius: 1.85, oneHand: 0.36, fancy: 0.16, intercept: 0.18, breakup: 0.42 },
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
}
interface Flight {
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
}
interface PendingPass {
  target: number;
  elapsed: number;
  release: number;
  charge: number;
}
interface RouteRuntime {
  points: Vec2[];
  index: number;
  cuts: RouteCut[];
  nextCut: number;
  endPause: number;
  exitDir: Vec2;
}
export interface MatchPlayer extends PlayerState {
  gestureWindowUntil: number;
  slot: number;
  stars: 1 | 2 | 3;
  evadeUntil: number;
  skillLockUntil: number;
  duck: boolean;
  duckClock: number;
  recovery: number;
  recoveryChaseUntil: number;
  receiving?: { serial: number; contact: number; rate: number };
  attempt?: Attempt;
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
  pendingPass?: PendingPass;
  passed = false;
  extra = false;
  playSerial = 0;

  // Codex Wave 1 pure logic integration: 10-player independent rosters, two-flag state, QB IFAF lock & skill cooldowns
  readonly lineupController = new LineupController(createDefaultRosters(), 'home');
  carrierFlags: FlagState = createFlagState('0');
  droppedFlags: { side: FlagSide; x: number; y: number; z: number }[] = [];
  qbState: QbState = createQbState('0');
  readonly skillCooldowns = new SkillCooldowns();

  // FF Playbook, RB handoff, Close Press & Deep Defense state
  userOffensePlayId = 'mesh';
  userDefensePlanId = 'cover2';
  autoPlay = false;
  /** Optional presentation controls used by local demonstrations. */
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
  onAudioCue?: (effect: FieldEffect, playerIndex: number) => void;
  onRecordedCue?: (cue:MatchCue,playerIndex?:number)=>void;
  private activePassId?: string;
  private activePassStartZ = 0;
  private activePassCatchZ = 0;
  private activePassCompleted = false;
  private flagPullSeq = 0;
  private lastSprintCue = -1;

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
  private observeDefense():Observation {return {now:this.totalTime,los:this.los,direction:this.direction(),yard:FIELD.yard,halfWidth:FIELD.halfWidth,halfLength:FIELD.halfLength,goal:FIELD.goal,phase:this.phase,plan:this.activeDefensePlan,receivers:this.players.slice(this.offenseBase+1,this.offenseBase+5),defenders:this.players.slice(this.defenseBase,this.defenseBase+5),qb:this.players[this.quarterback],holder:this.owner===null?undefined:this.players[this.owner],passed:this.passed||!!this.exchangeFlight,exchanged:this.handoffDone,ball:this.ball,flight:this.flight?{position:this.ball,velocity:this.observedBallVelocity,acceleration:this.observedBallAcceleration}:undefined};}
  private routes = new Map<number, RouteRuntime>();
  private flightGoals = new Map<number, Vec2>();
  private flightAssignWait = 0;
  private rbLaneUntil = 0;
  private rbLane: Vec2 = { x: 0, z: -1 };
  private rbFeintWait = 0;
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
        skillLockUntil: 0,
        duck: false,
        duckClock: 0,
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
    this.customOffenseTactic = tactic;
    if (tactic) this.userOffensePlayId = tactic.id;
    if (this.phase === 'ready' && this.possession === 'home') this.lineup();
  }

  setOffensePlay(id: string): void {
    this.customOffenseTactic = undefined;
    this.userOffensePlayId = getOffensePlay(id).id;
    if (this.phase === 'ready' && this.possession === 'home') this.lineup();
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

  setDefensePlan(id: string): void {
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
    if (this.specs.has(kind)) p.visual = { kind, elapsed: 0, serial: ++p.actionSerial };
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
    this.pendingPass = undefined;
    this.passed = false;
    this.returning = false;
    this.resultApplied = false;
    this.handoffDone = false;
    this.flightGoals.clear();
    this.flightAssignWait = 0;
    this.rbLaneUntil = 0;
    this.rbFeintWait = 0;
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

    const pickVariedOffense = (): OffensePlaySpec => {
      let picked = this.aiV2?this.aiCoach.offense(this.coachContext(),()=>this.random()):pickAiOffense(() => this.random());
      for (let k = 0; k < 6 && this.recentAiOffense.includes(picked.id); k++) {
        picked = pickAiOffense(() => this.random());
      }
      this.recentAiOffense.push(picked.id);
      if (this.recentAiOffense.length > 2) this.recentAiOffense.shift();
      return picked;
    };
    const pickVariedDefense = (): DefensePlan => {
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
      this.activeOffensePlay = this.possession === 'home' ? getOffensePlay(this.userOffensePlayId) : pickVariedOffense();
    }
    if (this.autoPlay && !this.guidedSnap && this.possession === 'away') {
      const picked = pickVariedDefense();
      this.userDefensePlanId = picked.id;
      this.activeDefensePlan = picked;
    } else {
      this.activeDefensePlan = this.possession === 'away' ? getDefensePlan(this.userDefensePlanId) : pickVariedDefense();
    }

    if(this.networkPlayCalls?.offense)this.activeOffensePlay=getOffensePlay(this.networkPlayCalls.offense);
    if(this.networkPlayCalls?.defense)this.activeDefensePlan=getDefensePlan(this.networkPlayCalls.defense);
    if(this.aiV2&&this.activeOffensePlay.kind==='run'&&this.coachContext().noRun){this.activeOffensePlay=getOffensePlay('O16');if(this.possession==='home')this.userOffensePlayId='O16';}
    this.activeQuarterbackSlot=this.activeOffensePlay.snapTarget==='Y'?3:0;
    this.owner=this.quarterback;this.returnExchangeAt=-1;this.exchangeFlight=undefined;this.backwardPassUsed=false;
    this.qbState=createQbState(String(this.quarterback));
    this.rbIndex =
      this.activeOffensePlay.snapTarget!=='Y' && !!this.activeOffensePlay.rbSlot
        ? off + OFFENSE_SLOTS.indexOf(this.activeOffensePlay.rbSlot)
        : -1;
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
        const isBlitz = this.activeDefensePlan.blitzers.includes(defSlot) || (!this.aiV2 && s === 0);
        const depthYards = isBlitz ? Math.max(BLITZ_DEPTH_YARDS, start[1]) : Math.max(1.2, start[1]);
        p.position.x = clamp(start[0] * (d < 0 ? 1 : -1), -FIELD.halfWidth + 0.7, FIELD.halfWidth - 0.7);
        p.position.z = clamp(this.los + d * depthYards * FIELD.yard, -FIELD.halfLength + 0.6, FIELD.halfLength - 0.6);
        p.yaw = d < 0 ? 0 : Math.PI;
        p.role = s === 0 ? 'rusher' : 'runner';
        p.maxSpeed = SPEED.defender * SPEED.matchScale;
      }
      p.velocity.x = p.velocity.z = p.speed = p.turn = 0;
      p.yawRate = p.longitudinalAccel = 0;
      p.action = undefined;
      p.visual = undefined;
      p.cooldown = 0;
      p.skillLockUntil = 0;
      p.attempt = undefined;
      p.duck = false;
      p.duckClock = 0;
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
      // Authentic pre-snap athletic stances: Center crouched snap-ready, WR 2-point, DB ready stance!
      p.motion = attack ? (s === 1 ? 'snap' : s >= 2 ? 'wr_stance' : 'idle') : 'cb_stance';
      p.lastIntentYaw = p.yaw;
    }

    // Build FF route waypoints & cache RouteCutDetector results per receiver (slots 1..4)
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
          : buildRouteWaypoints(routeId, start, d, FIELD.halfLength - 0.5, d < 0 ? -1 : 1);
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

    this.controlled = this.possession === 'home' ? off : def;
    this.message =
      this.possession === 'home'
        ? this.rbTask === 'approach'
          ? `点按右摇杆开球 · ${this.activeOffensePlay.name}`
          : '点按右摇杆开球'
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
        : '锁定 QB · 右摇杆滑动拔旗';
    this.visual(this.players[this.offenseBase + 1], 'snap');
    const snapVisual=this.players[this.offenseBase+1].visual;
    if(snapVisual){snapVisual.elapsed=0;snapVisual.rate=(this.specs.get('snap')?.length??1.033333)/this.snapReceiveSeconds;}
    this.qbDropCancelled = false;
    if(this.specs.has('qb_snap')){this.visual(this.players[this.quarterback],'qb_snap');this.players[this.quarterback].visual!.rate=(this.specs.get('qb_snap')!.event_seconds??.8)/this.snapReceiveSeconds;}
    return true;
  }

  select(id: number): void {
    if (this.possession !== 'home' && id >= 0 && id < 5) this.controlled = id;
  }

  eligible(id: number): boolean {
    return (
      this.phase === 'live' &&
      this.snapElapsed >= this.snapReceiveSeconds &&
      this.possession === 'home' &&
      this.owner === this.quarterback &&
      !this.pendingPass &&
      !this.passed &&
      id >= this.offenseBase &&
      id !== this.quarterback &&
      id < this.offenseBase + 5 &&
      (this.players[this.quarterback].position.z - this.los) * this.direction() <= 0.1
    );
  }

  requestPass(id: number, ai = false, charge = 0.45): boolean {
    if (this.phase !== 'live' || this.snapElapsed < this.snapReceiveSeconds || this.owner !== this.quarterback || this.pendingPass || this.passed || id < this.offenseBase || id === this.quarterback || id >= this.offenseBase + 5)
      return false;
    const qb = this.players[this.quarterback],
      target = this.players[id];
    if((target.position.z-qb.position.z)*this.direction()<-.05)return this.backwardPass(id);
    if (!canForwardPass(this.qbState) || (qb.position.z - this.los) * this.direction() > 0.1) {
      if (!ai) this.message = '已越过开球线，不能向前传球';
      return false;
    }
    // FF RB Rule: committing a pass immediately cancels pending RB handoff!
    if (this.rbTask === 'approach') this.rbTask = 'cancelled';
    const targetYaw = Math.atan2(target.position.x - qb.position.x, target.position.z - qb.position.z);
    const relativeAngle=Math.atan2(Math.sin(targetYaw-qb.yaw),Math.cos(targetYaw-qb.yaw));
    qb.action = undefined;
    const c = clamp(charge, 0, 1);
    const rawSelected=chooseQbPass(Math.hypot(target.position.x-qb.position.x,target.position.z-qb.position.z)/FIELD.yard,c,relativeAngle,this.random());
    // Avoid 90-degree sideways body snap before throw when target is mostly downfield
    const selected:MotionKind=(rawSelected==='pass_left'||rawSelected==='pass_right')&&Math.abs(relativeAngle)<0.95?(c<0.5?'lob_pass':'quick_pass'):rawSelected;
    const throwClip:MotionKind=this.specs.has(selected)?selected:(c<.5?'lob_pass':'pass');
    qb.yaw=targetYaw-(this.specs.get(throwClip)?.release_yaw??0);
    qb.yawRate=0;
    this.visual(qb, throwClip);
    if(qb.visual)qb.visual.rate=2.4;
    this.pendingPass = {
      target: id,
      elapsed: 0,
      release: Math.max(.16,(this.specs.get(throwClip)?.event_seconds??.45)/2.4),
      charge: c,
    };
    this.message = c >= 0.6 ? '平快传球' : c <= 0.2 ? '吊高传球' : '传球';
    return true;
  }

  private backwardPass(target:number):boolean {
    if(this.owner===null||this.exchangeFlight||this.backwardPassUsed||this.passed||this.phase!=='live')return false;
    const source=this.owner,a=this.players[source],b=this.players[target],d=this.direction();
    if(!b||b.team!==a.team||source===target||(a.position.z-this.los)*d>0||(b.position.z-a.position.z)*d>=0)return false;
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
    this.owner=f.target;this.activeQuarterbackSlot=this.players[f.target].slot;this.handoffDone=true;this.qbState=recordExchange(this.qbState,{fromId:this.players[f.source].id,toId:this.players[f.target].id,legal:true,kind:'pitch'});this.carrierFlags=createFlagState(this.players[f.target].id);this.transferState=f.target===this.offenseBase?'QB1_POSSESSION':'QB2_POSSESSION';if(this.possession==='home')this.controlled=f.target;
  }
  private releasePass(): void {
    const pending = this.pendingPass!;
    if (this.owner !== this.quarterback) {
      this.pendingPass = undefined;
      return;
    }
    const qb = this.players[this.quarterback],
      r = this.players[pending.target];
    const start = { x: qb.position.x + Math.sin(qb.yaw) * 0.35, z: qb.position.z + Math.cos(qb.yaw) * 0.35 };
    const solved = solvePassTrajectory(start, r.position, r.velocity, pending.charge, {
      x: FIELD.halfWidth - 0.4,
      z: FIELD.halfLength - 0.5,
    });
    // Codex Wave 1 QB pass precision scatter (scales with distance + QB running speed)
    const runRatio = clamp(qb.speed / Math.max(1, qb.maxSpeed ?? SPEED.carrier), 0, 1);
    const error=runRatio>1.5/SPEED.carrier?.30+(.08-.30)*.7:0;
    const planned={target:{x:solved.target.x+(this.random()*2-1)*error,z:solved.target.z}};
    const finalTarget = {
      x: clamp(planned.target.x, -FIELD.halfWidth + 0.4, FIELD.halfWidth - 0.4),
      z: clamp(planned.target.z, -FIELD.halfLength + 0.5, FIELD.halfLength - 0.5),
    };
    if(!solved.high){
      const dx=finalTarget.x-start.x,dz=finalTarget.z-start.z,distance=Math.hypot(dx,dz),limit=20*FIELD.yard;
      if(distance>limit){finalTarget.x=start.x+dx*limit/distance;finalTarget.z=start.z+dz*limit/distance;}
    }
    const releaseYaw=this.specs.get(qb.visual?.kind??'pass')?.release_yaw??0;
    qb.yaw=Math.atan2(finalTarget.x-qb.position.x,finalTarget.z-qb.position.z)-releaseYaw;
    const catchHeight = rollCatchHeight(solved.high, () => this.random());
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
      catchKind: this.receptionKind(r, { x: finalTarget.x, y: catchHeight, z: finalTarget.z }),
      anticipated: false,
      tested: new Set(),
    };
    this.owner = null;
    this.pendingPass = undefined;
    this.passed = true;
    this.phase = 'flight';
    this.transferState='FORWARD_PASS';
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

  gesture(g: StickGesture): void {
    if (g === 'duck_end') {
      this.players[this.controlled].duck = false;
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
    if (p.recovery > 0) return;
    if (this.owner !== this.controlled) {
      if (p.team !== this.possession && ['left', 'right', 'up', 'down', 'left_left', 'right_right', 'left_right', 'right_left', 'tap'].includes(g))
        this.requestFlagPull(this.controlled, g);
      return;
    }
    const paired = ['left_left', 'right_right', 'left_right', 'right_left'].includes(g),
      chain = paired && p.gestureWindowUntil > this.totalTime;
    if ((p.cooldown > 0 && !chain) || (p.skillLockUntil > this.totalTime && !chain) || (p.action && !chain) || this.pendingPass) return;
    if (paired) p.gestureWindowUntil = 0;
    else if (g === 'left' || g === 'right') p.gestureWindowUntil = this.totalTime + 0.38;
    const tier = STARS[p.stars - 1];
    let kind: MotionKind | undefined;
    let skill: 'cut_left' | 'cut_right' | 'juke' | 'juke_rl' | 'juke_rl_mirror' | undefined;
    if (g === 'left') {
      kind = 'spin_left';
      this.lastAction = '转髋';
    }
    if (g === 'right') {
      kind = 'spin_right';
      this.lastAction = '转髋';
    }
    if (g === 'left_left') {
      kind = 'juke';
      this.lastAction = '左侧跳';
    }
    if (g === 'right_right') {
      kind = 'hop_right';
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
      skill = g === 'left_right' ? 'juke_rl_mirror' : 'juke_rl';
      this.lastAction = g === 'left_right' ? '左晃右突' : '右晃左突';
    }
    if (g === 'down') {
      if (p.stars < 2) {
        this.message = '急停需要 2 星';
        return;
      }
      p.hardStopping = true;
      kind = 'stop_45_l';
      this.lastAction = '急停';
    }
    if (g === 'duck_start') {
      if (p.stars < 3) {
        this.message = '鸭子步需要 3 星';
        return;
      }
      p.duck = true;
      p.duckClock = 0;
      kind = 'duck';
      this.lastAction = '鸭子步';
    }
    if (g === 'up_up' || g === 'down_down') {
      this.message = p.stars < 2 ? '此动作需要 2 星' : '伸手 / 放地：尚缺已确认动画，本版未开放';
      return;
    }
    if (g === 'up') {
      this.message = p.slot === 0 ? 'QB 滑铲：尚缺已确认动画，本版未开放' : '上滑为 QB 专属滑铲';
      return;
    }
    if (kind || skill || g === 'down') {
      p.cooldown = tier.cooldown;
      p.skillLockUntil = this.totalTime + tier.cooldown;
      if (this.controlled === this.owner) {
        this.skillCooldowns.reset();
        this.skillCooldowns.activate('fancy', tier.cooldown);
      }
      p.evadeUntil = this.totalTime + (p.duck ? 2 : 0.65);
      if (kind) {
        if (kind === 'juke' || kind === 'hop_right' || kind === 'spin_left' || kind === 'spin_right')
          p.action = { kind, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
        else this.visual(p, kind);
      }
      if (skill) {
        p.action = { kind: skill, elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
      }
      this.message = this.lastAction;
    }
  }

  requestFlagPull(id:number,g:StickGesture='up',ai=false):boolean {const before=this.flagDebug.requests;this.attemptFlag(id,g,ai);return this.flagDebug.requests>before;}

  private attemptFlag(id: number, g: StickGesture = 'up', ai = false): void {
    const p = this.players[id];
    if(this.owner===null||this.players[this.owner].team===p.team||this.phase!=='live')return;
    if (p.cooldown > 0 || p.recovery > 0 || p.attempt || p.staggerTimer > 0) return;
    const tier = STARS[p.stars - 1],
      dive = this.random() < tier.dive,
      screen = this.direction('home') < 0 ? 1 : -1;
    let direction = { x: Math.sin(p.yaw), z: Math.cos(p.yaw) };
    const carrier = this.owner !== null ? this.players[this.owner] : undefined;
    if (ai && carrier && carrier.team !== p.team) {
      // AI defenders aim directly at the carrier's predicted hip position
      const leadX = carrier.position.x + carrier.velocity.x * 0.14 - p.position.x;
      const leadZ = carrier.position.z + carrier.velocity.z * 0.14 - p.position.z;
      const len = Math.hypot(leadX, leadZ);
      if (len > 0.01) direction = { x: leadX / len, z: leadZ / len };
    } else if (p.role !== 'rusher') {
      direction = g.startsWith('left')
        ? { x: -screen, z: 0 }
        : g.startsWith('right')
          ? { x: screen, z: 0 }
          : g === 'down'
            ? { x: 0, z: screen }
            : { x: 0, z: -screen };
      // Directional aim-assist: if human swipes generally toward nearby carrier, align cleanly toward carrier!
      if (carrier && carrier.team !== p.team) {
        const dx = carrier.position.x + carrier.velocity.x * 0.1 - p.position.x;
        const dz = carrier.position.z + carrier.velocity.z * 0.1 - p.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.01 && dist <= 3.3 && (dx * direction.x + dz * direction.z) / dist > 0.25) {
          direction = { x: dx / dist, z: dz / dist };
        }
      }
    }
    p.yaw = Math.atan2(direction.x, direction.z);
    p.cooldown = tier.cooldown;
    if (dive) {
      p.action = { kind: 'dive', elapsed: 0, startYaw: p.yaw, origin: { ...p.position }, serial: ++p.actionSerial };
      p.visual = undefined;
    } else {
      const kind:MotionKind=p.role==='rusher'&&this.specs.has('rusher_stop_flag')?'rusher_stop_flag':'flag';
      this.visual(p,kind);
      if(p.visual)p.visual.rate=(this.specs.get(kind)?.event_seconds??.2)/.2;
    }
    // Snappy, accurate flag-pull contact timing (0.20s reach / 0.28s dive)
    const contact = dive ? 0.28 : 0.2;
    this.flagDebug.requests++;this.flagDebug.lastRequester=id;this.flagDebug.lastResult='requested';
    p.attempt = { player: id, elapsed: 0, contact, done: false, dive, direction };
  }

  private contact(a: Attempt): void {
    if (a.done) return;
    a.done = true;
    this.flagDebug.resolutions++;this.flagDebug.lastResult='miss';
    if (this.owner === null || this.phase !== 'live') return;
    const p = this.players[a.player],
      carrier = this.players[this.owner];
    if (p.team === carrier.team) return;
    const dx = carrier.position.x - p.position.x,
      dz = carrier.position.z - p.position.z,
      distance = Math.hypot(dx, dz),
      isAwayRusher = p.team === 'away' && p.role === 'rusher',
      radius = STARS[p.stars - 1].flagRadius + (a.dive ? 0.75 : 0) - (isAwayRusher ? 0.34 : 0),
      dot = distance > 0.01 ? (dx * a.direction.x + dz * a.direction.z) / distance : 1;
    const relVel = { x: carrier.velocity.x - p.velocity.x, z: carrier.velocity.z - p.velocity.z };
    const minDot = isAwayRusher ? 0.35 : -0.25;
    const hit =
      dot > minDot &&
      (distance <= radius || sweptFlagContact({ x: dx, z: dz }, relVel, radius, 1 / 60, 0.1)) &&
      (!isAwayRusher || this.random() >= 0.32);
    if (hit) {
      const evaded = carrier.evadeUntil > this.totalTime && this.random() < (carrier.duck ? 0.92 : 0.78);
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
            this.droppedFlags.push({ side: ev.side, x: ev.dropPosition.x, y: ev.dropPosition.y, z: ev.dropPosition.z });
            this.flagPullSeq++;
            this.onStatEvent?.({ id: `play${this.playSerial}:fp${this.flagPullSeq}:${ev.side}`, type: 'flag_pull', playerId: this.stablePlayerId(a.player) });
            this.onAudioCue?.('flag', a.player);
          }
        }
        // Single-flag dead-ball rule: pulling either side's flag immediately ends the play!
        if (pulledAny) {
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

  private catchBall(id: number, interception = false): void {
    this.onRecordedCue?.(Math.abs(this.players[id].position.z-this.los)>12*FIELD.yard?'deep_catch':'catch',id);
    const p = this.players[id];
    const kind = !interception && this.flight?.target === id
      ? this.flight.catchMotion ?? this.flight.catchKind
      : this.receptionMotion(p, this.receptionKind(p, this.ball), this.ball);
    this.syncReception(p, kind, 0);
    this.flight = undefined;
    this.owner = id;
    this.carrierFlags = createFlagState(p.id);
    this.phase = 'live';
    this.controlled = p.team === 'home' ? id : this.controlled;
    p.maxSpeed = SPEED.carrier * SPEED.matchScale;
    this.message = interception ? '抄截 · 回攻'
      : kind === 'one_hand' || kind === 'catch_one_left' ? '单手接球'
      : kind.startsWith('catch_dive') ? '飞身接球'
      : kind.startsWith('catch_sideline') ? '边线接球'
      : kind === 'jump_catch' || kind.startsWith('catch_jump') ? '跳起接球' : '接球成功';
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
    this.flightGoals.set(breaker, breakerDist < (this.players[breaker].maxSpeed ?? 5.4) * remaining + 0.7 ? lane : { x: land.x, z: land.z });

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
    f.elapsed += dt;
    this.flightAssignWait -= dt;
    if (this.flightAssignWait <= 0) {
      this.flightAssignWait = 0.15;
      this.updateFlightDefenseAssignments();
    }

    const receiver = this.players[f.target];
    const remaining = Math.max(0, f.duration - f.elapsed);
    const catchMotion = f.catchMotion ?? this.receptionMotion(receiver, f.catchKind, f.to);
    const event = receptionContact(this.specs.get(catchMotion)!).seconds;
    const prepareWindow = Math.min(catchMotion === f.catchKind ? 0.58 : 0.86, Math.max(0.18, event / 1.15));
    if (!receiver.action && receiver.recovery <= 0 && remaining <= prepareWindow
      && (catchMotion === f.catchKind || Math.hypot(receiver.position.x - f.to.x, receiver.position.z - f.to.z) < 1.5 + receiver.speed * remaining)) {
      f.catchMotion = catchMotion;
      f.anticipated = true;
      this.syncReception(receiver, catchMotion, remaining);
      receiver.lookTarget = { x: f.from.x, z: f.from.z };
    }
    const t = clamp(f.elapsed / f.duration, 0, 1);
    const arc=sampleGodotPass(f.from,f.to,f.duration,f.elapsed,f.drag,f.gravityScale);
    Object.assign(this.ball,arc.position);
    const previous={...this.observedBallVelocity};
    Object.assign(this.observedBallVelocity,arc.velocity);
    for(const axis of ['x','y','z'] as const)this.observedBallAcceleration[axis]=f.elapsed>dt*1.5?(arc.velocity[axis]-previous[axis])/Math.max(dt,.001):0;

    // FF 0.3.3/0.3.4: High reachable defenders also jump-contest; high lob clears mid-arc underneath coverage
    const maxContestY = f.high ? 2.55 : 2.25;
    if (t > 0.42 && this.ball.y < maxContestY) {
      for (let i = this.defenseBase; i < this.defenseBase + 5; i++) {
        const p = this.players[i],
          distance = Math.hypot(p.position.x - this.ball.x, p.position.z - this.ball.z);
        if (distance > 1.35 || f.tested.has(i)) continue;
        const contestKind = this.receptionKind(p, this.ball);
        if (!this.receiveReach(p, contestKind)) continue;
        f.tested.add(i);
        const tier = STARS[p.stars - 1],
          rush = p.slot === 0,
          intercept = rush ? [0, 0, 0.006][p.stars - 1] : tier.intercept,
          breakup = rush ? [0.015, 0.12, 0.27][p.stars - 1] : tier.breakup,
          roll = this.random();
        if (this.ball.y > 1.65) this.syncReception(p, contestKind, 0);
        if (roll < intercept) {
          this.catchBall(i, true);
          if (rush) this.message = '破坏传球后接回 · 回攻';
          return;
        }
        if (roll < intercept + breakup) {
          this.syncReception(p, contestKind, 0);
          this.endPlay('破坏传球', this.los, false);
          return;
        }
      }
    }
    if (t >= 1) {
      const p = this.players[f.target];
      if (this.receiveReach(p, f.catchKind)) {
        f.catchMotion ??= this.receptionMotion(p, f.catchKind, this.ball);
        this.catchBall(f.target);
      }
      else this.endPlay('传球未完成', this.los, false);
    }
  }

  /** FF RB 5-lane runner AI (_drive_rb_lane): 0.18s re-eval, 5m lookahead, 0.4s defender prediction, auto-juke/duck */
  private driveRbCarrier(i: number, out: PlayerIntent): void {
    const runner = this.players[i],
      d = this.direction();
    if (this.totalTime >= this.rbLaneUntil) {
      this.rbLaneUntil = this.totalTime + 0.18;
      let best = -Infinity;
      for (const lateral of [-0.85, -0.45, 0, 0.45, 0.85]) {
        const len = Math.hypot(lateral, d);
        const dirX = lateral / len,
          dirZ = d / len;
        const endX = runner.position.x + dirX * 5.0;
        const endZ = runner.position.z + dirZ * 5.0;
        if (Math.abs(endX) > FIELD.halfWidth - 0.7) continue;
        let clearance = 12.0;
        for (let k = this.defenseBase; k < this.defenseBase + 5; k++) {
          const def = this.players[k];
          const px = def.position.x + def.velocity.x * 0.4;
          const pz = def.position.z + def.velocity.z * 0.4;
          const sx = endX - runner.position.x,
            sz = endZ - runner.position.z;
          const segSq = sx * sx + sz * sz;
          const u = segSq > 0.001 ? clamp(((px - runner.position.x) * sx + (pz - runner.position.z) * sz) / segSq, 0, 1) : 0;
          const gap = Math.hypot(px - (runner.position.x + sx * u), pz - (runner.position.z + sz * u));
          if (gap < clearance) clearance = gap;
        }
        const score = Math.min(clearance, 4.0) * 1.5 + dirZ * d * 2.0 + (dirX * this.rbLane.x + dirZ * this.rbLane.z) * 0.3;
        if (score > best) {
          best = score;
          this.rbLane = { x: dirX, z: dirZ };
        }
      }
    }
    out.move.x = this.rbLane.x;
    out.move.z = this.rbLane.z;

    if (this.totalTime < this.rbFeintWait || runner.action || runner.cooldown > 0 || runner.skillLockUntil > this.totalTime) return;
    let nearest: MatchPlayer | undefined;
    let gap = 3.0;
    for (let k = this.defenseBase; k < this.defenseBase + 5; k++) {
      const def = this.players[k];
      const dist = Math.hypot(def.position.x - runner.position.x, def.position.z - runner.position.z);
      if (dist < gap) {
        gap = dist;
        nearest = def;
      }
    }
    if (!nearest) return;
    const tier = STARS[runner.stars - 1];
    if (gap < 1.65 && runner.stars >= 3 && this.random() < 0.45) {
      runner.duck = true;
      runner.duckClock = 0;
      runner.cooldown = tier.cooldown;
      runner.evadeUntil = this.totalTime + 1.6;
      this.visual(runner, 'duck');
      this.rbFeintWait = this.totalTime + 0.9;
    } else {
      const kind = nearest.position.x > runner.position.x ? 'juke' : 'hop_right';
      runner.action = { kind, elapsed: 0, startYaw: runner.yaw, origin: { ...runner.position }, serial: ++runner.actionSerial };
      runner.cooldown = tier.cooldown;
      runner.evadeUntil = this.totalTime + 0.65;
      this.rbFeintWait = this.totalTime + 0.85;
    }
  }

  private flipDefender(defender: MatchPlayer, markedId: string | undefined): void {
    if (defender.role === 'rusher') return;
    const direction = this.direction();
    const speed = Math.hypot(defender.velocity.x, defender.velocity.z);
    const movingDownfield = speed > (defender.maxSpeed ?? SPEED.defender) * MOVE.backpedalSpeedRatio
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
      if (defender.visual?.kind === 'back_turn') defender.visual = undefined;
    }
  }

  private ai(i: number, out: PlayerIntent, dt: number): void {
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
      if(this.owner===i&&this.handoffDone&&this.activeOffensePlay.option==='double'&&!this.coachContext().noRun&&Math.max(...this.players.slice(this.offenseBase,this.offenseBase+5).map((_,slot)=>this.receiverOpenness(this.offenseBase+slot)))<.55){this.driveRbCarrier(i,out);return;}
      if (this.owner === i) {
        if (i === this.quarterback && !this.passed) {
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
            if (p.recovery <= 0 && nearestDist < 2.65 && p.cooldown <= 0 && p.skillLockUntil <= this.totalTime && !p.action && !this.pendingPass) {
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
            this.returnExchangeAt<0 && !this.pendingPass &&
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
          this.driveRbCarrier(i, out);
          return;
        } else {
          target = { x: clamp(p.position.x + Math.sin(this.totalTime + i) * 3, -11.5, 11.5), z: d * (FIELD.goal + 2) };
        }
      } else if (i === this.rbIndex && this.rbTask === 'approach') {
        // RB approaches initial ball holder (QB) for 1.25m handoff
        const holder = this.owner !== null ? this.players[this.owner] : this.players[this.quarterback];
        target = { x: holder.position.x, z: holder.position.z };
      } else if (i === this.rbIndex && this.rbTask === 'cancelled') {
        // FF RB rule: cancelled handoff stops cleanly, does not steal pass
        out.brake = true;
        return;
      } else if (p.slot > 0) {
        if (this.flight?.target === i) {
          // Track airborne ball & look at ball (44047200 LookAt IK)
          p.lookTarget = { x: this.ball.x, z: this.ball.z };
          target = { x: this.flight.to.x, z: this.flight.to.z };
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
          p.defenseBackpedal=p.role!=='rusher'&&decision.deep&&(target.z-p.position.z)*d>.15;
          p.defenseFacing=d>0?Math.PI:0;
          if(p.role==='rusher') {
            const qb = this.players[this.quarterback];
            out.faceTarget = qb.position;
            // Re-sample the pocket every tick. Coverage assignments retain their normal decision interval.
            target = { x: qb.position.x + qb.velocity.x * 0.18, z: qb.position.z + qb.velocity.z * 0.18 };
          }
          const holder=this.owner===null?undefined:this.players[this.owner];
          if(holder&&this.snapElapsed>=this.snapReceiveSeconds&&decision.legalRush&&holder.team!==p.team){
            const distance=Math.hypot(holder.position.x-p.position.x,holder.position.z-p.position.z);this.flagDebug.lastRange=distance;
            const radius=STARS[p.stars-1].flagRadius-(p.team==='away'&&p.role==='rusher'?.34:0);
            if(distance<=radius+.18&&p.cooldown<=0)this.requestFlagPull(i,'up',true);
          }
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
      } else if (holder && (this.passed || this.handoffDone || holder.slot !== 0)) {
        // Ball carrier after catch/handoff -> high-speed closing pursuit + aggressive accurate flag pull!
        p.role = 'runner';
        p.maxSpeed = SPEED.defender * 1.18 * SPEED.matchScale;
        target = { x: holder.position.x + holder.velocity.x * 0.22, z: holder.position.z + holder.velocity.z * 0.22 };
        if (Math.hypot(holder.position.x - p.position.x, holder.position.z - p.position.z) < 2.65 && p.cooldown <= 0) this.requestFlagPull(i, 'up', true);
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
        if (dist < (p.team === 'away' ? 1.85 : 2.05) && p.cooldown <= 0) this.requestFlagPull(i, 'up', true);
      } else {
        // Uncontrolled defenders still auto-pull if the ball holder runs right past them!
        if (holder && Math.hypot(holder.position.x - p.position.x, holder.position.z - p.position.z) < 2.25 && p.cooldown <= 0) {
          this.requestFlagPull(i, 'up', true);
        }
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
        const scale = Math.min(1, length / 1.3) / length;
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
      for (const p of this.players) {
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
        } else {
          // Dead-ball rule: all non-diving/non-recovering players stand cleanly still!
          p.velocity.x = p.velocity.z = p.speed = 0;
          p.yawRate = p.longitudinalAccel = 0;
          p.defenseBackpedal = false;
          p.recoveryChase = false;
          p.duck = false;
          p.movementPhase = 'idle';
          p.motion = 'idle';
        }
        if (p.visual) {
          const rate = p.visual.kind === 'recover' ? 1.0 : 1.15;
          p.visual.elapsed += dt * (p.visual.rate ?? rate);
          if (p.visual.elapsed >= (this.specs.get(p.visual.kind)?.length ?? 1)) p.visual = undefined;
        }
      }
      if (this.phaseClock > (this.autoPlay ? 1.5 : 2.4)) this.nextPlay();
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
      if (!this.guidedSnap && !this.networkSnap && ((this.possession === 'away' && this.phaseClock > 2) || (this.autoPlay && this.phaseClock > 0.85))) this.snap();
      return;
    }

    this.skillCooldowns.step(dt);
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
        this.owner = this.rbIndex;
        this.transferState='HANDOFF';
        if(this.activeOffensePlay.id==='O11'){this.rbLane={x:-this.direction()*.9,z:this.direction()*.44};this.rbLaneUntil=this.totalTime+.4;}
        this.handoffDone = true;
        this.rbTask = 'carrying';
        this.carrierFlags = createFlagState(rb.id);
        this.qbState = recordExchange(this.qbState, { fromId: qb.id, toId: rb.id, legal: true, kind: 'handoff' });
        rb.maxSpeed = SPEED.carrier * SPEED.matchScale;
        if (rb.team === 'home') this.controlled = this.rbIndex;
        this.message = '跑锋交递 · 突破推进';
        if(this.activeOffensePlay.option&&this.activeOffensePlay.option!=='rpo'){this.activeQuarterbackSlot=3;this.transferState='QB2_POSSESSION';if(this.activeOffensePlay.option==='return')this.returnExchangeAt=this.totalTime+.4;}
        else this.transferState='BALL_CARRIER';
      }
    }

    if(this.returnExchangeAt>=0&&this.owner===this.offenseBase+3&&!this.pendingPass&&!this.passed){
      const second=this.players[this.owner],first=this.players[this.offenseBase];
      if(this.totalTime>=this.returnExchangeAt&&Math.hypot(second.position.x-first.position.x,second.position.z-first.position.z)<=this.rbExchangeRadius&&(first.position.z-this.los)*this.direction()<0){
        this.qbState=recordExchange(this.qbState,{fromId:second.id,toId:first.id,legal:true,kind:'handoff'});this.owner=this.offenseBase;this.activeQuarterbackSlot=0;this.returnExchangeAt=-1;this.handoffDone=true;this.carrierFlags=createFlagState(first.id);this.transferState='QB1_POSSESSION';if(first.team==='home')this.controlled=this.owner;
      }
    }
    if(this.aiV2&&(this.totalTime>=this.aiDecisionAt||this.aiDecisionPhase!==this.phase||this.aiDecisionOwner!==this.owner)){
      this.defensiveCoordinator.update(this.observeDefense(),true);this.aiDecisionAt=this.totalTime+this.defensiveCoordinator.decisionInterval;this.aiDecisionPhase=this.phase;this.aiDecisionOwner=this.owner;
    }
    for (let i = 0; i < 10; i++) {
      const p = this.players[i],
        input = this.aiIntents[i];
      const slotHuman=this.externalControllers?this.slotIntents.get(i):undefined;
      const humanDriven = this.externalControllers ? !!slotHuman : i === this.controlled && !this.autoPlay;
      if (humanDriven) {
        const commandHuman=slotHuman??human;
        input.move.x = commandHuman.move.x;
        input.move.z = commandHuman.move.z;
        input.sprint = commandHuman.sprint;
        input.brake = commandHuman.brake;
        input.skill = commandHuman.skill;
        input.faceTarget = undefined;
        // Pushing the left stick again cancels any active skill/action/visual and switches straight into running!
        const stickMag = Math.hypot(commandHuman.move.x, commandHuman.move.z);
        const stickActive = stickMag > 0.25;
        const wasActive=this.externalControllers?(this.slotStickActive.get(i)??false):this.prevHumanStickActive;
        const freshStickPush = stickActive && !wasActive;
        if(this.externalControllers)this.slotStickActive.set(i,stickActive);else this.prevHumanStickActive = stickActive;
        const canCancelIntoRun =
          !p.duck &&
          !(i === this.quarterback && (this.pendingPass || this.snapElapsed < this.snapReceiveSeconds));
        if (freshStickPush && canCancelIntoRun) {
          p.action = undefined;
          p.visual = undefined;
          p.attempt = undefined;
          p.recovery = 0;
          p.hardStopping = false;
          p.reverseBraking = false;
        }
        p.role = 'runner';
        p.defenseBackpedal = false;
        p.recoveryChase = false;
        p.maxSpeed = (p.team === this.possession ? SPEED.carrier : SPEED.defender) * SPEED.matchScale;
        if (p.team !== this.possession && this.activeDefensePlan.blitzers.includes(DEF_SLOT_BY_INDEX[p.slot]) && !this.passed && this.owner === this.quarterback) {
          p.role = 'rusher';
          const qb = this.players[this.quarterback];
          input.faceTarget = qb.position;
          const dx = qb.position.x - p.position.x,
            dz = qb.position.z - p.position.z,
            length = Math.hypot(dx, dz);
          if (length > 0.01 && input.move.x * dx + input.move.z * dz < -0.05 && (p.position.z - qb.position.z) * this.direction() >= 0) {
            const m = Math.hypot(input.move.x, input.move.z) * 0.22;
            input.move.x = (dx / length) * m;
            input.move.z = (dz / length) * m;
          }
        }
      } else if (this.slotIntents.has(i)) {
        const command = this.slotIntents.get(i)!;
        input.move.x=command.move.x; input.move.z=command.move.z; input.sprint=command.sprint; input.brake=command.brake; input.skill=command.skill; input.faceTarget=undefined;
      } else {
        this.ai(i, input, dt);
        if(i===this.controlled)this.guideMove?.(input);
      }

      const qb = i === this.quarterback;
      const dropTime = this.snapElapsed - this.snapReceiveSeconds;
      const dropClip = qb ? this.specs.get('qb_drop') : undefined;
      if (qb && humanDriven && !this.qbDropCancelled && dropTime < QB_DROP_SECONDS
        && Math.hypot(input.move.x, input.move.z) > QB_DROP_CANCEL_INPUT) {
        this.qbDropCancelled = true;
        if (p.visual?.kind === 'qb_drop' || p.visual?.kind === 'qb_snap') {
          // Discard only momentum owned by the automatic drop; the live command starts this tick.
          p.visual = undefined;
          p.velocity.x = p.velocity.z = p.speed = 0;
          p.lastIntentYaw = Math.atan2(input.move.x, input.move.z);
        }
      }
      const drop = dropClip && !this.qbDropCancelled && this.owner === i && !this.handoffDone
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
        p.maxSpeed=(p.maxSpeed??SPEED.carrier*SPEED.matchScale)/GAMEPLAY_V21.normalRun*GAMEPLAY_V21.skills.duck.peak;
        p.evadeUntil = this.totalTime + 0.05;
        if (p.duckClock > 2.5) p.duck = false;
      }
      const attempt = p.attempt;
      if (attempt) {
        attempt.elapsed += dt;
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
      const prevZ = p.position.z;
      const direction = this.direction();
      const legalRush = p.team !== this.possession && this.defensiveCoordinator.rules.legalRush(p.id, this.passed, this.handoffDone);
      input.rushThroughLine = legalRush && p.role === 'rusher'
        && (p.position.z - this.los) * direction > -0.32 && input.move.z * direction < -0.1;
      if (input.rushThroughLine && input.faceTarget && Math.hypot(input.move.x, input.move.z) > 0.05 && !humanDriven) {
        const length = Math.hypot(input.move.x, input.move.z);
        input.move.x /= length;
        input.move.z /= length;
      }
      const actionStepDt = p.action && p.action.kind !== 'dive' ? dt * 1.65 : dt;
      stepPlayer(p, input, actionStepDt, this.specs);
      if(this.aiV2&&p.team!==this.possession&&!legalRush){
        const boundary=this.los+this.direction()*.25;
        if((p.position.z-boundary)*this.direction()<0){p.position.z=boundary;p.velocity.z=0;}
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

      // Codex Wave 1 IFAF QB LOS lock: prevent QB from running across LOS before a legal exchange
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
        }
      }
      if (this.owner === i) {
        this.qbState = observeBallCrossing(this.qbState, p.position.z, this.los, dir);
      }
      if (p.visual) {
        const k = p.visual.kind;
        const rate =
          k === 'pass' || k === 'quick_pass' || k === 'lob_pass'
            ? 2.2
            : k === 'flag'
              ? 2.25
              : k === 'back_turn'
                ? 1.65
                : k === 'duck'
                  ? 1.75
                  : k === 'recover'
                    ? 1.0
                    : 1.45;
        p.visual.elapsed += dt * (p.visual.rate ?? rate);
        const length = this.specs.get(k)?.length ?? 1;
        if (p.duck && k === 'duck') p.visual.elapsed = Math.min(p.visual.elapsed, length * 0.53);
        else if (p.visual.elapsed >= length && !drop) p.visual = undefined;
      }
    }

    // Mild separation only; never a tackle or an automatic player flag attempt.
    for (let i = 0; i < 10; i++)
      for (let j = i + 1; j < 10; j++) {
        const a = this.players[i],
          b = this.players[j],
          dx = b.position.x - a.position.x,
          dz = b.position.z - a.position.z,
          distance = Math.hypot(dx, dz);
        if (distance > 0.001 && distance < 0.45) {
          const shift = Math.min(dt * 0.5, (0.45 - distance) * 0.25);
          a.position.x -= (dx / distance) * shift;
          a.position.z -= (dz / distance) * shift;
          b.position.x += (dx / distance) * shift;
          b.position.z += (dz / distance) * shift;
        }
      }

    if (this.pendingPass) {
      this.pendingPass.elapsed += dt;
      if (this.pendingPass.elapsed >= this.pendingPass.release) this.releasePass();
    }
    if (this.flight) this.advanceFlight(dt);
    else if(this.exchangeFlight)this.advanceExchange(dt);
    else this.updateHeldBall();

    if (this.phase === 'live' && this.owner !== null) {
      const p = this.players[this.owner],
        d = this.direction(p.team);
      if (p.speed > 4.6 && this.totalTime - this.lastSprintCue > 0.42) {
        this.lastSprintCue = this.totalTime;
        this.onAudioCue?.('sprint', this.owner);
      }
      if (p.position.z * d >= FIELD.goal) {
        this.score[p.team] += this.extra ? 1 : 6;
        this.message = this.extra ? '加分成功' : '达阵 +6';
        if (!this.extra) {
          this.onStatEvent?.({ id: `play${this.playSerial}:td`, type: 'touchdown', playerId: this.stablePlayerId(this.owner) });
          this.onAudioCue?.('touchdown', this.owner);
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
    this.onAudioCue?.('fall', playerIndex);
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
      if (Math.abs(yac) > 0.05) {
        this.onStatEvent?.({ id: `${this.activePassId}:yac`, type: 'receiving_gain', passId: this.activePassId, yards: yac });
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
    this.exchangeFlight=undefined;
    this.pendingPass = undefined;
    this.phase = 'dead';
    this.transferState='DEAD_BALL';
    this.phaseClock = 0;
    this.lastResult = reason;
    // Freeze non-diving players immediately into clean standing idle on dead ball; TD scorer celebrates!
    const scorerIdx = scored && this.owner !== null ? this.owner : -1;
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
      if (i === scorerIdx && this.specs.has('celebrate')) {
        this.visual(pl, 'celebrate');
      }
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
