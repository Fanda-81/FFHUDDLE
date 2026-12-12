import {DefensePreview} from '../render/DefensePreview';
import { InterceptionQTE } from '../defense/InterceptionQTE';
import { interceptionScale } from '../core/defense_control';
import { boundTarget, boundSlotLabel, keyLabel } from '../controllers/pc_controls';
import { bindPcSettings } from '../ui/pc_settings';
import { broadcastCamera, cameraZoomClamp, cycleCameraZoom } from './match_camera';
import { DefenseBroadcast } from './defense_broadcast';
import { receptionGrip } from '../logic/receiving';
import { getUniformScoreboardPrimary } from '../logic/uniform_colors';
import { FOAM_PIT_TIMING, isFoamPitMotion } from '../contracts/foam_pit';
import {MatchPhase} from '../core/net/protocol';
import {OnlineMatch} from './online_match';
import {AIDebugOverlay} from './ai_debug';
import {viewportWidth,viewportHeight} from './viewport';
import {MOBILE_DPR_MAX,mobileDevice,loadQuality,saveQuality} from './mobile_quality';
import {AutoMatchSeries} from '../core/auto_match_series';
import {sampleGodotPass} from '../core/passing';
import {RecordedMatchAudio} from '../ui/recorded_match_audio';
import {matchAmbience} from '../core/match_recordings';
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  Fog,
  FogExp2,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import type { PlayerIntent, Vec2 } from '../contracts';
import { MatchInput } from '../controllers/match_input';
import { DEF_SLOT_BY_INDEX, FIELD, MatchSimulation } from '../core/sim/match_simulation';
import { chargeFromHoldMs, PASS_CHARGE } from '../core/passing';
import { angleDelta } from '../core/simulation';
import { FIXED_DT as STEP } from '../core/sim/fixed_step';
import { ActorView, loadActorAsset, type ActorAsset, type BallSocketPose } from '../render/actors';
import { characterAssetManager } from '../assets/CharacterAssetManager';
import { HighlightRecorder, type RecordedBallMeta } from '../replay/HighlightRecorder';
import { HighlightActorSwapper } from '../replay/HighlightActorSwapper';
import { ImpactReplayDirector } from '../replay/ImpactReplayDirector';
import { AnimeReplayOverlay } from '../replay/AnimeReplayOverlay';
import '../tutorial/beginner_coach.css';
import { BeginnerCoachUI } from '../tutorial/BeginnerCoach';
import { OpenReceiverReplayDirector } from '../tutorial/OpenReceiverReplay';
import { loadFootball, getBallStyle, setFootballStyle, subscribeBallStyle } from '../render/football';
import {snapProgress, SNAP_RECEIVE_SECONDS, SNAP_RELEASE_SECONDS} from '../core/ball_motion';
import { disposeTree } from '../render/resources';
import { buildStreet, CHRISTMAS_FOAM_CUBE_SPEC, type StreetScene } from '../render/street';
import { SHENZHEN_CAMERA, ShenzhenBay } from '../render/shenzhen_bay';
import { MONTREAL_CAMERA, MONTREAL_SKY_CONFIG, MontrealSnowPark } from '../render/montreal_snow';
import { buildCityStadium, CITY_LIGHTING, isCityStadium } from '../render/city_stadiums';
import { createLightweightIBL, loadOutlineMode, saveOutlineMode, type OutlineMode } from '../render/gamified_pbr';
import {
  AnnouncementBus,
  chooseAiUniform,
  choosePerformancePolicy,
  createDefaultRosters,
  MatchStats,
  PlayerNames,
  ReplayCameraController,
  ReplayPlayer,
  ReplayRecorder,
  type PerformancePolicy,
  type PerformanceTier,
  type PlayerIdentity,
  type ReplayCameraInput,
  type ReplayClip,
  type ReplaySample,
  type ReplayView,
} from '../logic';
import { OFFENSE_SLOTS } from '../core/playbook';
import { registerGameServiceWorker } from '../../pwa-client';
import { captureAndShareScreenshot } from '../ui/screenshot';
import { EndzoneLightFX, EndzonePylons, FoamPitSplash, PassTrail, TouchdownCelebration, TurfDustFX, type EndzoneSide } from '../render/vfx';
import { chooseContrastFlagColor, FlagRibbonSystem, type FlagActorKinematics } from '../physics/FlagRibbonSim';
import {
  applyRosterLookChange,
  hairStylesForGender,
  loadSavedRosterLooks,
  OUTFIT_PRESETS,
  resetSavedRosterLooks,
  saveRosterLooks,
  type PlayerLook,
} from '../render/wardrobe';
import { FrameCapture, type FrameInfo } from './performance';
import { LockerRoomOverlay } from '../ui/locker_room';
import { MatchHud } from '../ui/match_hud';
import { OnboardingOverlay } from '../ui/onboarding';
import { MiniGameHub } from '../minigames/MiniGameHub';
import { getStadiumMeta, loadUiLang, saveSelectedStadium, type StadiumId } from '../ui/stadiums';
import { WorldMapOverlay } from '../ui/world_map';

interface Marker {
  id: number;
  x: number;
  y: number;
  visible: boolean;
  eligible: boolean;
  openness: number;
}

const OFF_BADGES = ['Q', 'C', 'X', 'Y', 'Z'] as const;
const SLOT_PALETTE = [
  { fill: '#16a34a', rim: '#86efac', halo: 'rgba(74, 222, 128, ' },
  { fill: '#e69500', rim: '#fde68a', halo: 'rgba(255, 209, 102, ' },
  { fill: '#0ea5e9', rim: '#a5f3fc', halo: 'rgba(103, 232, 249, ' },
  { fill: '#8b5cf6', rim: '#ddd6fe', halo: 'rgba(196, 181, 253, ' },
  { fill: '#f43f5e', rim: '#fecdd3', halo: 'rgba(253, 164, 175, ' },
] as const;

const ROUTE_COLORS = [0xffc96e, 0x8ce0ff, 0xd4a4ff, 0xff9cb8] as const;
const ROUTE_SAMPLES = 16;

interface RouteRibbon {
  mesh: Mesh;
  positions: Float32Array;
  totalIndices: number;
  hasRoute: boolean;
}

/** Creates a thick 3D ribbon + arrowhead mesh so WebGL2 routes are bold and unmistakable (no 1px line cap). */
function createRouteRibbon(color: number): RouteRibbon {
  // ROUTE_SAMPLES ribbon cross-sections (2 verts each) + 3 verts for directional arrowhead
  const vertCount = ROUTE_SAMPLES * 2 + 3;
  const positions = new Float32Array(vertCount * 3);
  const indices: number[] = [];
  for (let i = 0; i < ROUTE_SAMPLES - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const tipStart = ROUTE_SAMPLES * 2;
  indices.push(tipStart, tipStart + 1, tipStart + 2);

  const geo = new BufferGeometry();
  const attr = new BufferAttribute(positions, 3);
  attr.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', attr);
  geo.setIndex(indices);
  const mat = new MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.38,
    side: DoubleSide,
    depthWrite: false,
  });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, positions, totalIndices: indices.length, hasRoute: false };
}

function updateRouteRibbon(ribbon: RouteRibbon, poly: readonly Vec2[]): void {
  const pos = ribbon.positions;
  const sampled: Vec2[] = [];
  let pathLen = 0;
  for (let i = 1; i < poly.length; i++) pathLen += Math.hypot(poly[i].x - poly[i - 1].x, poly[i].z - poly[i - 1].z);
  ribbon.hasRoute = poly.length >= 2 && pathLen >= 0.45;
  if (ribbon.hasRoute) {
    for (let j = 0; j < ROUTE_SAMPLES; j++) {
      const u = j / (ROUTE_SAMPLES - 1);
      const idxFloat = u * (poly.length - 1);
      const a = Math.min(poly.length - 1, Math.floor(idxFloat));
      const b = Math.min(poly.length - 1, a + 1);
      const t = idxFloat - a;
      sampled.push({ x: poly[a].x + (poly[b].x - poly[a].x) * t, z: poly[a].z + (poly[b].z - poly[a].z) * t });
    }
  } else {
    const p = poly[0] ?? { x: 0, z: 0 };
    for (let j = 0; j < ROUTE_SAMPLES; j++) sampled.push(p);
  }

  const halfW = 0.14; // 28cm bold visible route ribbon!
  const y = 0.082;
  let lastDirX = 0;
  let lastDirZ = -1;

  for (let i = 0; i < ROUTE_SAMPLES; i++) {
    const cur = sampled[i];
    const prev = sampled[Math.max(0, i - 1)];
    const next = sampled[Math.min(ROUTE_SAMPLES - 1, i + 1)];
    let dx = next.x - prev.x;
    let dz = next.z - prev.z;
    const len = Math.hypot(dx, dz);
    if (len > 0.001) {
      dx /= len;
      dz /= len;
      lastDirX = dx;
      lastDirZ = dz;
    } else {
      dx = lastDirX;
      dz = lastDirZ;
    }
    const nx = -dz * halfW;
    const nz = dx * halfW;
    pos[i * 6] = cur.x - nx;
    pos[i * 6 + 1] = y;
    pos[i * 6 + 2] = cur.z - nz;
    pos[i * 6 + 3] = cur.x + nx;
    pos[i * 6 + 4] = y;
    pos[i * 6 + 5] = cur.z + nz;
  }

  // Bold directional arrowhead at route end
  const end = sampled[ROUTE_SAMPLES - 1];
  const headW = 0.38;
  const headL = 0.72;
  const base = ROUTE_SAMPLES * 6;
  const hx = -lastDirZ * headW;
  const hz = lastDirX * headW;
  pos[base] = end.x - hx;
  pos[base + 1] = y + 0.004;
  pos[base + 2] = end.z - hz;
  pos[base + 3] = end.x + hx;
  pos[base + 4] = y + 0.004;
  pos[base + 5] = end.z + hz;
  pos[base + 6] = end.x + lastDirX * headL;
  pos[base + 7] = y + 0.004;
  pos[base + 8] = end.z + lastDirZ * headL;

  (ribbon.mesh.geometry.getAttribute('position') as BufferAttribute).needsUpdate = true;
  ribbon.mesh.geometry.computeBoundingSphere();
}

export interface MatchEntryOptions {
  stadium?: StadiumId;
  destination?:'court'|'locker'|'training'|'online';
  onReturnToLobby?:()=>void;
}

export class MatchGame {
  private aiDebug=new AIDebugOverlay();
  private scene = new Scene();
  private defensePreview=new DefensePreview();
  private camera = new PerspectiveCamera(44, 1, 0.1, 520);
  private renderer: WebGLRenderer;
  private hud: MatchHud;
  private locker: LockerRoomOverlay;
  private lockerOpen = false;
  private miniGames: MiniGameHub;
  private miniGamesOpen = false;
  private worldMap: WorldMapOverlay;
  private onboarding: OnboardingOverlay;
  private allowFirstTutorial = true;
  private stadiumId: StadiumId;
  private input: MatchInput;
  private street!: StreetScene;
  private streetKind?: string;
  private shenzhenSuspended = false;
  private outlineMode: OutlineMode = loadOutlineMode();
  private ibl?: { envMap: Texture; dispose: () => void };
  private sydneyHdrIbl?: { envMap: Texture; dispose: () => void };
  private sydneyHdrLoading = false;
  private hemiLight!: HemisphereLight;
  private ambientLight!: AmbientLight;
  private sunLight!: DirectionalLight;
  private pylons = new EndzonePylons();
  private passTrail = new PassTrail();
  private tdVfx = new TouchdownCelebration();
  private endzoneFX = new EndzoneLightFX();
  private foamSplash = new FoamPitSplash();
  private readonly foamCueSerials = new Int32Array(10).fill(-1);
  private readonly flagRibbons = new FlagRibbonSystem(10);
  private readonly flagKinematics: FlagActorKinematics[] = Array.from({ length: 10 }, () => ({
    visible: true,
    socketL: new Vector3(),
    socketR: new Vector3(),
    hips: new Vector3(),
    leftUpLeg: new Vector3(),
    leftLeg: new Vector3(),
    rightUpLeg: new Vector3(),
    rightLeg: new Vector3(),
    velocity: new Vector3(),
    facingYaw: 0,
    rightHand: new Vector3(),
  }));
  private readonly flagPullHandScratch = new Vector3();
  private lastFlagColorPossession?: 'home' | 'away';
  private turfDust = new TurfDustFX();
  private lastDroppedCount = 0;
  private disposeFullscreen?: () => void;
  private perfPolicy: PerformancePolicy;
  private playerNames: PlayerNames;
  private announcementBus: AnnouncementBus;
  private matchStats: MatchStats;
  private unsubNames?: () => void;
  private settlementShown = false;
  // Wave 3 Replay Engine (bounded 10s@30Hz recorder + interpolated player + dual broadcast/cinematic cameras)
  private replayRecorder = new ReplayRecorder({ seconds: 10, sampleHz: 30, maxPlayers: 10 });
  private replayPlayer = new ReplayPlayer();
  private replayCamera = new ReplayCameraController({ sideline: 1, transitionSeconds: 0.65 });
  // Round 2 & 3 High-Poly Highlight Replay Foundation + Anime Impact Replay Director
  private readonly highlightRecorder = new HighlightRecorder();
  private readonly highlightSwapper: HighlightActorSwapper;
  private readonly animeOverlay: AnimeReplayOverlay;
  private readonly impactDirector: ImpactReplayDirector;
  private readonly openReplay: OpenReceiverReplayDirector;
  private readonly beginnerCoach: BeginnerCoachUI;
  private lastPassCaptureSerial = -1;
  private lastMistakeHandledSerial = -1;
  private pendingAutoOpenReplay = false;
  private lastCoachPcMode?: boolean;
  private readonly appearanceIndices: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  private lastHighlight?: { clip: ReplayClip; idToIndex: Map<string, number>; attackDirection: 1 | -1 };
  private replayActive = false;
  private savedLiveCamera?: { pos: Vector3; look: Vector3; fov: number };
  private asset?: ActorAsset;
  private actors: ActorView[] = [];
  private rosterLooks: PlayerLook[] = loadSavedRosterLooks();
  private match?: MatchSimulation;
  private online: OnlineMatch;
  private localMatch?: MatchSimulation;
  private ball?: Group;
  private losLine: Group;
  private gainLine: Group;
  private ballShadow: Mesh;
  private previous = new Float32Array(30);
  private demoTargets:HTMLElement[]=[];
  private markers: Marker[] = Array.from({ length: 5 }, (_, id) => ({ id, x: 0, y: 0, visible: false, eligible: false, openness: 0 }));
  private charging?: { id: number; startMs: number };
  private ctx: CanvasRenderingContext2D;
  private projected = new Vector3();
  private grip = new Vector3();
  private ballQuatScratch = new Quaternion();
  private readonly ballRecordMeta: RecordedBallMeta = { mode: 'FREE', actorId: -1, pose: 'NONE', twoHanded: false };
  private snapOrigin = new Vector3();
  private readonly snapGroundRotation = new Quaternion();
  private ballScratch = new Vector3();
  private readonly perfEnabled = !import.meta.env.PROD && new URLSearchParams(location.search).get("perf") === "1";
  private perfStamp=0;private perfFrames=0;
  private snapReleased=false;
  private lastGrip = new Vector3();
  private flightCorrection = new Vector3();
  private lastOwner: number | null = null;
  // Module 4 restrained diegetic & juice runtime state
  private fovBreathTimer = 0;
  private routeWipeElapsed = 99;
  private prevSimPhase: string = 'ready';
  private duckReadyFlashTimer = 0;
  private prevDuckCooldownRem = 0;
  private readonly turfProjScratch = new Vector3();
  private priorSerial = -1;
  private lastScoreTotal = 0;
  private target = new Vector3();
  private look = new Vector3();
  private currentLook = new Vector3(0, 0.5, 9);
  private readonly keyTargets = new Map<string, { index: number; serial: number; passer: number }>();
  private chargingKeyboard = false;
  private cameraFocus = 17;
  private cameraFocusX = 0;

  private savedZoom(): number {
    try {
      const saved = localStorage.getItem('ff.camera.zoom');
      const zoom = saved === null ? 1 : Number(saved);
      return Number.isFinite(zoom) ? cameraZoomClamp(zoom) : 1;
    } catch { return 1; }
  }

  private setZoom(value: number): void {
    this.cameraZoomTarget = cameraZoomClamp(value);
    try { localStorage.setItem('ff.camera.zoom', String(this.cameraZoomTarget)); } catch { /* storage unavailable */ }
    const button = this.hud.canvas.parentElement?.querySelector<HTMLButtonElement>('#camera-zoom-quick');
    if (button) button.title = `镜头缩放 ${Math.round(this.cameraZoomTarget * 100)}%`;
  }

  private readonly interceptionQte: InterceptionQTE;
  private bulletTimeScale?: number;
  private readonly interceptionProjection = new Vector3();

  private showInterception(match: MatchSimulation): void {
    const prompt = match.interceptionPrompt, flight = match.flight;
    const feedback = match.interceptionFeedback;
    const point = prompt?.point ?? feedback?.point;
    if (point) {
      const projected = this.interceptionProjection.set(point.x, point.y, point.z).project(this.camera);
      const x = Math.max(47, Math.min(viewportWidth() - 47, (projected.x * .5 + .5) * viewportWidth()));
      const y = Math.max(56, Math.min(viewportHeight() - 47, (.5 - projected.y * .5) * viewportHeight()));
      if (prompt && flight) {
        const key = this.input.isPcMode
          ? (this.input.bindings.action === 'Space' ? 'SPACE' : keyLabel(this.input.bindings.action)) : '';
        this.interceptionQte.show(prompt, flight.elapsed + this.accumulator, x, y, key);
        return;
      }
      if (feedback && Number.isFinite(x + y)) this.interceptionQte.showResult(feedback, x, y);
    }
    this.interceptionQte.hide();
  }

  private cameraZoom = this.savedZoom();
  private cameraZoomTarget = this.cameraZoom;
  private brightness = 1.0;
  private nightMode = false;
  private baseExposure = 1.08;
  private pinchStartDist = 0;
  private pinchStartZoom = 1.0;
  private cameraAzimuth = 0;
  private cameraOrbitFrom = 0;
  private cameraOrbitTo = 0;
  private cameraOrbitT = 1;
  private cameraInitialized = false;
  private readonly defenseBroadcast = new DefenseBroadcast();
  private readonly interceptionWave = new Mesh(new RingGeometry(.8, 1, 32),
    new MeshBasicMaterial({ color: 0x22ff88, transparent: true, depthWrite: false, fog: false }));
  private interceptionWaveId?: number;
  private interceptionWaveAge = 0;

  private updateInterceptionWave(match: MatchSimulation, seconds: number, visible: boolean): void {
    const opportunity = match.interceptionOpportunity;
    const wave = this.interceptionWave;
    wave.visible = false;
    if (!opportunity || !visible) return;
    if (this.interceptionWaveId !== opportunity.id) {
      this.interceptionWaveId = opportunity.id;
      this.interceptionWaveAge = 0;
      wave.rotation.x = -Math.PI / 2;
      if (!wave.parent) this.scene.add(wave);
    }
    this.interceptionWaveAge += seconds;
    const progress = this.interceptionWaveAge / .46;
    if (progress >= 1) return;
    const { x, z } = this.actors[opportunity.defender].root.position;
    wave.position.set(x, .055, z);
    wave.scale.setScalar(.55 + progress * 2.2);
    wave.material.opacity = .92 * (1 - progress);
    wave.visible = true;
  }
  private lastPossession: 'home' | 'away' = 'home';
  private possessionGlide = 0;
  private rusherCamBlend = 0;
  private queuedSnap = false;
  private intent: PlayerIntent = { move: { x: 0, z: 0 }, sprint: true };
  private abort = new AbortController();
  private frame = 0;
  private last = 0;
  private accumulator = 0;
  private ready = false;
  private disposed = false;
  private series=new AutoMatchSeries();
  private awayKit?:number;
  private seriesRoundHalf=90;
  private recordedAudio=new RecordedMatchAudio();
  private audioPlaySerial=-1;
  private audioOpening=true;
  private unsubscribeBallStyle = subscribeBallStyle(id=>{if(this.ball)setFootballStyle(this.ball,id);});
  private dpr = loadQuality();
  private uiTime = 0;
  private portrait = false;
  private routes: RouteRibbon[] = [];
  private capture = new FrameCapture();
  private capturePending = 0;
  private warmup = 0;
  private poseUpdates = 0;
  private simSteps = 0;
  private frameInfo: FrameInfo = { calls: 0, triangles: 0, geometries: 0, textures: 0, actors: 10, dpr: 1, poseUpdates: 0, simSteps: 0 };

  constructor(container: HTMLElement,private readonly embedded = false,private readonly entry?:MatchEntryOptions) {
    const params = new URLSearchParams(location.search);
    if(params.has('audioAudit'))this.recordedAudio.onPlayback=(name,channel,duration)=>console.debug('MATCH_AUDIO',name,channel,duration);
    const requested = getStadiumMeta(params.get('city') ?? params.get('stadium'));
    this.stadiumId = requested.locked ? 'xmas' : requested.id;
    if(entry?.stadium)this.stadiumId=entry.stadium;
    this.hud = new MatchHud(container,embedded);
    if(embedded){
      this.demoTargets=OFF_BADGES.map(role=>{
        const marker=document.createElement('span');
        marker.dataset.liveTarget='receiver-'+role;
        marker.setAttribute('aria-hidden','true');
        marker.style.cssText='position:absolute;width:2px;height:2px;pointer-events:none;opacity:0';
        marker.hidden=true;
        container.append(marker);
        return marker;
      });
    }
    this.online = new OnlineMatch(container,()=>{
      if(!this.ready||!this.match)return false;
      this.worldMap.close();
      if(this.miniGamesOpen)this.miniGames.close();
      this.locker.close();
      this.localMatch=this.match;
      this.match=new MatchSimulation(this.localMatch.specs);
      this.match.setVenueHasFoamPit(this.stadiumId === 'xmas');
      this.hud.setAwayTeamIdentity('AWAY');
      this.resetMatchTrackers();
      this.hud.paused=false;
      this.replayActive=false;
      return true;
    },()=>{
      if(!this.localMatch)return;
      this.match=this.localMatch;
      this.localMatch=undefined;
      this.hud.setAwayTeamIdentity(this.match.autoPlay?OUTFIT_PRESETS[this.series.options.awayKit].name:'AI');
      this.hud.onReset?.();
    },()=>this.hud.onReset?.());
    this.locker = new LockerRoomOverlay(container);
    this.highlightSwapper = new HighlightActorSwapper({
      scene: this.scene,
      getAsset: () => this.asset,
      getFieldActors: () => this.actors,
      getLookForActor: (actorId) => {
        if (actorId >= 0 && actorId < 5) {
          return this.rosterLooks[this.activeRosterOffset() + actorId];
        }
        return this.actors[actorId]?.currentLook;
      },
    });
    this.animeOverlay = new AnimeReplayOverlay(container);
    const self = this;
    this.impactDirector = new ImpactReplayDirector({
      camera: this.camera,
      recorder: this.highlightRecorder,
      swapper: this.highlightSwapper,
      overlay: this.animeOverlay,
      lights: {
        get hemi() { return self.hemiLight; },
        get ambient() { return self.ambientLight; },
        get sun() { return self.sunLight; },
      },
      getActors: () => this.actors,
      getBall: () => this.ball,
      getFlagSystem: () => this.flagRibbons,
      getActorIdentity: (actorId) => {
        const stableId = this.match ? this.match.stablePlayerId(actorId) : undefined;
        let resolvedName: string | undefined;
        if (stableId) {
          try {
            resolvedName = this.playerNames.get(stableId).name;
          } catch {
            resolvedName = undefined;
          }
        }
        if (actorId >= 0 && actorId < 5) {
          const slot = this.activeRosterOffset() + actorId;
          const look = this.rosterLooks[slot] ?? this.rosterLooks[actorId];
          const name = resolvedName ?? this.playerNames.list()[slot]?.name ?? `球员 #${look?.number ?? 7}`;
          return { name, number: look?.number ?? 7 };
        }
        const look = this.actors[actorId]?.currentLook;
        const name = resolvedName ?? `对手 #${look?.number ?? 21}`;
        return { name, number: look?.number ?? 21 };
      },
      getPlaySerial: () => this.match?.playSerial ?? 0,
      isPcMode: () => (this.input?.isPcMode ?? !mobileDevice()) && !this.embedded,
      isTdCelebrationActive: () => Boolean(this.match?.tdCelebrationActive && !this.match?.tdCelebrationCompleted),
      hasFoamPit: () => this.stadiumId === 'xmas',
      restoreCameraViewOffset: () => this.updateCameraFov(),
      onReplayStateChange: (active) => {
        if (!active && this.match) {
          this.accumulator = 0;
          for (let i = 0; i < this.actors.length; i++) {
            const p = this.match.players[i];
            if (p) this.actors[i]?.update(p, 0);
          }
          this.budget();
          this.hud.canvas.focus({ preventScroll: true });
        }
      },
    });
    this.animeOverlay.onSkip = () => this.impactDirector.skip();
    this.openReplay = new OpenReceiverReplayDirector({
      container,
      camera: this.camera,
      recorder: this.highlightRecorder,
      getActors: () => this.actors,
      getBall: () => this.ball,
      getFlagSystem: () => this.flagRibbons,
      isPcMode: () => (this.input?.isPcMode ?? !mobileDevice()) && !this.embedded,
      restoreCameraViewOffset: () => this.updateCameraFov(),
      onStateChange: (active) => {
        if (!active && this.match) {
          this.accumulator = 0;
          for (let i = 0; i < this.actors.length; i++) {
            const p = this.match.players[i];
            if (p) this.actors[i]?.update(p, 0);
          }
          this.budget();
          this.hud.canvas.focus({ preventScroll: true });
        }
      },
    });
    this.beginnerCoach = new BeginnerCoachUI({
      container,
      getHelpButton: () => this.hud.getHelpButton(),
      isPcMode: () => (this.input?.isPcMode ?? !mobileDevice()) && !this.embedded,
      getControlKeys: () => this.input?.bindings,
      onSettingsChange: (next) => {
        this.hud.setBeginnerSettings(next);
      },
      onRequestOpenReplay: () => {
        if (this.impactDirector.isActive) this.impactDirector.skip();
        this.openReplay.startLastPassReplay();
      },
    });
    this.hud.setBeginnerSettings(this.beginnerCoach.currentSettings);
    this.beginnerCoach.setSuppressed(embedded);
    this.miniGames = new MiniGameHub(container, {
      onClose: () => {
        this.miniGamesOpen = false;
        this.hud.paused = false;
        this.hud.canvas.focus({ preventScroll: true });
      },
      getActorAsset: () => this.asset,
      getPlayerLook: () => this.rosterLooks[2] ?? this.rosterLooks[0],
      getQbLook: () => this.rosterLooks[0],
      getPlayerName: () => this.playerNames?.list()[2]?.name ?? '你 (YOU)',
    });
    this.worldMap = new WorldMapOverlay(container, this.stadiumId, loadUiLang());
    this.onboarding = new OnboardingOverlay(container);
    this.allowFirstTutorial = !embedded && (!entry?.destination||entry.destination==='court') && !params.has('capture') && !params.has('noTutorial') && params.get('quickplay') !== '1';
    this.onboarding.onComplete = () => {
      this.hud.paused = false;
      this.hud.canvas.focus({ preventScroll: true });
    };
    const skipMap = embedded || !!entry || params.get('quickplay') === '1' || params.has('skipMap') || params.has('side') || params.has('capture');
    if (skipMap) {
      this.worldMap.close();
      if (this.allowFirstTutorial && OnboardingOverlay.shouldShowOnFirstVisit()) {
        this.hud.paused = true;
        this.onboarding.open(0);
      }
    } else {
      this.hud.paused = true;
    }
    this.input = new MatchInput(this.hud.left, this.hud.right, this.hud.canvas, embedded);
    const controls = this.hud.canvas.parentElement!;
    const modeButton = controls.querySelector<HTMLButtonElement>('#pc-mode-quick')!;
    const cameraButton = controls.querySelector<HTMLButtonElement>('#camera-zoom-quick')!;
    modeButton.hidden = this.input.touchOnly;
    cameraButton.hidden = embedded;
    const syncControls = () => {
      this.hud.controlKeys = this.input.bindings;
      this.beginnerCoach.refreshControlText();
      controls.querySelector<HTMLElement>('#pc-key-hint')?.removeAttribute('data-mode');
      modeButton.setAttribute('aria-pressed', String(this.input.isPcMode));
      modeButton.title = this.input.isPcMode ? '全键盘 · 点击切为虚拟摇杆' : '虚拟摇杆 · 点击切为全键盘';
    };
    syncControls();
    this.input.onSkillsChanged = syncControls;
    this.hud.bindControlSettings = (host, signal) => bindPcSettings(host, this.input, signal);
    try { this.hud.defenseAutoPilot = localStorage.getItem('ff.defense.ai') === '1'; } catch { /* storage unavailable */ }
    this.hud.onDefenseAutoPilot = (enabled) => {
      if (this.match) this.match.defenseAutoPilot = enabled;
      this.input.reset();
      try { localStorage.setItem('ff.defense.ai', enabled ? '1' : '0'); } catch { /* storage unavailable */ }
    };
    this.input.onCameraCycle = () => this.setZoom(cycleCameraZoom(this.cameraZoomTarget));
    cameraButton.addEventListener('click', () => this.input.onCameraCycle?.(), { signal: this.abort.signal });
    modeButton.addEventListener('click', () => this.input.configure(this.input.bindings, !this.input.isPcMode), { signal: this.abort.signal });
    this.setZoom(this.cameraZoomTarget);
    this.interceptionQte = new InterceptionQTE(controls, (id) => {
      if (this.hud.paused || this.portrait || this.online.team || this.embedded) return;
      if (this.match?.respondToInterception(id, this.accumulator)) this.interceptionQte.hide();
    });
    // Desktop mouse wheel + mobile 2-finger pinch gentle tactical zoom (clamped so outer ground edges never appear!)
    const zoomEl = this.hud.canvas;
    zoomEl.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (this.hud.paused) return;
        e.preventDefault();
        const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 180 : 1);
        this.setZoom(this.cameraZoomTarget + pixels * .0017);
      },
      { passive: false, signal: this.abort.signal },
    );
    const touchDist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    zoomEl.addEventListener(
      'touchstart',
      (e: TouchEvent) => {
        if (e.touches.length === 2) {
          this.pinchStartDist = Math.max(10, touchDist(e.touches));
          this.pinchStartZoom = this.cameraZoomTarget;
        }
      },
      { passive: true, signal: this.abort.signal },
    );
    zoomEl.addEventListener(
      'touchmove',
      (e: TouchEvent) => {
        if (e.touches.length === 2 && this.pinchStartDist > 0) {
          e.preventDefault();
          const cur = Math.max(10, touchDist(e.touches));
          this.setZoom(this.pinchStartZoom - Math.log(cur / this.pinchStartDist) * .65);
        }
      },
      { passive: false, signal: this.abort.signal },
    );
    zoomEl.addEventListener(
      'touchend',
      (e: TouchEvent) => {
        if (e.touches.length < 2) this.pinchStartDist = 0;
      },
      { passive: true, signal: this.abort.signal },
    );
    this.ctx = this.hud.overlay.getContext('2d')!;
    // preserveDrawingBuffer ensures WebGL Canvas screenshots are always crisp & non-blank across desktop/mobile GPUs
    try {
      this.renderer = new WebGLRenderer({
        canvas: this.hud.canvas,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      this.renderer = new WebGLRenderer({
        canvas: this.hud.canvas,
        antialias: false,
        preserveDrawingBuffer: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      });
    }
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.info.autoReset = false;

    // Gamified PBR Skill: Lightweight PMREM IBL environment reflection (baked once!)
    // Collect DeviceHints & apply Codex's tiered mobile performance policy (preserves field + player highest quality!)
    const tierParam = params.get('tier') as PerformanceTier | null;
    const validOverride = tierParam && ['mobile-low', 'mobile-mid', 'desktop'].includes(tierParam) ? tierParam : undefined;
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
    this.perfPolicy = choosePerformancePolicy(
      {
        userAgent: nav?.userAgent,
        platform: nav?.platform,
        maxTouchPoints: nav?.maxTouchPoints,
        pointerCoarse: typeof matchMedia !== 'undefined' ? matchMedia('(pointer:coarse)').matches : false,
        memoryGB: nav?.deviceMemory,
        logicalCores: nav?.hardwareConcurrency,
      },
      validOverride,
    );
    if(mobileDevice()){try{if(!localStorage.getItem('ff_huddle_scene_outline_v1'))this.outlineMode='off';}catch{this.outlineMode='off';}}
    this.hud.canvas.dataset.tier = this.perfPolicy.tier;

    // Session-only PlayerNames (all 20 persistent Wave 1 IDs; NEVER persisted to localStorage!)
    this.playerNames = this.createSessionPlayerNames();
    this.announcementBus = new AnnouncementBus(this.playerNames);
    this.matchStats = new MatchStats(this.playerNames, this.announcementBus);
    this.unsubNames = this.playerNames.subscribe((p) => {
      this.hud.refreshAnnouncementName(p.id, p.name);
    });

    this.scene.background = new Color('#9bd6fa');
    this.scene.fog = new Fog('#f5d7c4', 112, 235);
    this.hemiLight = new HemisphereLight(0xfff4e0, 0x6a4e90, 1.42);
    this.ambientLight = new AmbientLight(0xffe4cc, 0.34);
    this.scene.add(this.hemiLight, this.ambientLight);
    const sun = new DirectionalLight(0xffe6bc, 2.68);
    this.sunLight = sun;
    sun.position.set(-26, 29, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(mobileDevice()?512:1024, mobileDevice()?512:1024);
    Object.assign(sun.shadow.camera, { left: -42, right: 42, top: 54, bottom: -54 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    this.hud.setOutlineMode(this.outlineMode);
    this.scene.add(sun, this.pylons.root, this.passTrail.root, this.tdVfx.root, this.endzoneFX.root, this.foamSplash.root, this.flagRibbons.mesh, this.turfDust.root);
    this.applyStadium(this.stadiumId);

    // PWA mobile auto-fullscreen on first trusted gesture & service worker registration
    // Fullscreen is handled by explicit controls / Enter Court only.
    if (!embedded && !import.meta.env.DEV && typeof location !== 'undefined' && typeof navigator !== 'undefined') {
      const base = new URL('./', location.href).href;
      void registerGameServiceWorker(base, navigator).catch(() => {});
    }

    // Bold double-layered LOS & First-Down lines (ink outer trim + glowing core so clearly legible from broadcast camera!)
    const boldLine = (coreColor: number, coreWidth: number, borderWidth: number) => {
      const g = new Group();
      const border = new Mesh(
        new PlaneGeometry(FIELD.halfWidth * 2, borderWidth),
        new MeshBasicMaterial({ color: 0x160e26, transparent: true, opacity: 0.72, depthWrite: false }),
      );
      border.rotation.x = -Math.PI / 2;
      border.position.y = 0.064;
      const core = new Mesh(
        new PlaneGeometry(FIELD.halfWidth * 2, coreWidth),
        new MeshBasicMaterial({ color: coreColor, transparent: true, opacity: 0.96, depthWrite: false }),
      );
      core.rotation.x = -Math.PI / 2;
      core.position.y = 0.069;
      g.add(border, core);
      this.scene.add(g);
      return g;
    };
    this.losLine = boldLine(0x2ce0ff, 0.36, 0.54);
    this.gainLine = boldLine(0xffe44d, 0.32, 0.48);

    this.ballShadow = new Mesh(
      new CircleGeometry(0.28, 16),
      new MeshBasicMaterial({ color: 0x291a4d, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.072;
    this.ballShadow.visible = false;
    this.scene.add(this.ballShadow);

    // Module 4.4: 5 restrained holographic PRE_SNAP Route Ribbons (all 5 offensive slots, honors mirror + 0.45s snap wipe)
    const fiveColors = [0xf8fafc, ...ROUTE_COLORS];
    for (let i = 0; i < 5; i++) {
      const ribbon = createRouteRibbon(fiveColors[i % fiveColors.length]);
      this.routes.push(ribbon);
      this.scene.add(ribbon.mesh);
    }

    this.camera.position.set(0, 21, 43);
    this.camera.lookAt(0, 0, 9);
    if (params.has('capture')) this.capturePending = Math.max(5, Math.min(60, Number(params.get('capture')) || 10));
    if (params.get('dpr')) this.dpr = Math.max(0.75, Math.min(2, Number(params.get('dpr')) || 1));

    const signal = this.abort.signal;
    window.addEventListener("pointerdown",()=>this.recordedAudio.unlock(),{signal});
    window.addEventListener("keydown",()=>this.recordedAudio.unlock(),{signal});
    window.addEventListener('resize', () => this.resize(), { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if(document.hidden)this.recordedAudio.setPaused(true);
        this.input.reset();
        this.charging = undefined;
        this.accumulator = 0;
        this.last = 0;
        this.capture.cancel();
      },
      { signal },
    );

    this.hud.onPause = () => {
      this.recordedAudio.setPaused(true);
      this.input.reset();
      this.charging = undefined;
      this.accumulator = 0;
      this.capture.cancel();
    };
    this.hud.onCapture = () => {
      this.capturePending = 30;
      this.warmup = 0;
    };
    this.hud.onQuality = (v) => {
      this.dpr = v;
      saveQuality(v);
      this.resize();
      this.budget();
    };
    this.hud.onStars = (v) => {
      if (this.match) for (const p of this.match.players) if (p.team === 'home') p.stars = v;
    };
    this.hud.onOffensePlay = (id, mirrored = false) => {
      if(this.online.team){this.online.choose(id);return;}
      this.match?.setOffensePlay(id, mirrored);
      if (this.match) {
        this.rebuildRouteLines(this.match);
        this.hud.update(this.match);
      }
    };
    this.hud.onSelectDefenseDrawing=(play,mirrored)=>{
      if(this.online.team){this.hud.flashToast('已保存至本机，联机仅支持预设战术');return}
      const m=this.match;
      if(!m)return;
      m.setCustomDefense(play,mirrored);
      this.hud.update(m);
      this.hud.flashToast((m.activeDefensePlan.id===play.id?'防守已应用 · ':'下一防守档 · ')+play.name);
    };
    this.hud.onDefensePlan = (id, mirrored = false) => {
      if(this.online.team){this.online.choose(id);return;}
      this.match?.setDefensePlan(id, mirrored);
      if (this.match) this.hud.update(this.match);
    };
    this.hud.onSaveCustomTactic = (tactic) => {
      if(this.online.team)return;
      this.match?.setCustomOffenseTactic(tactic);
      if (this.match) {
        this.rebuildRouteLines(this.match);
        this.hud.update(this.match);
        this.hud.flashToast(`已应用自定义战术 · ${tactic.name}`);
      }
    };
    this.hud.onSelectCustomPlay = (play, mirrored = false) => {
      if (this.online.team) return;
      this.match?.setCustomOffensivePlay(play, mirrored);
      if (this.match) {
        this.rebuildRouteLines(this.match);
        this.hud.update(this.match);
        this.hud.flashToast(`已应用手绘战术 · ${play.name}${mirrored ? ' (镜像)' : ''}`);
      }
    };
    this.hud.onSfxVolume = (v) => {
      this.recordedAudio.setVolume(v);
    };
    this.hud.onOutlineMode = (mode) => {
      const effective: OutlineMode = mode;
      this.outlineMode = effective;
      saveOutlineMode(effective);
      this.hud.setOutlineMode(effective);
      this.street.setOutlineMode?.(effective);
      this.hud.canvas.dataset.outline = effective;
    };
    this.hud.onShowStats = () => {
      if (!this.match) return;
      this.hud.showSettlement(this.matchStats.snapshot(), this.match.score, this.match.phase === 'over');
    };
    this.hud.onShare = (isFinal) => {
      void this.handleShareScreenshot(isFinal);
    };
    this.hud.onEnterReplay = () => this.enterReplay();
    this.hud.onReplayToggle = () => {
      if (!this.replayActive) return;
      if (this.replayPlayer.state.playing) this.replayPlayer.pause();
      else {
        if (this.replayPlayer.state.progress >= 0.999) this.replayPlayer.replay();
        else this.replayPlayer.play();
      }
      this.hud.updateReplayBar(this.replayPlayer.state, this.replayCamera.selectedView);
    };
    this.hud.onReplayRestart = () => {
      if (!this.replayActive) return;
      this.replayPlayer.replay();
      const frame = this.replayPlayer.sample();
      this.replayCamera.reset(this.buildReplayCameraInput(frame));
      this.hud.updateReplayBar(this.replayPlayer.state, this.replayCamera.selectedView);
    };
    this.hud.onReplaySpeed = () => {
      if (!this.replayActive) return;
      const next = this.replayPlayer.state.speed < 0.75 ? 1.0 : 0.5;
      this.replayPlayer.setSpeed(next);
      this.hud.updateReplayBar(this.replayPlayer.state, this.replayCamera.selectedView);
    };
    this.hud.onReplayCamera = (view: ReplayView) => {
      if (!this.replayActive) return;
      this.replayCamera.switchView(view);
      this.hud.updateReplayBar(this.replayPlayer.state, this.replayCamera.selectedView);
    };
    this.hud.onReplaySeek = (progress: number) => {
      if (!this.replayActive) return;
      this.replayPlayer.pause();
      const frame = this.replayPlayer.seekProgress(progress);
      this.applyReplayFrame(frame);
      this.replayCamera.reset(this.buildReplayCameraInput(frame));
      this.hud.updateReplayBar(this.replayPlayer.state, this.replayCamera.selectedView);
    };
    this.hud.onExitReplay = () => this.exitReplay();
    this.hud.onAutoSetup=options=>{
      if(this.online.team)return;
      this.series.configure(options);
      this.hud.setAutoOptions(options);
      if(options.mode==='off'){this.match?.setAutoPlay(false);return;}
      this.startSeriesRound();
    };
    this.hud.onAutoPlay = (enabled) => {
      if(this.online.team)return;
      this.match?.setAutoPlay(enabled);
      if (this.match) {
        this.rebuildRouteLines(this.match);
        this.hud.update(this.match);
      }
    };
    this.hud.onOpenWorldMap = () => {
      if (this.entry?.onReturnToLobby) {
        if (this.online.team) this.online.dispose();
        this.entry.onReturnToLobby();
        return;
      }
      this.hud.paused = true;
      this.input.reset();
      this.charging = undefined;
      this.accumulator = 0;
      this.worldMap.open(this.stadiumId);
    };
    this.hud.onLangChange = (lang) => {
      this.worldMap.setLang(lang);
    };
    this.hud.onImpactReplayMode = (mode) => {
      this.impactDirector.setMode(mode);
    };
    this.hud.onToggleCoachHelp = () => {
      this.beginnerCoach.toggleFromToolbar();
    };
    this.hud.onBeginnerSettingsChange = (patch) => {
      this.beginnerCoach.updateSettings(patch);
    };
    this.hud.onBrightnessChange = (val) => {
      this.brightness = Math.max(0.7, Math.min(1.35, val));
      try {
        localStorage.setItem('ff_huddle_brightness_v1', String(this.brightness));
      } catch {
        // ignore
      }
      this.renderer.toneMappingExposure = this.baseExposure * this.brightness;
    };
    this.hud.onNightModeChange = (enabled) => {
      this.nightMode = enabled;
      try {
        localStorage.setItem('ff_huddle_night_v1', enabled ? '1' : '0');
      } catch {
        // ignore
      }
      this.applyStadium(this.stadiumId);
    };
    try {
      const savedB = Number(localStorage.getItem('ff_huddle_brightness_v1'));
      if (Number.isFinite(savedB) && savedB >= 0.7 && savedB <= 1.35) this.brightness = savedB;
      this.nightMode = localStorage.getItem('ff_huddle_night_v1') === '1';
      this.hud.setVisualSettings(this.brightness, this.nightMode);
    } catch {
      // ignore
    }
    this.worldMap.onSelectPreview = (id) => {
      this.applyStadium(id);
    };
    this.worldMap.onEnterStadium = (id) => {
      this.applyStadium(id);
      if (this.allowFirstTutorial && OnboardingOverlay.shouldShowOnFirstVisit()) {
        this.hud.paused = true;
        this.onboarding.open(0);
      } else {
        this.hud.paused = false;
        this.hud.canvas.focus({ preventScroll: true });
      }
    };
    this.hud.onOpenTutorial = () => {
      this.hud.paused = true;
      this.input.reset();
      this.charging = undefined;
      this.accumulator = 0;
      this.onboarding.open(0);
    };
    this.hud.onOpenMiniGames = () => {
      this.miniGamesOpen = true;
      this.hud.paused = true;
      this.recordedAudio.setPaused(true);
      this.input.reset();
      this.charging = undefined;
      this.accumulator = 0;
      this.capture.cancel();
      this.miniGames.open();
    };
    this.hud.onOpenLocker = () => {
      if (!this.asset || !this.match) return;
      this.hud.paused = true;
      this.input.reset();
      this.charging = undefined;
      this.accumulator = 0;
      this.capture.cancel();
      const offset = this.activeRosterOffset();
      const domeVenue = this.street instanceof ShenzhenBay || this.street instanceof MontrealSnowPark ? this.street : undefined;
      if (domeVenue) {
        this.shenzhenSuspended = true;
        domeVenue.suspend();
      }
      try {
        this.lockerOpen = true;
        this.locker.open(this.asset, this.rosterLooks, offset + Math.min(4, this.match.controlled));
      } catch (error) {
        this.lockerOpen = false;
        this.shenzhenSuspended = false;
        domeVenue?.resume();
        throw error;
      }
    };

    // Real-time sync from 3D Locker Room straight onto the live match pitch players!
    // Team outfit syncs across all 10 home players; hair/style/accessories/number stay independent per position!
    this.locker.onChange = (slot, look, teamOutfitChanged) => {
      const result = applyRosterLookChange(this.rosterLooks, slot, look);
      saveRosterLooks(this.rosterLooks);
      if (teamOutfitChanged || result.teamOutfitChanged) {
        this.syncActiveHomeUnit();
        this.applyAiContrastStyle();
      } else {
        const offset = this.activeRosterOffset();
        if (slot >= offset && slot < offset + 5) {
          this.syncActorSlot(slot - offset, slot);
        }
      }
      this.budget();
    };
    this.locker.getPlayerName = (slot) => {
      const id =
        slot < 5
          ? `home-O-${OFFENSE_SLOTS[slot] ?? 'QB'}`
          : `home-D-${DEF_SLOT_BY_INDEX[slot - 5] ?? 'LB'}`;
      try {
        return this.playerNames.get(id).name;
      } catch {
        return `球员 ${slot + 1}`;
      }
    };
    this.locker.onRename = (slot, name) => {
      const id =
        slot < 5
          ? `home-O-${OFFENSE_SLOTS[slot] ?? 'QB'}`
          : `home-D-${DEF_SLOT_BY_INDEX[slot - 5] ?? 'LB'}`;
      try {
        this.playerNames.rename(id, name);
      } catch {
        // Invalid/empty name rejected cleanly by PlayerNames
      }
    };
    this.locker.onResetDefaults = () => {
      this.rosterLooks = resetSavedRosterLooks();
      this.syncActiveHomeUnit();
      this.applyAiContrastStyle();
      this.budget();
      return this.rosterLooks;
    };
    this.locker.onStarsChange = () => {
      if (this.match) for (const p of this.match.players) if (p.team === 'home') p.stars = 3;
    };
    this.locker.onClose = () => {
      this.lockerOpen = false;
      this.shenzhenSuspended = false;
      if (!this.disposed && (this.street instanceof ShenzhenBay || this.street instanceof MontrealSnowPark)) this.street.resume();
      this.hud.paused = false;
      this.hud.canvas.focus({ preventScroll: true });
    };

    this.hud.onReset = () => {
      if(this.online.team)return;
      this.resetMatchTrackers();
      this.match?.restart();
      this.syncActiveHomeUnit();
      this.pylons.reset();
      this.passTrail.clear();
      this.tdVfx.clear();
      this.flagRibbons.resetAll();
      this.turfDust.clear();
      this.lastDroppedCount = 0;
      this.charging = undefined;
      this.queuedSnap = false;
      this.rusherCamBlend = 0;
      this.lastScoreTotal = 0;
      this.input.reset();
    };
    this.hud.onSide = () => {
      if(this.online.team)return;
      this.resetMatchTrackers();
      this.match?.restart('away');
      this.syncActiveHomeUnit();
      this.pylons.reset();
      this.passTrail.clear();
      this.tdVfx.clear();
      this.flagRibbons.resetAll();
      this.turfDust.clear();
      this.lastDroppedCount = 0;
      this.charging = undefined;
      this.queuedSnap = false;
      this.rusherCamBlend = 0;
      this.lastScoreTotal = 0;
      this.input.reset();
    };

    // FF Pass Charge: generous directional/zone tap matching (no need to hit exact badge!) while respecting joystick forbidden zone
    const findPassTargetAt = (x: number, y: number): number | undefined => {
      if (!this.match || this.match.possession !== (this.online.team??'home') || this.input.forbidden(x, y)) return undefined;
      const rect=this.hud.canvas.getBoundingClientRect();
      const eligible = this.markers.filter(m=>m.visible&&m.eligible).map(m=>({...m,x:m.x+rect.x,y:m.y+rect.y})).filter(m=>!this.input.forbidden(m.x,m.y));
      if (!eligible.length) return undefined;

      // 1. Direct generous proximity match (< 72px)
      let directBest: Marker | undefined;
      let directDist = 72;
      for (const m of eligible) {
        const d = Math.hypot(x - m.x, y - m.y);
        if (d < directDist) {
          directDist = d;
          directBest = m;
        }
      }
      if (directBest) return directBest.id;

      // 2. Directional cone from QB screen position + nearest-zone fallback
      const qbActor = this.actors[this.match.quarterback];
      const origin=this.hud.canvas.getBoundingClientRect();
      let qbX = origin.x+viewportWidth() * 0.5;
      let qbY = origin.y+viewportHeight() * 0.78;
      if (qbActor) {
        qbActor.headPosition(this.projected).project(this.camera);
        if (this.projected.z >= 0 && this.projected.z <= 1) {
          qbX = origin.x+(this.projected.x * 0.5 + 0.5) * viewportWidth();
          qbY = origin.y+(-this.projected.y * 0.5 + 0.5) * viewportHeight();
        }
      }
      const tx = x - qbX;
      const ty = y - qbY;
      const tLen = Math.hypot(tx, ty);
      let bestId: number | undefined;
      let bestScore = Infinity;
      for (const m of eligible) {
        const dist = Math.hypot(x - m.x, y - m.y);
        let align = 0;
        if (tLen > 24) {
          const rx = m.x - qbX;
          const ry = m.y - qbY;
          const rLen = Math.hypot(rx, ry);
          if (rLen > 12) align = (tx * rx + ty * ry) / (tLen * rLen);
        }
        if (dist <= 260 || align >= 0.72) {
          const score = dist - align * 170;
          if (score < bestScore) {
            bestScore = score;
            bestId = m.id;
          }
        }
      }
      return bestId;
    };

    this.input.canPassAt = (x, y) => {
      if (!this.match || this.hud.paused || this.portrait) return false;
      if (this.match.phase !== 'live' || this.match.possession !== (this.online.team ?? 'home')) return false;
      if (this.input.forbidden(x, y)) return false;
      const origin = this.hud.canvas.getBoundingClientRect();
      for (const m of this.markers) {
        if (!m.visible || this.input.forbidden(m.x + origin.x, m.y + origin.y)) continue;
        if (!this.online.team && !this.match.eligible(m.id)) continue;
        if (Math.hypot(x - m.x - origin.x, y - m.y - origin.y) <= 44) return true;
      }
      return false;
    };

    this.input.onPressStart = (x, y) => {
      if (!this.match || this.hud.paused || this.portrait) return;
      if (this.match.possession === (this.online.team??'home')) {
        const targetId = findPassTargetAt(x, y);
        if (targetId !== undefined) {
          this.charging = { id: targetId, startMs: performance.now() };
        }
      }
    };
    this.input.onPressCancel = () => {
      this.charging = undefined;
    };
    this.input.onReset = () => { this.keyTargets.clear(); this.chargingKeyboard = false; };
    this.input.onTap = (x, y, holdMs = 0) => {
      if (!this.match || this.hud.paused || this.portrait) return;
      const chargeTarget = this.charging;
      this.charging = undefined;
      if (chargeTarget && this.match.possession === (this.online.team??'home') && (this.online.team||this.match.eligible(chargeTarget.id))) {
        this.passInput(chargeTarget.id, chargeFromHoldMs(holdMs));
        return;
      }
      if (this.match.possession === (this.online.team??'home')) {
        const targetId = findPassTargetAt(x, y);
        if (targetId !== undefined) {
          this.passInput(targetId, chargeFromHoldMs(holdMs));
        }
        return;
      }
      if(this.online.team)return;
      // On defense, generous 56px tap radius to switch defenders
      let bestDef: Marker | undefined;
      let bestDist = 56;
      for (const m of this.markers) {
        if (m.visible && !this.input.forbidden(m.x, m.y)) {
          const d = Math.hypot(x - m.x, y - m.y);
          if (d < bestDist) {
            bestDist = d;
            bestDef = m;
          }
        }
      }
      if (bestDef) this.match.select(bestDef.id);
    };

    // PC pure-keyboard controls (all event.code bound, immune to Chinese IME, zero mouse pass)
    this.input.onTogglePlaybook = () => {
      if (this.portrait || this.lockerOpen || this.miniGamesOpen || !this.match) return;
      this.hud.togglePlaybook();
    };
    this.input.onDirectionCut = (dir) => {
      if (!this.match || this.hud.paused || this.portrait || this.online.team || this.match.phase !== 'live') return;
      this.match.requestKeyboardCut(dir);
    };
    this.input.onSpaceAction = () => {
      if (!this.match || this.hud.paused || this.portrait) return;
      if (this.online.team) {
        this.online.gesture('tap');
        return;
      }
      if (this.match.respondToInterception(undefined, this.accumulator)) {
        this.interceptionQte.hide();
        return;
      }
      if (
        this.match.phase === 'ready' &&
        this.match.possession === 'home' &&
        this.match.phaseClock < this.match.preSnapBufferSeconds
      ) {
        this.queuedSnap = true;
        return;
      }
      this.queuedSnap = false;
      this.match.requestSpaceAction();
    };
    this.input.onThrowAway = () => {
      if (!this.match || this.hud.paused || this.portrait || this.online.team) return;
      if (this.match.possession === 'home') {
        this.charging = undefined;
        this.match.requestThrowAway();
      }
    };
    this.input.onTargetKeyDown = (code) => {
      if (!this.match || this.hud.paused || this.portrait) return;
      const ownTeam = this.online.team ?? 'home';
      if (this.match.possession !== ownTeam) {
        if (this.online.team) return;
        const slot = boundTarget(code, this.input.bindings, true);
        if (slot !== undefined) this.match.select(this.match.defenseBase + slot);
        return;
      }
      const passerSlot = this.match.quarterback - this.match.offenseBase;
      const slot = boundTarget(code, this.input.bindings, false, passerSlot);
      if (slot === undefined) return;
      const targetId = this.match.offenseBase + slot;
      const eligible = this.online.team
        ? this.match.phase === 'live' && this.match.owner === this.match.controlled && targetId !== this.match.owner
        : this.match.eligible(targetId);
      if (eligible) {
        this.charging = { id: targetId, startMs: performance.now() };
        this.chargingKeyboard = true;
        this.keyTargets.set(code, { index: targetId, serial: this.match.playSerial, passer: this.match.quarterback });
      }
    };
    this.input.onTargetKeyUp = (code, holdMs) => {
      const lock = this.keyTargets.get(code);
      this.keyTargets.delete(code);
      if (!lock || !this.match) return;
      if (this.charging?.id === lock.index) this.charging = undefined;
      this.chargingKeyboard = this.keyTargets.size > 0;
      if (this.hud.paused || this.portrait || this.match.playSerial !== lock.serial ||
          this.match.quarterback !== lock.passer || this.match.possession !== (this.online.team ?? 'home')) return;
      const eligible = this.online.team
        ? this.match.phase === 'live' && this.match.owner === this.match.controlled && lock.index !== this.match.owner
        : this.match.eligible(lock.index);
      if (eligible) this.passInput(lock.index, holdMs >= 250 ? 1 : 0);
    };
    this.resize();
  }

  timeScale=1;
// @studio-start
  get demoMatch(){return this.ready?this.match:undefined;}
  setDemoDriver(enabled:boolean,move?: (intent:PlayerIntent)=>void,pass?: (target:number,charge:number)=>boolean){
    const m=this.demoMatch;
    if(!m)return;
    m.autoPlay=enabled;m.guidedSnap=enabled;
    m.guideMove=enabled?move:undefined;m.guidePass=enabled?pass:undefined;
    this.input.reset();
  }
  resetDemoInput(){this.input.reset();}
  demoRematch(){this.hud.close();this.hud.onReset();}
  demoStats(){this.hud.onShowStats();}
  demoDefense(){this.hud.close();this.hud.onSide();}
  closeDemoPanels(){this.hud.close();this.lockerOpen=false;this.locker.close();}
  demoRight(phase:'down'|'move'|'up',x:number,y:number){this.input.virtualRight(phase,x,y);}
  demoTraining(driver?:Parameters<MiniGameHub['setDemoDriver']>[0]){this.miniGames.setDemoDriver(driver);}
  demoCloseTraining(){this.miniGames.close();}
  demoNight(){this.hud.onNightModeChange(!this.nightMode);return this.nightMode;}
  get demoKitClash(){return this.rosterLooks[this.activeRosterOffset()]?.outfit===this.awayKit;}
  demoTeams(round:number){
    const home=round%OUTFIT_PRESETS.length,away=(home+1)%OUTFIT_PRESETS.length;
    for(const look of this.rosterLooks)look.outfit=home;
    this.awayKit=away;
    this.hud.setAwayTeamIdentity(OUTFIT_PRESETS[away].name);
    this.syncActiveHomeUnit();this.applyAiContrastStyle();
  }
  demoSnap(x:number,y:number){this.input.virtualSnap(x,y);}
  demoMove(intent:PlayerIntent,x:number,y:number){
    const input=this.input.virtualMove(x,y);
    const sign=this.match!.direction()<0?1:-1;
    intent.move.x=input.x*sign;intent.move.z=input.z*sign;
  }
  demoPassStart(x:number,y:number){this.input.virtualPassStart(x,y);}
  demoPassEnd(x:number,y:number,holdMs:number){this.input.virtualPassEnd(x,y,holdMs);}
  demoReceiver(index:number){
    const marker=this.markers.find(marker=>marker.id===index);
    if(marker?.visible&&marker.eligible){const r=this.hud.canvas.getBoundingClientRect();return {x:marker.x+r.x,y:marker.y+r.y};}
  }
  get demoScreenSign(){return this.match?.direction()===1?-1:1;}
  get isImpactReplayActive(): boolean {
    return this.impactDirector.isActive;
  }

  // === Trailer Studio Bridge (dev-only live.html?mode=trailer; zero overhead in normal game) ===
  private trailerCameraOverride?: { pos: [number, number, number]; look: [number, number, number]; fov?: number };
  private trailerPortraitTighten = false;
  private trailerPurify = false;
  private trailerHidePlayers = false;
  private savedTrailerHairStyles?: number[];

  getTrailerCanvas(): HTMLCanvasElement {
    return this.hud.canvas;
  }

  /** Strips all game-UI clutter (foot rings, route arrows, overhead badges, non-Xmas Santa hats) for pure cinema capture. */
  setTrailerCinemaPurify(active: boolean): void {
    this.trailerPurify = active;
    for (const a of this.actors) {
      a.setRingVisible(!active);
    }
    if (active) {
      this.ctx.clearRect(0, 0, viewportWidth(), viewportHeight());
      for (const r of this.routes) r.mesh.visible = false;
      this.stripNonXmasSantaHats();
    } else if (this.savedTrailerHairStyles) {
      for (let i = 0; i < this.rosterLooks.length; i++) {
        if (this.savedTrailerHairStyles[i] !== undefined) {
          this.rosterLooks[i].hairStyle = this.savedTrailerHairStyles[i];
        }
      }
      this.savedTrailerHairStyles = undefined;
      this.syncActiveHomeUnit();
      this.applyAiContrastStyle();
    }
  }

  private stripNonXmasSantaHats(): void {
    if (!this.trailerPurify || this.stadiumId === 'xmas') return;
    if (!this.savedTrailerHairStyles) {
      this.savedTrailerHairStyles = this.rosterLooks.map((l) => l.hairStyle);
    }
    for (const look of this.rosterLooks) {
      const styles = hairStylesForGender(look.gender);
      if (styles[look.hairStyle]?.santaHat) {
        look.hairStyle = 1; // clean athletic street hairstyle on sunny Shenzhen Bay!
      }
    }
    this.syncActiveHomeUnit();
    this.applyAiContrastStyle();
    for (const a of this.actors) {
      const cur = a.currentLook;
      if (cur && hairStylesForGender(cur.gender)[cur.hairStyle]?.santaHat) {
        a.applyLook({ ...cur, hairStyle: 1 });
      }
    }
  }

  /** Hides all field players/flags/ball cleanly during Act 5 empty-stadium aerial pull-back (zero camera clipping). */
  setTrailerHideFieldPlayers(hidden: boolean): void {
    this.trailerHidePlayers = hidden;
    if (hidden) {
      this.impactDirector.skip();
      this.hud.close();
    }
    for (const a of this.actors) a.root.visible = !hidden;
    this.flagRibbons.mesh.visible = !hidden;
    if (this.ball) this.ball.visible = !hidden;
  }

  /** Pre-warms both male & female HQ models in background before OOTD / Replay shots (zero gray flash!). */
  async trailerPrewarmHqModels(): Promise<void> {
    await Promise.allSettled([
      characterAssetManager.loadHighPolyModel('male', 'trailer-prewarm'),
      characterAssetManager.loadHighPolyModel('female', 'trailer-prewarm'),
    ]);
  }

  setTrailerQuality(ultra: boolean): void {
    this.dpr = ultra ? 2 : 1.5;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.dpr, mobileDevice() ? MOBILE_DPR_MAX : Infinity));
    this.renderer.shadowMap.enabled = true;
    this.sunLight.castShadow = true;
    for (const a of this.actors) {
      a.setShadows(true);
      a.setRimBoost(ultra ? 1.32 : 1.0);
    }
    this.resize();
  }

  setTrailerPortraitTighten(enabled: boolean): void {
    this.trailerPortraitTighten = enabled;
    this.updateCameraFov();
  }

  setTrailerCameraOverride(pose: { pos: [number, number, number]; look: [number, number, number]; fov?: number } | null): void {
    this.trailerCameraOverride = pose ?? undefined;
    if (!pose) this.updateCameraFov();
  }

  trailerSwitchStadium(id: StadiumId): void {
    if (this.stadiumId !== id) this.applyStadium(id);
    if (this.trailerPurify && id !== 'xmas') {
      this.stripNonXmasSantaHats();
    }
  }

  trailerOpenPlaybook(open: boolean): void {
    if (open) {
      this.hud.close();
      this.hud.togglePlaybook();
    } else {
      this.hud.close();
    }
  }

  /** Act 2: Deterministic 22-yard high-arc Lob with 100% forced JUMP_CATCH in Shenzhen Bay. */
  trailerStageJumpCatchPass(): void {
    const m = this.demoMatch;
    if (!m) return;
    this.closeDemoPanels();
    this.impactDirector.skip();
    m.autoPlay = true;
    m.guidedSnap = false;
    m.setOffensePlay('O04'); // Four Verticals
    m.restart('home');
    m.los = 6;
    m.firstDown = -FIELD.goal;
    m.down = 1;
    m.snap();
    // Pre-warm HQ models for smooth replay readiness
    void characterAssetManager.loadHighPolyModel('male', 'trailer-prewarm').catch(() => {});
    void characterAssetManager.loadHighPolyModel('female', 'trailer-prewarm').catch(() => {});
  }

  trailerLaunchForcedJumpPass(): boolean {
    const m = this.demoMatch;
    if (!m || m.phase !== 'live' || m.owner !== m.quarterback || m.passed) return false;
    // Pick deep WR (slot 2 = X or slot 3 = Y) and give clear 2.4m separation so jump catch lands cleanly
    const targetIdx = m.offenseBase + 2;
    const rec = m.players[targetIdx];
    const qb = m.players[m.quarterback];
    rec.position.x = -3.2;
    rec.position.z = Math.max(-FIELD.goal + 2.5, qb.position.z - 22 * FIELD.yard);
    rec.velocity.x = 0;
    rec.velocity.z = -3.4;
    for (let i = m.defenseBase; i < m.defenseBase + 5; i++) {
      const def = m.players[i];
      if (Math.hypot(def.position.x - rec.position.x, def.position.z - rec.position.z) < 2.8) {
        def.position.x += def.position.x >= rec.position.x ? 2.4 : -2.4;
      }
    }
    return m.requestPass(targetIdx, false, 0.0, true);
  }

  /** Act 3A: Deterministic Outside Jet Sweep run burst with waist flags flying. */
  trailerStageRunBurst(): void {
    const m = this.demoMatch;
    if (!m) return;
    this.closeDemoPanels();
    this.impactDirector.skip();
    m.autoPlay = true;
    m.guidedSnap = false;
    m.setOffensePlay('O10'); // Outside Jet Sweep
    m.restart('home');
    m.los = 10;
    m.down = 1;
    m.snap();
  }

  /** Act 3B: Guaranteed Diving Flag Pull triggering Round 3 Anime Impact HQ Replay + fluttering waist flag! */
  trailerStageDivingFlagReplay(): boolean {
    const m = this.demoMatch;
    if (!m || m.phase !== 'live' || m.owner === null) return false;
    this.impactDirector.setMode('all');
    this.impactDirector.resetCooldown();
    return m.trailerForceDivingFlagPull(m.defenseBase + 3); // SS diving pull
  }

  /** Act 3C: Red Zone sprint TD -> ball spike/toss turf bounce -> full 2.0s TD celebration! */
  trailerStageRedZoneTouchdown(): void {
    const m = this.demoMatch;
    if (!m) return;
    this.closeDemoPanels();
    this.impactDirector.skip();
    this.impactDirector.setMode('off'); // Keep full 2.0s TD celebration front-and-center in Act 3C
    m.autoPlay = true;
    m.guidedSnap = false;
    m.setOffensePlay('O10');
    m.restart('home');
    m.los = -FIELD.goal + 6 * FIELD.yard;
    m.firstDown = -FIELD.goal;
    m.down = 1;
    // Clear goal-line lane slightly so carrier punches cleanly across the pylon for TD + 2.0s celebration
    for (let i = m.defenseBase; i < m.defenseBase + 5; i++) {
      m.players[i].position.x = i % 2 === 0 ? -7.5 : 7.5;
    }
    m.snap();
  }

  /** Act 4A: Clean HQ Locker Room OOTD Showcase with 3-point studio runway lighting. */
  trailerShowcaseLocker(open: boolean, preset?: Partial<PlayerLook>, zoom = 1.0): void {
    if (!open) {
      this.locker.setTrailerRunwayMode(false);
      this.lockerOpen = false;
      this.locker.close();
      return;
    }
    if (!this.lockerOpen && this.asset) {
      this.hud.close();
      this.lockerOpen = true;
      this.locker.open(this.asset, this.rosterLooks, 2);
      this.locker.setTrailerRunwayMode(true);
    }
    if (preset) this.locker.showcaseLook(preset);
    this.locker.setShowcaseZoom(zoom);
  }

  /** Act 4B: Direct 3D Training Camp Footwork Drill showcase with auto cone-shuttle runner. */
  trailerOpenFootworkDrill(open: boolean): void {
    if (!open) {
      this.miniGamesOpen = false;
      this.miniGames.setDemoDriver(undefined);
      this.miniGames.close();
      this.hud.paused = false;
      return;
    }
    this.closeDemoPanels();
    this.miniGamesOpen = true;
    this.hud.paused = true;
    this.miniGames.openFootworkDrillDirect();
    // Enable assisted auto-runner inside FootworkDrillGame so cone cuts & turf dust FX fire live!
    this.miniGames.setDemoDriver(() => {});
  }

  trailerRestoreReplayMode(): void {
    this.impactDirector.setMode('all');
  }
// @studio-end
  async start(): Promise<void> {
    this.frame = requestAnimationFrame((t) => this.loop(t));
    try {
      const [asset, ball] = await Promise.all([loadActorAsset((t, pct) => this.hud.progress(t, pct), [...this.rosterLooks,{...this.rosterLooks[0],gender:'female',outfit:1}]), loadFootball()]);
      if (this.disposed) {
        characterAssetManager.disposeAll();
        disposeTree(ball);
        return;
      }
      this.asset = asset;
      this.ball = ball;
      this.hud.progress('正在布置球员阵容…',60);
      setFootballStyle(ball,getBallStyle());
      this.scene.add(ball);
      this.match = new MatchSimulation(new Map(asset.manifest.clips.map((c) => [c.name, c])));
      this.match.setVenueHasFoamPit(this.stadiumId === 'xmas');
      this.match.defenseAssist = true;
      this.match.interceptionInteraction = !this.embedded;
      this.match.defenseAutoPilot = this.hud.defenseAutoPilot;
      this.match.defaultDefenseSlot = 3; // Default defense control -> Strong Safety (SS)
      this.match.preSnapBufferSeconds = 1.0; // Mandatory +1.0s pre-snap settle wait
      this.match.onHighlightEvent = (ev) => {
        this.hud.showHighlight(ev);
        this.highlightSwapper.handleHighlightEvent(ev, ev.secondaryActorIndex);
        if (!this.online.team) {
          this.impactDirector.onHighlightEvent(ev);
          if (this.match && !this.match.autoPlay && !this.embedded && this.match.possession === 'home') {
            if (ev.type === 'sack') {
              this.beginnerCoach.triggerTopicOnce('first_sack');
            } else if (ev.type === 'pass_breakup' || ev.type === 'interception') {
              this.handlePassMistakeForCoach();
            }
          }
        }
      };
      this.match.onBallBounce = (x, z, strength) => this.turfDust.burst(x, z, strength);
      this.match.onTurfDust = (x, z, strength) => this.turfDust.burst(x, z, strength);
      const aiDifficulty=new URLSearchParams(location.search).get('aiDifficulty');
      if(aiDifficulty&&['Rookie','Pro','All-Pro','Elite'].includes(aiDifficulty))this.match.defensiveCoordinator.difficulty=aiDifficulty as import('../core/ai/coordinator').Difficulty;
      this.match.onStatEvent = (ev) => {
        try {
          this.matchStats.consume(ev);
        } catch {
          // Ignore duplicate/post-finish events defensively
        }
      };
      this.match.onRecordedCue=(cue,index)=>{
        this.recordedAudio.cue(cue,index===undefined?undefined:this.actors[index]?.gender);
      };
      this.match.onEvasionJuice = (tier) => {
        if (tier === 3) this.fovBreathTimer = 0.18;
      };
      this.match.onDiveJuice = (kind) => {
        if (kind === 'launch') {
          this.fovBreathTimer = 0.18;
        } else if (kind === 'flag_pull') {
          try {
            navigator.vibrate?.(20);
          } catch {
            // ignore unsupported vibration API
          }
        } else if (kind === 'perfect_int') {
          try {
            navigator.vibrate?.(20);
          } catch {
            // ignore
          }
        }
      };
      const sideParam = new URLSearchParams(location.search).get('side');
      if (sideParam === 'defense' || sideParam === 'away') this.match.restart('away');
      const homeOffset = this.activeRosterOffset();
      for (let i = 0; i < 10; i++) {
        if (this.disposed) return;
        const homeLook = i < 5 ? this.rosterLooks[homeOffset + i] : undefined;
        const gender = homeLook ? homeLook.gender : i === 7 || i === 9 ? 'female' : 'male';
        const a = new ActorView(asset, i < 5 ? 0x35e4ff : 0xff5a8a, i / 10, 0.0085, gender, i < 5 ? 0xd8f6ff : 0xff8c52);
        if (homeLook) a.applyLook(homeLook);
        else a.setTeam('away');
        this.actors.push(a);
        this.match.players[i].athleticGender = gender;
        this.scene.add(a.root);
        a.update(this.match.players[i], 0);
        if (i % 2 === 1) await new Promise((r) => setTimeout(r, 0));
      }
      this.applyAiContrastStyle();
      this.storePrevious();
      this.rebuildRouteLines(this.match);
      this.budget();
      this.hud.progress('正在准备开球…',90);
      await this.renderer.compileAsync(this.scene, this.camera);
      if (this.disposed) return;
      this.ready = true;
      this.hud.ready();
      this.hud.update(this.match);
      const autoParams=new URLSearchParams(location.search);
      if(!this.embedded&&autoParams.get('autoplay')==='loop'){
        this.series.configure({mode:'loop',homeKit:0,awayKit:1,rotateHome:true,rotateAway:true,halfSeconds:Number(autoParams.get('roundSeconds')??90)});
        this.hud.setAutoOptions(this.series.options);this.startSeriesRound();
      }

      if(this.entry?.destination==='locker')this.hud.onOpenLocker();
      if(this.entry?.destination==='training')this.hud.onOpenMiniGames();
      if(this.entry?.destination==='online')this.online.showLobby();

      if (new URLSearchParams(location.search).has('showSettlement')) {
        this.hud.showSettlement(this.matchStats.snapshot(), this.match.score, true);
      }

      // Dev-only Round 2 verification hooks (?testHqSwap=1 & window.__ffTestHqSwap / __ffRound2Debug)
      if (!import.meta.env.PROD) {
        const w = window as unknown as Record<string, unknown>;
        w.__ffTestHqSwap = (actorIds?: number[], seconds?: number) =>
          this.highlightSwapper.runDevSwapTest(actorIds ?? [0, 2], seconds ?? 2.0, this.highlightRecorder.getLatestFrame());
        w.__ffRestoreFieldActors = () => this.highlightSwapper.restoreFieldActors();
        w.__triggerTestReplay = (type?: string, respectMode?: boolean) =>
          this.impactDirector.triggerTestReplay(type ?? 'DIVING_FLAG_PULL', Boolean(respectMode));
        w.__skipTestReplay = () => {
          this.impactDirector.skip();
          this.openReplay.skip();
        };
        w.__triggerOpenReplayTest = () => this.openReplay.startLastPassReplay();
        w.__ffRound2Debug = () => ({
          assetStats: characterAssetManager.getStats(),
          lockerStats: this.locker.getResourceStats(),
          recorder: {
            frames: this.highlightRecorder.frameCount,
            recordedSeconds: Number(this.highlightRecorder.recordedSeconds.toFixed(2)),
          },
          swapper: {
            active: this.highlightSwapper.active,
            actorIds: this.highlightSwapper.activeActorIds,
            lastEvent: this.highlightSwapper.lastHighlightEvent,
          },
          impactReplay: {
            state: this.impactDirector.state,
            mode: this.impactDirector.currentMode,
            type: this.impactDirector.currentInfo?.type ?? null,
            usedHq: this.impactDirector.currentInfo?.usedHq ?? false,
          },
          flags: {
            count: this.flagRibbons.ribbons.length,
            triangles: this.flagRibbons.totalTriangles,
            drawCalls: this.flagRibbons.drawCallCount,
          },
          memory: { ...this.renderer.info.memory },
          render: { ...this.renderer.info.render },
        });
        if (autoParams.get('testHqSwap') === '1') {
          window.setTimeout(() => {
            if (!this.disposed && this.actors.length === 10) {
              void this.highlightSwapper.runDevSwapTest([0, 2], 2.0, this.highlightRecorder.getLatestFrame());
            }
          }, 1200);
        }
        const testReplayParam = autoParams.get('testReplay');
        if (testReplayParam) {
          const replayType = testReplayParam === '1' ? 'DIVING_FLAG_PULL' : testReplayParam;
          window.setTimeout(() => {
            if (!this.disposed && this.actors.length === 10) {
              this.impactDirector.triggerTestReplay(replayType, false);
            }
          }, 1300);
        }
      }
    } catch (e) {
      if (this.disposed) return;
      console.error(e);
      this.hud.fail('载入失败：' + String(e));
    }
  }

  private storePrevious(): void {
    if (!this.match) return;
    for (let i = 0; i < 10; i++) {
      const p = this.match.players[i];
      this.previous[i * 3] = p.position.x;
      this.previous[i * 3 + 1] = p.position.z;
      this.previous[i * 3 + 2] = p.yaw;
    }
  }

  private budget(): void {
    if (!this.match) return;
    const controlled = this.match.controlled,
      p = this.match.players[controlled],
      nearest = this.match.players
        .map((q, i) => ({ i, d: (q.position.x - p.position.x) ** 2 + (q.position.z - p.position.z) ** 2 }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 3)
        .map((v) => v.i);
    for (let i = 0; i < 10; i++) {
      this.actors[i]?.setSecondary(!mobileDevice() && this.dpr > 1 || nearest.includes(i));
      this.actors[i]?.setShadows(mobileDevice()?i === (this.match?.owner ?? controlled):i === controlled || (this.dpr > 1 && nearest.includes(i)));
      // Crisp inverted-hull black ink outlines on all 10 players at standard/high quality, nearest 3 on economy
      this.actors[i]?.setOutline(this.outlineMode !== 'off' && (!mobileDevice() || i === controlled));
    }
  }

  private resize(): void {
    this.portrait = !this.embedded && viewportHeight() > viewportWidth();
    this.capture.cancel();
    this.input?.reset();
    this.charging = undefined;
    this.accumulator = 0;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.dpr, mobileDevice() ? MOBILE_DPR_MAX : Infinity));
    this.renderer.setSize(viewportWidth(), viewportHeight(), false);
    this.camera.aspect = viewportWidth() / viewportHeight();
    this.updateCameraFov();
    this.hud.overlay.width = viewportWidth();
    this.hud.overlay.height = viewportHeight();
  }

  private updateCameraFov(): void {
    const compact = viewportHeight() <= 520;
    const verticalFov = this.streetKind === 'shenzhen'
      ? SHENZHEN_CAMERA[compact ? 'compact' : 'desktop'].fov
      : this.streetKind === 'montreal'
        ? MONTREAL_CAMERA[compact ? 'compact' : 'desktop'].fov
        : (compact ? 38 : 44);
    this.camera.fov=this.embedded&&this.camera.aspect<1
      ? Math.min(105,2*Math.atan(Math.tan(verticalFov*Math.PI/360)/this.camera.aspect)*180/Math.PI)
      : verticalFov;
    const width = viewportWidth(), height = viewportHeight();
    if (width >= height) this.camera.setViewOffset(width, height, 0, 0.10 * height, width, height);
    else this.camera.clearViewOffset();
  }

  private passInput(index:number,charge:number){
    const match=this.match;
    if(!match)return;
    if(this.online.team)this.online.pass(match.slotIndex(index),charge);
    else match.queuePass(index,charge);
  }

  private drawMarkers(): void {
    const ctx = this.ctx,
      m = this.match!;
    ctx.clearRect(0, 0, viewportWidth(), viewportHeight());
    const origin=this.hud.canvas.getBoundingClientRect();
    const compact = viewportHeight() <= 520;
    // 30% smaller strictly circular markers (constant diameter — NEVER scaled up when highlighted!)
    const r = compact ? 9.0 : 11.0;
    const nowMs = performance.now();
    const ownTeam=this.online.team??'home';
    const defending = m.possession !== ownTeam;
    const pcBadges = this.input.isPcMode && !this.embedded;

    if (this.charging && !defending) {
      const held = nowMs - this.charging.startMs;
      if (!this.online.team&&!m.eligible(this.charging.id)) {
        this.charging = undefined;
      } else if (!this.chargingKeyboard && held >= PASS_CHARGE.maxMs) {
        const targetId = this.charging.id;
        this.charging = undefined;
        this.passInput(targetId, 1.0);
      }
    }

    for (let i = 0; i < 5; i++) {
      const marker = this.markers[i];
      const index=i+(ownTeam==='away'?5:0);
      marker.id=index;
      marker.visible = false;
      const anchor=this.demoTargets[i];if(anchor)anchor.hidden=true;
      if (m.phase === 'over' || m.phase === 'dead' || (!defending && (index === m.quarterback || m.passed))) continue;
      this.actors[index].headPosition(this.projected).project(this.camera);
      if (this.projected.z < 0 || this.projected.z > 1) continue;
      marker.x = (this.projected.x * 0.5 + 0.5) * viewportWidth();
      marker.y = (-this.projected.y * 0.5 + 0.5) * viewportHeight() - (compact ? 8 : 11);
      marker.eligible = this.online.team ? !defending && m.phase==='live' && m.owner===m.controlled && index!==m.owner : m.eligible(index);
      marker.openness = marker.eligible && !this.online.team ? m.receiverOpenness(index) : 0;
      if (marker.eligible && !pcBadges) {
        marker.x = Math.max(34, Math.min(viewportWidth() - 34, marker.x));
        marker.y = Math.max(79, Math.min(viewportHeight() - 24, marker.y));
        while (marker.y > 79 && this.input.forbidden(marker.x + origin.x, marker.y + origin.y)) marker.y -= 12;
      }
      marker.visible =
        marker.x > 22 &&
        marker.x < viewportWidth() - 22 &&
        marker.y > 70 &&
        marker.y < viewportHeight() - 20 &&
        !this.input.forbidden(marker.x+origin.x, marker.y+origin.y);
      if (!marker.visible) continue;
      if(anchor&&marker.eligible){
        anchor.hidden=false;
        anchor.style.left=(marker.x-1)+'px';anchor.style.top=(marker.y-1)+'px';
      }

      const active = marker.eligible || defending;
      const isControlled = index === m.controlled && defending;
      const wideOpen = marker.eligible && marker.openness >= 0.6;
      const isCharging = this.charging?.id === index;
      const highlighted = isControlled || wideOpen || isCharging;
      const palette = SLOT_PALETTE[i];
      const passerSlot = m.quarterback - m.offenseBase;
      const label = pcBadges
        ? defending
          ? (boundSlotLabel(i, this.input.bindings, true) ?? DEF_SLOT_BY_INDEX[i])
          : (boundSlotLabel(i, this.input.bindings, false, passerSlot) ?? OFF_BADGES[i])
        : defending
          ? DEF_SLOT_BY_INDEX[i]
          : m.rbIndex === i && m.rbTask !== 'none'
            ? 'RB'
            : OFF_BADGES[i];

      ctx.save();
      // Translucent by default; raise opacity + crisp outer ring on controlled / wide-open WITHOUT scaling radius
      ctx.globalAlpha = highlighted ? 0.96 : active ? 0.56 : 0.42;

      // Subtle grounded shadow (same exact radius)
      ctx.beginPath();
      ctx.arc(marker.x + 1.2, marker.y + 1.8, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 14, 38, 0.55)';
      ctx.fill();

      // Main perfect circular disc (width === height, never oval/capsule)
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isControlled ? '#ffe44d' : palette.fill;
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#1b1230';
      ctx.stroke();

      // Highlight outer bright rim (strictly constant radius, zero scale-up animation!)
      if (highlighted) {
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, r + 1.8, 0, Math.PI * 2);
        ctx.strokeStyle = isControlled ? '#fff285' : isCharging ? '#ff7b54' : '#4af091';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, r - 2.0, 0, Math.PI * 2);
        ctx.strokeStyle = palette.rim;
        ctx.lineWidth = 1.0;
        ctx.stroke();
      }

      // Centered label compressed cleanly inside the perfect circle (handles CB1/CB2/SS/FS & keycaps)
      const fontSize =
        label.length >= 3
          ? (compact ? 6.5 : 7.8)
          : label.length === 2
            ? (compact ? 7.8 : 9.2)
            : (compact ? 9.5 : 11.5);
      ctx.font = `900 ${fontSize}px "Arial Black", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isControlled ? '#1b1230' : '#ffffff';
      ctx.fillText(label, marker.x, marker.y + 0.4, r * 1.66);
      ctx.restore();

      // Pass charge arc when holding a receiver key/badge (Lob < 250ms, Bullet >= 250ms)
      if (isCharging && this.charging) {
        const heldMs = nowMs - this.charging.startMs;
        const ratio = Math.min(1, heldMs / 250);
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, r + 3.6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.1, ratio));
        ctx.strokeStyle = heldMs >= 250 ? '#ff5b45' : '#f2ff6e';
        ctx.lineWidth = 2.8;
        ctx.stroke();
      }
    }

    // Module 4.1, 4.2, 4.4: Restrained Diegetic UI x Gameplay Micro-Cues (<=2px, opacity 0.25~0.52, hidden at rest)
    if (!(import.meta.env.DEV && this.trailerPurify)) {
      this.drawRestrainedDiegeticCues(ctx, m, origin);
    }
  }

  private projectTurfPoint(wx: number, wz: number, wy = 0.06): { x: number; y: number } | null {
    this.turfProjScratch.set(wx, wy, wz).project(this.camera);
    if (this.turfProjScratch.z < 0 || this.turfProjScratch.z > 1) return null;
    return {
      x: (this.turfProjScratch.x * 0.5 + 0.5) * viewportWidth(),
      y: (-this.turfProjScratch.y * 0.5 + 0.5) * viewportHeight(),
    };
  }

  private drawRestrainedDiegeticCues(
    ctx: CanvasRenderingContext2D,
    m: MatchSimulation,
    canvasOrigin: DOMRect,
  ): void {
    // 1) Module 4.4: PRE_SNAP 6/9-Zone Free-Roam Holographic Turf Rectangles (+ 0.45s fade on Snap)
    const zonePreSnap = m.possession === 'home' && m.phase === 'ready';
    const zoneWiping = m.possession === 'home' && m.phase === 'live' && this.routeWipeElapsed >= 0 && this.routeWipeElapsed < 0.45;
    if (zonePreSnap || zoneWiping) {
      const zones = m.getPreSnapZoneRects();
      if (zones.length > 0) {
        const fade = zoneWiping ? Math.max(0, 1 - this.routeWipeElapsed / 0.45) : 1;
        ctx.save();
        for (const zRect of zones) {
          const c0 = this.projectTurfPoint(zRect.minX, zRect.minZ, 0.05);
          const c1 = this.projectTurfPoint(zRect.maxX, zRect.minZ, 0.05);
          const c2 = this.projectTurfPoint(zRect.maxX, zRect.maxZ, 0.05);
          const c3 = this.projectTurfPoint(zRect.minX, zRect.maxZ, 0.05);
          if (!c0 || !c1 || !c2 || !c3) continue;
          ctx.beginPath();
          ctx.moveTo(c0.x, c0.y);
          ctx.lineTo(c1.x, c1.y);
          ctx.lineTo(c2.x, c2.y);
          ctx.lineTo(c3.x, c3.y);
          ctx.closePath();
          ctx.fillStyle = `rgba(56, 189, 248, ${(0.10 * fade).toFixed(3)})`;
          ctx.fill();
          ctx.strokeStyle = `rgba(125, 211, 252, ${(0.38 * fade).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 4]);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // 2) Carrier Foot-Ring Diegetic Micro-Cues (ONLY active when triggered!)
    if (m.phase === 'live' && m.owner !== null) {
      const carrier = m.players[m.owner];
      const foot = this.projectTurfPoint(carrier.position.x, carrier.position.z, 0.04);

      // Track duck 1.0s reload completion glint (0.15s subtle flash, then invisible)
      const rem = carrier.duckWalkCooldownRemaining ?? 0;
      if (this.prevDuckCooldownRem > 0.01 && rem <= 0.01 && !carrier.duck) {
        this.duckReadyFlashTimer = 0.16;
      }
      this.prevDuckCooldownRem = rem;
      if (this.duckReadyFlashTimer > 0) this.duckReadyFlashTimer = Math.max(0, this.duckReadyFlashTimer - 1 / 60);

      if (foot) {
        // 2a) Module 4.1: Duck 1.0s Reload Thin Arc around carrier's foot (<=2px, opacity <=0.50, hidden when ready)
        if (rem > 0.005 || this.duckReadyFlashTimer > 0) {
          const progress = rem > 0.005 ? Math.max(0, Math.min(1, 1 - rem / 1.0)) : 1;
          const flashAlpha = this.duckReadyFlashTimer > 0 ? (this.duckReadyFlashTimer / 0.16) * 0.50 : 0.46;
          ctx.save();
          ctx.translate(foot.x, foot.y);
          ctx.scale(1, 0.56);
          ctx.beginPath();
          ctx.arc(0, 0, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
          ctx.strokeStyle = this.duckReadyFlashTimer > 0
            ? `rgba(255, 251, 235, ${flashAlpha.toFixed(3)})`
            : `rgba(251, 191, 120, ${flashAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.stroke();
          ctx.restore();
        }

        // 2b) Module 4.2: Blocked-Lane Short Front Warning Arc (<=2px, opacity <=0.45, 0.25s flash)
        if (m.blockedLaneCueTimer > 0) {
          const env = Math.min(1, m.blockedLaneCueTimer / 0.25);
          const frontPt = this.projectTurfPoint(
            carrier.position.x + m.blockedLaneCueDir.x * 0.72,
            carrier.position.z + m.blockedLaneCueDir.z * 0.72,
            0.05,
          );
          if (frontPt) {
            const ang = Math.atan2(frontPt.y - foot.y, frontPt.x - foot.x);
            ctx.save();
            ctx.translate(foot.x, foot.y);
            ctx.scale(1, 0.56);
            ctx.beginPath();
            ctx.arc(0, 0, 20, ang - 0.58, ang + 0.58);
            ctx.strokeStyle = `rgba(249, 115, 22, ${(0.45 * env).toFixed(3)})`;
            ctx.lineWidth = 2.0;
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // 2c) Module 4.2: Open-Lane Leading Chevrons (>>>) for 0.8s after catch / INT (opacity <= 0.28, <= 2px)
      if (m.openLaneCueTimer > 0) {
        const u = 1 - m.openLaneCueTimer / 0.80;
        const env = Math.sin(Math.max(0, Math.min(1, u)) * Math.PI);
        const alpha = 0.26 * env;
        if (alpha > 0.02) {
          const dx = m.openLaneCueDir.x;
          const dz = m.openLaneCueDir.z;
          const px = -dz;
          const pz = dx;
          ctx.save();
          ctx.strokeStyle = `rgba(226, 255, 238, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (let k = 0; k < 3; k++) {
            const dist = 1.15 + k * 0.92 + u * 0.75;
            const cx = carrier.position.x + dx * dist;
            const cz = carrier.position.z + dz * dist;
            const tip = this.projectTurfPoint(cx + dx * 0.36, cz + dz * 0.36, 0.05);
            const left = this.projectTurfPoint(cx - dx * 0.14 + px * 0.42, cz - dz * 0.14 + pz * 0.42, 0.05);
            const right = this.projectTurfPoint(cx - dx * 0.14 - px * 0.42, cz - dz * 0.14 - pz * 0.42, 0.05);
            if (!tip || !left || !right) continue;
            ctx.beginPath();
            ctx.moveTo(left.x, left.y);
            ctx.lineTo(tip.x, tip.y);
            ctx.lineTo(right.x, right.y);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 3) Module 4.1: Right-Stick 3-Tier Micro-Notches (ONLY while finger drags right stick; fades immediately on release!)
    const drag = this.input.getLiveRightStickDrag();
    if (drag.active && drag.ratio >= 0.14) {
      const stickRect = this.hud.right.getBoundingClientRect();
      if (stickRect.width > 0) {
        const cx = stickRect.left + stickRect.width / 2 - canvasOrigin.left;
        const cy = stickRect.top + stickRect.height / 2 - canvasOrigin.top;
        const rimR = stickRect.width / 2 + 5;
        const tierColors: readonly string[] = [
          'rgba(125, 211, 252, 0.48)', // Tier 1: Hip Swivel (cyan-white)
          'rgba(251, 146, 60, 0.50)',  // Tier 2: Side Hop (soft orange)
          'rgba(253, 224, 71, 0.52)',  // Tier 3: Double Cut (warm gold)
        ];
        const segSpan = 0.24;
        const gap = 0.07;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineWidth = 1.8;
        for (let t = 1; t <= 3; t++) {
          const offset = (t - 2) * (segSpan + gap);
          const a0 = drag.angle + offset - segSpan / 2;
          const a1 = drag.angle + offset + segSpan / 2;
          const lit = drag.tier >= t;
          ctx.beginPath();
          ctx.arc(cx, cy, rimR + (t - 1) * 3.0, a0, a1);
          ctx.strokeStyle = lit ? tierColors[t - 1] : 'rgba(255, 255, 255, 0.18)';
          ctx.stroke();
        }
        // Subtle matching directional tick at carrier's feet when tier >= 1
        if (drag.tier >= 1 && m.owner !== null) {
          const carrier = m.players[m.owner];
          const foot = this.projectTurfPoint(carrier.position.x, carrier.position.z, 0.04);
          if (foot) {
            ctx.translate(foot.x, foot.y);
            ctx.scale(1, 0.56);
            ctx.beginPath();
            ctx.arc(0, 0, 21, drag.angle - 0.34, drag.angle + 0.34);
            ctx.strokeStyle = tierColors[drag.tier - 1];
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
  }

  private startSeriesRound():void{
    if(!this.match)return;
    const next=this.series.nextRound(OUTFIT_PRESETS.length);
    this.resetMatchTrackers();this.recordedAudio.reset();this.audioPlaySerial=-1;
    for(const look of this.rosterLooks)look.outfit=next.homeKit;
    this.awayKit=next.awayKit;this.seriesRoundHalf=next.halfSeconds;
    this.hud.setAwayTeamIdentity(OUTFIT_PRESETS[next.awayKit].name);
    this.match.halfSeconds=this.seriesRoundHalf;this.match.restart();
    this.match.setAutoPlay(true);this.syncActiveHomeUnit();this.applyAiContrastStyle();
    this.input.reset();this.charging=undefined;this.accumulator=0;this.lastOwner=null;
    this.passTrail.clear();this.pylons.reset();this.tdVfx.clear();this.flagRibbons.resetAll();this.turfDust.clear();this.lastDroppedCount=0;this.queuedSnap=false;this.rusherCamBlend=0;
    if (this.street instanceof ShenzhenBay || this.street instanceof MontrealSnowPark) this.street.resetPylons();
    this.lastScoreTotal=0;
    this.storePrevious();this.rebuildRouteLines(this.match);
    this.match.message='第 '+next.round+' 场 · '+OUTFIT_PRESETS[next.homeKit].name+' VS '+OUTFIT_PRESETS[next.awayKit].name;
  }

  private activeRosterOffset(): number {
    return this.match?.possession === 'away' ? 5 : 0;
  }

  private syncActiveHomeUnit(): void {
    const offset = this.activeRosterOffset();
    for (let i = 0; i < 5; i++) {
      this.syncActorSlot(i, offset + i);
    }
  }

  private syncActorSlot(actorIndex: number, lookSlot = this.activeRosterOffset() + actorIndex): void {
    const look = this.rosterLooks[lookSlot];
    const current = this.actors[actorIndex];
    if (!look || !current || !this.asset) return;
    if (this.match) this.match.players[actorIndex].athleticGender = look.gender;
    if (current.gender !== look.gender) {
      this.scene.remove(current.root);
      current.dispose();
      const next = new ActorView(this.asset, 0x35e4ff, actorIndex / 10, 0.0085, look.gender, 0xd8f6ff);
      next.applyLook(look);
      this.actors[actorIndex] = next;
      this.scene.add(next.root);
      if (this.match) next.update(this.match.players[actorIndex], 0);
    } else {
      current.applyLook(look);
    }
  }

  /** Syncs high-contrast offense (yellow/orange) & defense (cyan/white) flag colors against active uniforms. */
  private syncFlagTeamColors(): void {
    const homeOutfit = OUTFIT_PRESETS[this.rosterLooks[0]?.outfit ?? 0] ?? OUTFIT_PRESETS[0];
    const awayOutfit = this.awayKit !== undefined ? OUTFIT_PRESETS[this.awayKit] : undefined;
    const aiFallback = chooseAiUniform({ primary: homeOutfit.jerseyBg, secondary: homeOutfit.accent });
    const homeJersey = homeOutfit.jerseyBg;
    const homePants = homeOutfit.pants ?? '#111827';
    const awayJersey = awayOutfit?.jerseyBg ?? aiFallback.primary;
    const awayPants = awayOutfit?.pants ?? '#1f2937';
    const homeOnOffense = (this.match?.possession ?? 'home') === 'home';
    this.lastFlagColorPossession = homeOnOffense ? 'home' : 'away';
    if (homeOnOffense) {
      const offColor = chooseContrastFlagColor('offense', homeJersey, homePants);
      const defColor = chooseContrastFlagColor('defense', awayJersey, awayPants, offColor);
      this.flagRibbons.setTeamColors(offColor, defColor);
    } else {
      const offColor = chooseContrastFlagColor('offense', awayJersey, awayPants);
      const defColor = chooseContrastFlagColor('defense', homeJersey, homePants, offColor);
      this.flagRibbons.setTeamColors(defColor, offColor);
    }
  }

  /** Applies Codex's contrast-checked AI uniform + greyish semi-transparent ghost look on players 5..9. */
  private applyAiContrastStyle(): void {
    const homeOutfit = OUTFIT_PRESETS[this.rosterLooks[0]?.outfit ?? 0] ?? OUTFIT_PRESETS[0];
    this.hud.setHomeTeamIdentity(homeOutfit.id);
    const homePrimary = getUniformScoreboardPrimary(homeOutfit);
    if(this.awayKit!==undefined){
      const awayOutfit = OUTFIT_PRESETS[this.awayKit] ?? OUTFIT_PRESETS[1];
      for(let i=5;i<10;i++)this.actors[i]?.applyLook({...this.rosterLooks[i-5],gender:this.actors[i].gender,outfit:this.awayKit,number:10+(i-5)*7});
      this.hud.setTeamScoreboardColors(homePrimary, getUniformScoreboardPrimary(awayOutfit));
      this.syncFlagTeamColors();
      return;
    }
    const aiColors = chooseAiUniform({ primary: homeOutfit.jerseyBg, secondary: homeOutfit.accent });
    for (let i = 5; i < 10; i++) {
      this.actors[i]?.setAiGhostStyle(aiColors.primary, aiColors.secondary);
    }
    this.hud.setTeamScoreboardColors(homePrimary, aiColors.primary);
    this.syncFlagTeamColors();
  }

  private rebuildRouteLines(m: MatchSimulation): void {
    for (let slot = 0; slot < Math.min(5, this.routes.length); slot++) {
      updateRouteRibbon(this.routes[slot], m.routeWaypoints(slot));
      this.routes[slot].mesh.geometry.setDrawRange(0, this.routes[slot].totalIndices);
      (this.routes[slot].mesh.material as MeshBasicMaterial).opacity = 0.38;
    }
  }

  private updatePerf():void {
    if(import.meta.env.PROD || !this.perfEnabled)return;
    const now=performance.now();if(!this.perfStamp)this.perfStamp=now;this.perfFrames++;
    if(now-this.perfStamp<500)return;
    let bar=document.getElementById('ff-perf');if(!bar){bar=document.createElement('output');bar.id='ff-perf';bar.style.cssText='position:fixed;left:4px;top:3px;z-index:999;pointer-events:none;background:#000b;color:#bff;padding:3px;font:10px monospace';this.hud.canvas.parentElement?.append(bar);}
    const r=this.renderer.info,preview=this.locker.getResourceStats();bar.textContent=`FPS ${Math.round(this.perfFrames*1000/(now-this.perfStamp))} | DPR ${this.renderer.getPixelRatio().toFixed(2)} | calls ${r.render.calls} | tri ${r.render.triangles} | G/T ${r.memory.geometries+preview.geometries}/${r.memory.textures+preview.textures} | preview contexts ${preview.contexts}`;
    this.perfFrames=0;this.perfStamp=now;
  }
  private loop(now: number): void {
    if (this.disposed) return;
    this.frame = requestAnimationFrame((t) => this.loop(t));
    if (this.miniGamesOpen) {
      this.last = now;
      return;
    }
    const cpuStart = performance.now(),
      rawDt = this.last ? (now - this.last) / 1000 : 0;
    this.poseUpdates = 0;
    this.simSteps = 0;
    this.last = now;
    const m = this.match, online=!!this.online.team;

    // Suppress Beginner Coach & force 1.0x speed during Auto-Play, Live Studio (`embedded`), Online 1v1, or modal overlays
    const coachSuppressed = Boolean(this.embedded || online || m?.autoPlay || this.hud.paused || this.miniGamesOpen);
    this.beginnerCoach.setSuppressed(coachSuppressed);
    const curPcMode = this.input.isPcMode && !this.embedded;
    if (curPcMode !== this.lastCoachPcMode) {
      this.lastCoachPcMode = curPcMode;
      this.beginnerCoach.refreshPlatformCopy();
    }
    const gameplayTimeScale = this.beginnerCoach.effectiveGameplayTimeScale;
    const baseSpeed = this.timeScale * gameplayTimeScale;
    const qteVisible = !coachSuppressed && !this.portrait && !document.hidden && !this.replayActive
      && !this.impactDirector.isActive && !this.openReplay.isActive;
    const promptActive = qteVisible && !!m?.interceptionPrompt;
    if (!qteVisible) this.interceptionQte.hide(true);
    if (promptActive || this.bulletTimeScale !== undefined) {
      const current = this.bulletTimeScale ?? baseSpeed;
      const speed = interceptionScale(baseSpeed, current, promptActive, rawDt);
      this.bulletTimeScale = promptActive || speed !== baseSpeed ? speed : undefined;
    }
    const dt = Math.min(0.1, rawDt) * (this.bulletTimeScale ?? baseSpeed);

    if(m&&online)this.online.apply(m,now,dt);
    if(online&&(this.hud.paused||this.portrait||document.hidden))this.online.controls({move:{x:0,z:0},sprint:false});
    const active =
      this.ready &&
      m &&
      !this.hud.paused &&
      !this.portrait &&
      !document.hidden &&
      !this.replayActive &&
      !this.impactDirector.isActive &&
      !this.openReplay.isActive;

    // Task 3: Open-Receiver Overhead Tactical Replay (driven strictly by rawDt = 1.0x, zero slow-mo double scaling!)
    if (!online && this.ready && m && !this.hud.paused && !this.portrait && !document.hidden && !this.impactDirector.isActive) {
      if (
        this.pendingAutoOpenReplay &&
        m.phase === 'dead' &&
        (!m.looseBall || (m.looseBall.decorative && m.looseBall.elapsed >= 0.5)) &&
        this.openReplay.hasLastSnapshot
      ) {
        this.pendingAutoOpenReplay = false;
        this.openReplay.startLastPassReplay();
      }
      if (this.openReplay.isActive) {
        const stillOpenReplay = this.openReplay.update(Math.min(0.05, rawDt), this.ctx, viewportWidth(), viewportHeight());
        if (stillOpenReplay) {
          for (const r of this.routes) r.mesh.visible = false;
          this.interceptionWave.visible = false;
          this.interceptionQte.hide(true);
          this.losLine.visible = false;
          this.gainLine.visible = false;
          this.renderer.info.reset();
          this.renderer.render(this.scene, this.camera);
          this.updatePerf();
          return;
        }
      }
    }

    // Round 3: Anime Impact Highlight Close-Up Replay (suspends live sim & broadcast camera cleanly!)
    if (!online && this.ready && m && !this.hud.paused && !this.portrait && !document.hidden) {
      if (m.phase === 'dead' || m.phase === 'over') {
        this.impactDirector.notifyPlayEnded();
      }
      const impactOwnsFrame = this.impactDirector.update(Math.min(0.05, rawDt), m.phase);
      if (impactOwnsFrame) {
        this.ctx.clearRect(0, 0, viewportWidth(), viewportHeight());
        this.interceptionWave.visible = false;
        for (const r of this.routes) r.mesh.visible = false;
        this.interceptionQte.hide(true);
        this.losLine.visible = false;
        this.gainLine.visible = false;
        this.renderer.info.reset();
        this.renderer.render(this.scene, this.camera);
        if (!import.meta.env.PROD) {
          this.hud.canvas.dataset.render = JSON.stringify({
            calls: this.renderer.info.render.calls,
            triangles: this.renderer.info.render.triangles,
            geometries: this.renderer.info.memory.geometries,
            textures: this.renderer.info.memory.textures,
          });
          this.hud.canvas.dataset.round2 = JSON.stringify({
            assetStats: characterAssetManager.getStats(),
            recorderFrames: this.highlightRecorder.frameCount,
            recordedSeconds: Number(this.highlightRecorder.recordedSeconds.toFixed(2)),
            swapperActive: this.highlightSwapper.active,
            swapperIds: this.highlightSwapper.activeActorIds,
            impactState: this.impactDirector.state,
            impactMode: this.impactDirector.currentMode,
            impactType: this.impactDirector.currentInfo?.type ?? null,
            impactUsedHq: this.impactDirector.currentInfo?.usedHq ?? false,
          });
        }
        this.updatePerf();
        return;
      }
    }

    this.recordedAudio.setPaused(!active);
    if(m&&active){
      const opening=this.audioPlaySerial<0||m.playSerial<this.audioPlaySerial;
      if(opening){this.audioOpening=true;this.recordedAudio.reset();}
      const nextPlay=this.audioPlaySerial!==m.playSerial;
      if(m.phase!=='ready')this.audioOpening=false;
      this.recordedAudio.setAmbience(matchAmbience(m.phase,m.possession,m.extra,this.audioOpening));
      if(nextPlay){this.audioPlaySerial=m.playSerial;this.recordedAudio.cue(opening?'huddle':'ready');
        if(m.possession==='away')this.recordedAudio.cue('defense_chant');}
      this.recordedAudio.step(dt);
    }

    // Isolated Instant Replay Playback Loop (live AI, physics, stats, and scoring completely suspended!)
    if (this.replayActive && this.ready && m && !this.portrait && !document.hidden) {
      this.interceptionWave.visible = false;
      const frame = this.replayPlayer.step(dt);
      this.applyReplayFrame(frame);
      const pose = this.replayCamera.update(dt, this.buildReplayCameraInput(frame));
      this.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
      if (Math.abs(this.camera.fov - pose.fov) > 0.05) {
        this.camera.fov = pose.fov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.lookAt(pose.lookAt.x, pose.lookAt.y, pose.lookAt.z);
      this.street.setFlipped(Math.cos(Math.atan2(pose.position.x - pose.lookAt.x, pose.position.z - pose.lookAt.z)) < 0);
      this.hud.updateReplayBar(this.replayPlayer.state, this.replayCamera.selectedView);
      this.renderer.info.reset();
      this.renderer.render(this.scene, this.camera);
    this.updatePerf();

      return;
    }

    if (active) {
      let gm;
      while ((gm = this.input.gestureWithMeta()) !== undefined) {
        if (online) this.online.gesture(gm.gesture);
        else m.queueGesture(gm.gesture, gm.meta);
      }
      if(online){
        this.input.read(this.intent);
        const screen=Math.cos(this.cameraAzimuth)<0?-1:1;
        this.intent.move.x*=screen;this.intent.move.z*=screen;
        this.online.controls(this.intent);
      }else{
      this.accumulator += dt;
      while (this.accumulator >= STEP) {
        this.storePrevious();
        if (this.queuedSnap && m.phase === 'ready' && m.possession === 'home' && m.phaseClock >= m.preSnapBufferSeconds) {
          this.queuedSnap = false;
          m.requestSpaceAction();
        }
        this.input.read(this.intent);
        const screen = m.direction(m.possession) < 0 ? 1 : -1;
        this.intent.move.x *= screen;
        this.intent.move.z *= screen;
        m.step({[m.slotIndex(m.controlled)]:{moveX:this.intent.move.x,moveY:this.intent.move.z,sprint:this.intent.sprint,boost:this.intent.boost,action:'none'}});
        this.simSteps++;
        this.accumulator -= STEP;
      }
      }
      if (this.priorSerial !== m.playSerial) {
        this.priorSerial = m.playSerial;
        this.storePrevious();
        this.input.reset();
        this.charging = undefined;
        this.queuedSnap = false;
        this.pylons.reset();
        this.passTrail.clear();
        this.flagRibbons.resetAll();
        this.turfDust.clear();
        this.foamSplash.clear();
        this.street.resetFoamPits?.();
        this.foamCueSerials.fill(-1);
        this.lastDroppedCount = 0;
        for (const a of this.actors) {
          a.reset();
          a.setFlagSides(true, true);
        }
        this.syncFlagTeamColors();
        this.lastOwner = null;
        this.rebuildRouteLines(m);
      }

      if (this.lastFlagColorPossession !== m.possession) {
        this.syncFlagTeamColors();
      }

      if (m.owner !== null) {
        this.actors[m.owner]?.setFlagSides(m.carrierFlags.leftFlag, m.carrierFlags.rightFlag);
      }

      // Drain Codex AnnouncementBus (extended "#number name" callouts)
      for (const notice of this.announcementBus.drain()) {
        this.hud.showAnnouncement(notice);
      }

      // Auto-open post-match settlement panel when match finishes
      if(!online&&m.phase==='over'&&this.series.options.mode==='loop'){this.startSeriesRound();}
      if (!online && m.phase === 'over' && !this.settlementShown) {
        this.settlementShown = true;
        const rows = (() => {
          try {
            return this.matchStats.finish();
          } catch {
            return this.matchStats.snapshot();
          }
        })();
        this.hud.showSettlement(rows, m.score, true);
      }

      const scoreTotal = m.score.home + m.score.away;
      if (scoreTotal > this.lastScoreTotal) {
        const scorer = m.players[m.owner ?? m.controlled];
        const endSide: EndzoneSide = scorer.position.z < 0 ? 'north' : 'south';
        // Fireworks (tdVfx.burst), foam-pit explosion (foamSplash), and instant replay disabled per user spec
        this.triggerEndzoneTouchdownFX(endSide);
      }
      this.lastScoreTotal = scoreTotal;

      const alpha = this.accumulator / STEP;
      const renderPlayers = m.renderPlayers();
      for (let i = 0; i < 10; i++) {
        const p = renderPlayers[i],
          o = i * 3;
        // Assign BallSocket posture BEFORE ActorView.update so Carry Arm Pose Override engages cleanly!
        let ballPose: BallSocketPose = 'NONE';
        if (m.owner === i) {
          if (m.catchHoldRemaining > 0 && m.catchHoldActor === i) {
            ballPose = 'CATCH_HOLD';
          } else if (i === m.quarterback && !m.passed && (m.phase === 'ready' || (m.phase === 'live' && p.speed < 1.35))) {
            ballPose = 'QB_READY';
          } else {
            ballPose = 'CARRY_TUCK';
          }
        }
        this.actors[i].setBallPose(ballPose);
        this.actors[i].setFocus(i === m.controlled, m.totalTime);
        this.poseUpdates++;
        this.actors[i].update(
          p,
          dt,
          online?p.position.x:this.previous[o] + (p.position.x - this.previous[o]) * alpha,
          online?p.position.z:this.previous[o + 1] + (p.position.z - this.previous[o + 1]) * alpha,
          online?p.yaw:this.previous[o + 2] + angleDelta(this.previous[o + 2], p.yaw) * alpha,
          undefined,
          i === m.quarterback,
        );
        this.actors[i].sampleFlagKinematics(
          this.flagKinematics[i],
          p.velocity.x,
          p.velocity.z,
          this.actors[i].root.visible,
        );
        const foam = p.visual;
        if (this.stadiumId === 'xmas' && foam && isFoamPitMotion(foam.kind) && foam.elapsed >= FOAM_PIT_TIMING[foam.kind].landing
          && this.foamCueSerials[i] !== foam.serial) {
          this.foamCueSerials[i] = foam.serial;
          const { x, z } = this.actors[i].root.position;
          const endSign: -1 | 1 = z < 0 ? -1 : 1;
          const clampedX = Math.max(-CHRISTMAS_FOAM_CUBE_SPEC.pitHalfWidth, Math.min(CHRISTMAS_FOAM_CUBE_SPEC.pitHalfWidth, x));
          const pitZ = endSign * CHRISTMAS_FOAM_CUBE_SPEC.pitCenterZ;
          this.foamSplash.land(clampedX, pitZ);
          this.street.dentFoamPit?.(endSign, clampedX, pitZ);
        }
      }

      // Advance all 20 permanent 3D waist flags in one batched zero-GC pass (160 tris, 1 Draw Call)
      // The simulation owns the outcome. The reach pose tracks the same visible waist socket for all close standing pulls.
      for (let i = 0; i < this.actors.length; i++) {
        const player = m.players[i], attempt = player.attempt;
        const targetIdx = attempt?.assistedOwner ?? (m.owner !== null && m.players[m.owner].team !== player.team ? m.owner : undefined);
        const visualKind = player.visual?.kind;
        const isStandingFlag = visualKind === 'flag' || visualKind === 'rusher_stop_flag' || visualKind === 'rusher_stop_flag_mirror';
        if (!attempt || targetIdx === undefined || attempt.dive || !isStandingFlag || !player.visual) continue;
        const carrier = this.flagKinematics[targetIdx];
        const position = this.actors[i].root.position;
        const side = carrier.socketL.distanceToSquared(position) < carrier.socketR.distanceToSquared(position) ? 'left' : 'right';
        const clipContact = m.flagReachContactSeconds;
        const weight = Math.max(0, 1 - Math.abs(player.visual.elapsed - clipContact) / (attempt.done ? .26 : .63));
        this.actors[i].guideFlagHand(side === 'left' ? carrier.socketL : carrier.socketR, weight);
      }
      // Sample the rendered contact pose before handing the flag to the ribbon simulation.
      while (this.lastDroppedCount < m.droppedFlags.length) {
        const drop = m.droppedFlags[this.lastDroppedCount++];
        const carrierIdx = drop.carrierIndex ?? m.owner ?? 0;
        const defenderIdx = drop.defenderIndex ?? -1;
        if (defenderIdx >= 0 && this.actors[defenderIdx]) {
          this.actors[defenderIdx].grip(this.flagPullHandScratch, 'normal');
        } else {
          this.flagPullHandScratch.set(drop.x, drop.y, drop.z);
        }
        this.flagRibbons.pullNearestFlag(carrierIdx, this.flagPullHandScratch, defenderIdx, drop.side);
      }
      this.flagRibbons.update(dt, this.flagKinematics, m.totalTime);

      if (this.pylons.root.visible) this.pylons.update(m.players, dt);
      if (this.street instanceof ShenzhenBay || this.street instanceof MontrealSnowPark) this.street.updatePylons(dt, m);

      if (this.ball) {
        if(online){
          this.ball.position.set(m.ball.x,m.ball.y,m.ball.z);
          if(this.online.phase===MatchPhase.LIVE_PLAY&&m.owner===null)this.ball.rotateZ(dt*15);
          this.ballRecordMeta.mode = m.owner !== null ? 'ATTACHED' : 'FREE';
          this.ballRecordMeta.actorId = m.owner ?? -1;
          this.ballRecordMeta.pose = m.owner !== null ? this.actors[m.owner].currentBallPose : 'NONE';
          this.ballRecordMeta.twoHanded = false;
        }else if (m.owner !== null) {
          const holder = m.players[m.owner];
          const holderActor = this.actors[m.owner];
          const twoHanded = holder.duck || receptionGrip(holder.visual?.kind) === 'two';
          const hasSocket = holderActor.sampleBallSocket(this.grip, this.ballQuatScratch, undefined, twoHanded);
          if (!hasSocket) {
            holderActor.grip(this.grip, twoHanded ? 'two' : 'normal');
            this.ballQuatScratch.setFromAxisAngle(this.ballScratch.set(0, 1, 0), holder.yaw);
          }
          const snapTransport =
            m.phase === 'ready' || (m.phase === 'live' && m.owner === m.quarterback && m.snapElapsed < m.snapReceiveSeconds);
          if (snapTransport) {
            const centerActor = this.actors[m.offenseBase + 1];
            const pSnap = m.phase === 'ready' ? 0 : snapProgress((m.snapElapsed * SNAP_RECEIVE_SECONDS) / m.snapReceiveSeconds);
            if (m.phase === 'ready') {
              centerActor.groundCenterSnap(this.snapOrigin, this.snapGroundRotation);
              this.snapReleased = false;
              this.ball.position.copy(this.snapOrigin);
              this.ball.quaternion.copy(this.snapGroundRotation);
            } else if (pSnap === 0) {
              if (m.snapElapsed <= 1 / 20) centerActor.groundCenterSnap(this.snapOrigin, this.snapGroundRotation);
              const lift = Math.min(1, m.snapElapsed / (SNAP_RELEASE_SECONDS * m.snapReceiveSeconds / SNAP_RECEIVE_SECONDS));
              centerActor.grip(this.ballScratch, 'normal');
              this.ball.position.lerpVectors(this.snapOrigin, this.ballScratch, lift);
              this.ball.quaternion.copy(this.snapGroundRotation);
            } else if (!this.snapReleased) {
              centerActor.grip(this.snapOrigin, 'normal');
              this.snapReleased = true;
            }
            if (pSnap > 0) {
              this.ball.position.lerpVectors(this.snapOrigin, this.grip, pSnap);
              this.ball.position.y += Math.sin(pSnap * Math.PI) * 0.12;
              this.ball.quaternion.copy(this.snapGroundRotation).slerp(this.ballQuatScratch, pSnap);
            }
            this.ballRecordMeta.mode = 'FREE';
            this.ballRecordMeta.actorId = -1;
            this.ballRecordMeta.pose = 'NONE';
            this.ballRecordMeta.twoHanded = false;
          } else {
            this.ball.position.copy(this.grip);
            this.ball.quaternion.copy(this.ballQuatScratch);
            // Keep rules release origin synced to exact millimeter of BallSocket for seamless TD spike/toss & flag drop!
            m.syncReleaseOrigin(this.grip.x, this.grip.y, this.grip.z);
            this.ballRecordMeta.mode = 'ATTACHED';
            this.ballRecordMeta.actorId = m.owner;
            this.ballRecordMeta.pose = holderActor.currentBallPose;
            this.ballRecordMeta.twoHanded = twoHanded;
          }
          this.lastGrip.copy(this.grip);
        } else if (m.looseBall) {
          this.ball.position.set(m.ball.x, m.ball.y, m.ball.z);
          this.ball.rotation.set(m.looseBall.rotation.x, m.looseBall.rotation.y, m.looseBall.rotation.z);
          this.ballRecordMeta.mode = 'FREE';
          this.ballRecordMeta.actorId = -1;
          this.ballRecordMeta.pose = 'NONE';
          this.ballRecordMeta.twoHanded = false;
        } else if (m.flight) {
          if (this.lastOwner !== null) this.flightCorrection.copy(this.lastGrip).sub(this.ballScratch.set(m.ball.x, m.ball.y, m.ball.z));
          const blend = Math.max(0, 1 - m.flight.elapsed / 0.14);
          this.ball.position.set(m.ball.x, m.ball.y, m.ball.z).addScaledVector(this.flightCorrection, blend);
          const v = sampleGodotPass(m.flight.from, m.flight.to, m.flight.duration, m.flight.elapsed, m.flight.drag, m.flight.gravityScale).velocity;
          this.ball.lookAt(this.ball.position.x + v.x, this.ball.position.y + v.y, this.ball.position.z + v.z);
          this.ball.rotateZ(-m.flight.elapsed * Math.PI * 2 * 8);
          this.ballRecordMeta.mode = 'FREE';
          this.ballRecordMeta.actorId = -1;
          this.ballRecordMeta.pose = 'NONE';
          this.ballRecordMeta.twoHanded = false;
        } else {
          // Ball rests visibly on the turf after incomplete pass or dead-ball finish — NEVER vanish!
          this.ball.position.set(m.ball.x, Math.max(0.14, m.ball.y), m.ball.z);
          this.ballRecordMeta.mode = 'FREE';
          this.ballRecordMeta.actorId = -1;
          this.ballRecordMeta.pose = 'NONE';
          this.ballRecordMeta.twoHanded = false;
        }
        this.lastOwner = m.owner;
        // Hard invariant: NEVER hide football on flag-pull, interception, touchdown, or celebration!
        this.ball.visible = true;
      }

      const inFlight = m.phase === 'flight' && !m.looseBall;
      if (this.ball) this.passTrail.update(inFlight, this.ball.position, dt, m.totalTime);
      if (inFlight && m.flight) {
        this.ballShadow.visible = true;
        this.ballShadow.position.set(m.ball.x, 0.072, m.ball.z);
        const shadowScale = Math.max(0.55, 1.15 - m.ball.y * 0.14);
        this.ballShadow.scale.set(shadowScale, shadowScale, 1);
      } else if (m.looseBall) {
        this.ballShadow.visible = true;
        this.ballShadow.position.set(m.ball.x, 0.072, m.ball.z);
        const shadowScale = Math.max(0.55, 1.15 - m.ball.y * 0.14);
        this.ballShadow.scale.set(shadowScale, shadowScale, 1);
      } else {
        this.ballShadow.visible = false;
      }

      this.tdVfx.update(dt, m.totalTime);
      this.endzoneFX.update(dt, m.totalTime);
      this.foamSplash.update(dt);
      this.turfDust.update(dt);

      // Zero-GC 30Hz ring-buffer capture (last 3.5s, including ATTACHED/FREE ball + flag states & 4-node pull curve)
      if (this.actors.length === 10) {
        this.highlightRecorder.recordStep(
          dt,
          this.actors,
          this.ball,
          this.appearanceIndices,
          m.totalTime,
          this.ballRecordMeta,
          this.flagRibbons,
        );
        // Capture pre-release 1.0s snapshot right as QB releases a home pass (for Open-Receiver Tactical Replay!)
        if (!online && m.phase === 'flight' && m.flight && !m.flight.throwAway && m.possession === 'home' && this.lastPassCaptureSerial !== m.playSerial) {
          this.lastPassCaptureSerial = m.playSerial;
          this.openReplay.capturePassRelease(
            m.offenseBase,
            m.defenseBase,
            m.quarterback,
            m.direction() as 1 | -1,
            m.playSerial,
          );
          this.beginnerCoach.setHasReplayAvailable(this.openReplay.hasLastSnapshot);
        }
        // Drive contextual Beginner Coach triggers strictly in natural first-encounter order!
        if (!coachSuppressed) {
          this.stepContextualBeginnerCoach(m);
        }
        if (this.highlightSwapper.active) {
          this.highlightSwapper.syncWithLiveFieldActors();
        }
      }

      // Module 4.4: PRE_SNAP holographic routes (0.38 opacity) -> progressive 0.45s forward wipe on Snap!
      if (this.prevSimPhase === 'ready' && m.phase === 'live') {
        this.routeWipeElapsed = 0;
      } else if (m.phase === 'ready') {
        this.routeWipeElapsed = -1;
      }
      this.prevSimPhase = m.phase;
      if (this.routeWipeElapsed >= 0 && this.routeWipeElapsed < 0.45) {
        this.routeWipeElapsed = Math.min(0.45, this.routeWipeElapsed + dt);
      }
      this.defensePreview.update(this.scene,m,!online && m.localDefense && !(import.meta.env.DEV && this.trailerPurify));
      const showPreSnapRoutes = !(import.meta.env.DEV && this.trailerPurify) && !online && m.possession === 'home' && m.phase === 'ready';
      const wipingRoutes = !(import.meta.env.DEV && this.trailerPurify) && !online && m.possession === 'home' && m.phase === 'live' && this.routeWipeElapsed >= 0 && this.routeWipeElapsed < 0.45;
      const wipeU = wipingRoutes ? Math.min(1, this.routeWipeElapsed / 0.45) : 0;
      for (const r of this.routes) {
        const visible = r.hasRoute && (showPreSnapRoutes || wipingRoutes);
        r.mesh.visible = visible;
        if (visible) {
          const mat = r.mesh.material as MeshBasicMaterial;
          if (wipingRoutes) {
            // Wipe progressively along running direction (discard trailing quads first) + smooth fade
            const segQuads = ROUTE_SAMPLES - 1;
            const dropQuads = Math.min(segQuads, Math.floor(wipeU * segQuads));
            const startIdx = dropQuads * 6;
            r.mesh.geometry.setDrawRange(startIdx, Math.max(0, r.totalIndices - startIdx));
            mat.opacity = 0.38 * (1 - wipeU);
          } else {
            r.mesh.geometry.setDrawRange(0, r.totalIndices);
            mat.opacity = 0.38;
          }
        }
      }
      if ((import.meta.env.DEV && this.trailerPurify)) {
        this.interceptionQte.hide(true);
        for (const a of this.actors) a.setRingVisible(false);
      }
      if ((import.meta.env.DEV && this.trailerHidePlayers)) {
        for (const a of this.actors) a.root.visible = false;
        this.flagRibbons.mesh.visible = false;
        if (this.ball) this.ball.visible = false;
      }
      this.street.update(m.totalTime);
      if (this.capturePending) {
        this.warmup += dt;
        if (this.warmup > 3) {
          this.capture.start(this.capturePending);
          this.capturePending = 0;
        }
      }
      this.losLine.position.z = m.los;
      this.gainLine.position.z = m.firstDown;
      this.losLine.visible = this.gainLine.visible = m.phase === 'ready' || m.phase === 'live' || m.phase === 'flight';
    } else this.accumulator = 0;

    if (m) {
      // Preserve broadcast north-south orientation (NEVER 180° reverse defenders to bottom of screen).
      // Smoothly pan camera downward toward LOS & offensive backfield over 0.30s when controlling rusher (LB).
      const desiredAzimuth = m.direction(this.online.team??m.possession) < 0 ? 0 : Math.PI;
      const offDir = m.direction(m.possession);
      const p = m.players[m.controlled];
      const qb = m.players[m.quarterback];
      const defending = !online && m.localDefense && !this.embedded && !(import.meta.env.DEV && this.trailerCameraOverride);
      const controllingRusher = !defending && !online && m.possession !== 'home' && m.controlled === m.defenseBase && (m.phase === 'ready' || m.phase === 'live');
      const blendRate = dt / 0.30;
      this.rusherCamBlend = controllingRusher
        ? Math.min(1, this.rusherCamBlend + blendRate)
        : Math.max(0, this.rusherCamBlend - blendRate);
      const rk = this.rusherCamBlend * this.rusherCamBlend * (3 - 2 * this.rusherCamBlend);

      const tdCelebrating = !online && m.phase === 'dead' && m.tdCelebrationActive && m.tdCelebrationActor >= 0;
      const tdScorer = tdCelebrating ? m.players[m.tdCelebrationActor] : undefined;
      const standardFocus = tdScorer
        ? tdScorer.position.z
        : m.phase === 'ready'
          ? m.los + (m.possession !== 'home' ? 1.5 * offDir : 0)
          : m.phase === 'flight'
            ? (m.ball.z + p.position.z) * 0.5
            : defending ? m.ball.z : p.position.z;
      const rusherFocus = p.position.z * 0.35 + qb.position.z * 0.65 - 1.8 * offDir;
      const focus = standardFocus + (rusherFocus - standardFocus) * rk;

      const compact = viewportHeight() <= 520;
      const bay = this.streetKind === 'shenzhen'
        ? SHENZHEN_CAMERA[compact ? 'compact' : 'desktop']
        : this.streetKind === 'montreal'
          ? MONTREAL_CAMERA[compact ? 'compact' : 'desktop']
          : undefined;
      const baseDist = bay?.distance ?? (compact ? 20 : 24);
      const baseHeight = bay?.height ?? (compact ? 18 : 21);
      const tacticalFov = bay?.fov ?? (compact ? 38 : 44);
      const baseLookAhead = bay?.lookAhead ?? (compact ? 8 : 10);
      this.cameraZoom += (this.cameraZoomTarget - this.cameraZoom) * (1 - Math.exp(-dt * 8.5));
      const framing = broadcastCamera(this.cameraZoom, {
        distance: tdScorer ? baseDist * .85 : baseDist, height: tdScorer ? baseHeight * .86 : baseHeight,
        lookAhead: tdScorer ? baseLookAhead * .35 : baseLookAhead * (1 - .38 * rk), fov: tacticalFov,
      });
      const { distance: dist, height, lookAhead } = framing;
      const lowWeight = 1 - framing.eased;
      const subject = tdScorer ?? p;
      const trackBall = m.phase === 'flight' && m.ball.y > .4;
      const focusX = (defending ? m.ball.x
        : subject.position.x * (trackBall ? .65 : 1) + (trackBall ? m.ball.x * .35 : 0)) * lowWeight;
      const lookHeight = framing.lookHeight + (trackBall ? Math.min(2.3, Math.max(0, m.ball.y - 1) * .38) * lowWeight : 0);
      const aspect = this.camera.aspect;
      // Module 4.3: Subtle +2.0° FOV breath on Double Cut or High-Speed Dive, rebounding smoothly over 0.18s
      if (this.fovBreathTimer > 0) this.fovBreathTimer = Math.max(0, this.fovBreathTimer - dt);
      const breathU = this.fovBreathTimer > 0 ? 1 - this.fovBreathTimer / 0.18 : 0;
      const fovBreath = this.fovBreathTimer > 0 ? 2.0 * Math.sin(breathU * Math.PI) : 0;
      const liveFov = framing.fov + fovBreath + (trackBall ? Math.min(10, m.ball.y * 1.6) * lowWeight : 0);
      const fov = this.embedded && aspect < 1
        ? Math.min(105, 2 * Math.atan(Math.tan(liveFov * Math.PI / 360) / aspect) * 180 / Math.PI) : liveFov;
      if (!(import.meta.env.DEV && this.trailerCameraOverride) && Math.abs(fov - this.camera.fov) > .05) {
        this.camera.fov = fov;
        if (this.camera.view?.enabled) this.camera.view.offsetY = this.camera.view.fullHeight * .10 * framing.eased;
        this.camera.updateProjectionMatrix();
      }

      if (!this.cameraInitialized) {
        this.cameraInitialized = true;
        this.cameraAzimuth = this.cameraOrbitFrom = this.cameraOrbitTo = desiredAzimuth;
        this.cameraOrbitT = 1;
        this.lastPossession = m.possession;
        this.cameraFocus = focus;
        this.cameraFocusX = focusX;
        this.currentLook.set(focusX, lookHeight, focus - Math.cos(desiredAzimuth) * lookAhead);
        this.camera.position.set(focusX + Math.sin(desiredAzimuth) * dist, height, focus + Math.cos(desiredAzimuth) * dist);
        this.camera.lookAt(this.currentLook);
      } else {
        // Trigger smooth 180° orbital sweep when field direction flips (1H <-> 2H)
        if (Math.abs(desiredAzimuth - this.cameraOrbitTo) > 0.01) {
          this.cameraOrbitFrom = this.cameraAzimuth;
          this.cameraOrbitTo = desiredAzimuth;
          this.cameraOrbitT = 0;
        }
        // Trigger smooth broadcast transition when possession flips (Offense <-> Defense)
        if (m.possession !== this.lastPossession) {
          this.lastPossession = m.possession;
          this.possessionGlide = 1;
          this.syncActiveHomeUnit();
          this.budget();
        }

        if (this.cameraOrbitT < 1) {
          this.cameraOrbitT = Math.min(1, this.cameraOrbitT + dt / 1.15);
          const u = this.cameraOrbitT;
          const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
          this.cameraAzimuth = this.cameraOrbitFrom + (this.cameraOrbitTo - this.cameraOrbitFrom) * ease;
        } else {
          this.cameraAzimuth = this.cameraOrbitTo;
        }

        if (this.possessionGlide > 0) {
          this.possessionGlide = Math.max(0, this.possessionGlide - dt / 1.05);
        }
        const glideArc = Math.sin(this.possessionGlide * Math.PI);
        const orbitArc = Math.sin(this.cameraOrbitT * Math.PI);
        // Smoothly damp gentle tactical zoom (0.86..1.34, never revealing outer ground borders)

        const zFactor = (1 - 0.04 * rk * framing.eased) * ((import.meta.env.DEV && this.trailerPortraitTighten) ? 0.84 : 1);
        const zoomDist = dist * zFactor;
        const effAzimuth = this.cameraAzimuth;
        const camY = height * (1 + (zFactor - 1) * 0.65) + Math.max(orbitArc * 3.8, glideArc * 1.4) * framing.eased;

        const focusRate = rk > 0.01 && rk < 0.99 ? 11.5 : this.possessionGlide > 0 || this.cameraOrbitT < 1 ? 2.4 : 4.2;
        this.cameraFocus += (focus - this.cameraFocus) * (1 - Math.exp(-dt * focusRate));
        this.cameraFocusX += (focusX - this.cameraFocusX) * (1 - Math.exp(-dt * focusRate));
        const xmasFoamCam = !online && !(import.meta.env.DEV && this.trailerCameraOverride) && m.phase === 'dead' && m.tdCelebrationActive && this.stadiumId === 'xmas' && Boolean(m.tdFoamDivers?.length);
        if (xmasFoamCam && m.tdFoamDivers?.length) {
          // 45° side-front slightly low heroic angle framing the foam pit wall & all 3 vaulting divers!
          const endSign = m.tdFoamDivers[0].endSign;
          const pitFrontZ = endSign * CHRISTMAS_FOAM_CUBE_SPEC.pitFrontEdgeZ;
          const pitCenterZ = endSign * CHRISTMAS_FOAM_CUBE_SPEC.pitCenterZ;
          this.target.set(6.4, 2.55, pitFrontZ - endSign * 6.5);
          this.look.set(0, 1.38, pitCenterZ - endSign * 0.65);
          if (Math.abs(42 - this.camera.fov) > 0.08) {
            this.camera.fov += (42 - this.camera.fov) * (1 - Math.exp(-dt * 5.0));
            this.camera.updateProjectionMatrix();
          }
          const foamLerp = 1 - Math.exp(-dt * 4.8);
          this.camera.position.lerp(this.target, foamLerp);
        } else {
          this.target.set(
            this.cameraFocusX + Math.sin(effAzimuth) * zoomDist,
            camY,
            this.cameraFocus + Math.cos(effAzimuth) * zoomDist,
          );
          this.look.set(
            this.cameraFocusX + Math.sin(effAzimuth) * -2.2,
            lookHeight,
            this.cameraFocus - Math.cos(effAzimuth) * lookAhead,
          );
          const camLerp = 1 - Math.exp(-dt * (rk > 0.01 && rk < 0.99 ? 12.0 : this.possessionGlide > 0 || this.cameraOrbitT < 1 ? 3.4 : 5.4));
          this.camera.position.lerp(this.target, camLerp);
        }
        this.currentLook.lerp(this.look, 1 - Math.exp(-dt * (rk > 0.01 && rk < 0.99 ? 12.0 : 5.4)));
        if ((import.meta.env.DEV && this.trailerCameraOverride)) {
          const ov = (import.meta.env.DEV && this.trailerCameraOverride);
          this.camera.position.set(ov.pos[0], ov.pos[1], ov.pos[2]);
          this.currentLook.set(ov.look[0], ov.look[1], ov.look[2]);
          if (ov.fov && Math.abs(this.camera.fov - ov.fov) > 0.05) {
            this.camera.fov = ov.fov;
            this.camera.updateProjectionMatrix();
          }
        }
        this.camera.lookAt(this.currentLook);
      }
      const cameraSeconds = Math.min(.05, rawDt);
      if (!online && !this.embedded && !(import.meta.env.DEV && this.trailerCameraOverride)) {
        this.defenseBroadcast.update(m, this.camera, this.currentLook, this.cameraAzimuth, framing, cameraSeconds);
        this.camera.lookAt(this.currentLook);
      } else this.defenseBroadcast.reset();
      this.updateInterceptionWave(m, cameraSeconds, defending && !(import.meta.env.DEV && this.trailerPurify) && this.actors.length === 10);
      // Sync field yardage numbers, endzone text & center logo 180° upright with camera azimuth!
      this.street.setFlipped(Math.cos(this.cameraAzimuth) < 0);
      if ((import.meta.env.DEV && this.trailerPurify)) {
        this.interceptionQte.hide(true);
        this.ctx.clearRect(0, 0, viewportWidth(), viewportHeight());
      } else if (this.ready && this.actors.length === 10) {
        if (!online && !this.embedded && !this.hud.paused && !this.portrait && !document.hidden) this.showInterception(m);
        else this.interceptionQte.hide(true);
        this.drawMarkers();
      }
      this.uiTime += dt;
      if (this.uiTime > 0.12) {
        this.uiTime = 0;
        this.hud.update(m,this.online.team);
        if(!online)this.aiDebug.update(m);
        this.budget();
        this.hud.canvas.dataset.render = JSON.stringify({
          calls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
        });
        if (!import.meta.env.PROD) {
          this.hud.canvas.dataset.round2 = JSON.stringify({
            assetStats: characterAssetManager.getStats(),
            recorderFrames: this.highlightRecorder.frameCount,
            recordedSeconds: Number(this.highlightRecorder.recordedSeconds.toFixed(2)),
            swapperActive: this.highlightSwapper.active,
            swapperIds: this.highlightSwapper.activeActorIds,
            impactState: this.impactDirector.state,
            impactMode: this.impactDirector.currentMode,
            impactType: this.impactDirector.currentInfo?.type ?? null,
            impactUsedHq: this.impactDirector.currentInfo?.usedHq ?? false,
          });
        }
      }
    }
    this.renderer.info.reset();
    this.renderer.render(this.scene, this.camera);
    this.updatePerf();


    if (active && this.capture.active) {
      const info = this.frameInfo;
      info.calls = this.renderer.info.render.calls;
      info.triangles = this.renderer.info.render.triangles;
      info.geometries = this.renderer.info.memory.geometries;
      info.textures = this.renderer.info.memory.textures;
      info.dpr = this.renderer.getPixelRatio();
      info.poseUpdates = this.poseUpdates;
      info.simSteps = this.simSteps;
      info.width = viewportWidth();
      info.height = viewportHeight();
      info.secondaryActors = this.dpr > 1 ? 10 : 3;
      info.shadowBudget = this.dpr > 1 ? 3 : 1;
      info.role = 'match-' + m.possession;
      info.modelSha256 = this.asset?.database.index.sourceSha256;
      const result = this.capture.sample(rawDt * 1000, performance.now() - cpuStart, info);
      if (result) this.hud.showCapture(result);
    }
  }

  private handlePassMistakeForCoach(): void {
    const m = this.match;
    if (!m || m.possession !== 'home') return;
    if (this.embedded || this.online.team || m.autoPlay) return;
    if (this.lastMistakeHandledSerial === m.playSerial) return;
    this.lastMistakeHandledSerial = m.playSerial;
    this.beginnerCoach.setHasReplayAvailable(this.openReplay.hasLastSnapshot);
    this.beginnerCoach.triggerTopicOnce('first_pass_mistake', true);
    if (this.openReplay.hasLastSnapshot && this.beginnerCoach.consumeAutoOpenReplay()) {
      this.pendingAutoOpenReplay = true;
    }
  }

  private stepContextualBeginnerCoach(m: MatchSimulation): void {
    if (m.possession === 'home') {
      if (m.phase === 'ready') {
        this.beginnerCoach.triggerTopicOnce('offense_presnap');
      } else if (m.phase === 'live') {
        if (m.owner === m.quarterback && !m.passed && m.snapElapsed >= m.snapReceiveSeconds) {
          this.beginnerCoach.triggerTopicOnce('offense_passing');
        } else if (m.passed && m.owner !== null) {
          this.beginnerCoach.triggerTopicOnce('offense_yac');
        }
      } else if (
        m.phase === 'dead' &&
        (m.lastResult === '破坏传球' || m.lastResult === '传球未完成') &&
        this.lastPassCaptureSerial === m.playSerial
      ) {
        this.handlePassMistakeForCoach();
      }
    } else if (m.possession === 'away') {
      if (m.phase === 'ready' || m.phase === 'live') {
        this.beginnerCoach.triggerTopicOnce('defense_start');
      }
    }
  }

  private createSessionPlayerNames(): PlayerNames {
    const homeOffDefaults = ['林锋', '陈浩', '苏瑶', '周扬', '林雪'];
    const homeDefDefaults = ['陆沉', '顾野', '沈晴', '陆川', '唐糖'];
    const awayOffDefaults = ['雷克', '阿杰', '莉娜', '凯文', '艾米'];
    const awayDefDefaults = ['布莱克', '马库斯', '佐伊', '德文', '艾娃'];
    const rosters = createDefaultRosters();
    const identities: PlayerIdentity[] = [];
    const addUnit = (team: 'home' | 'away', unit: readonly { id: string }[], names: string[], lookOffset: number) => {
      unit.forEach((slotObj, i) => {
        const look = team === 'home' ? this.rosterLooks[lookOffset + i] : undefined;
        identities.push({
          id: slotObj.id,
          name: names[i] ?? `${team === 'home' ? '主队' : '客队'}${lookOffset + i + 1}`,
          number: look ? look.number : 10 + i * 7,
          gender: look ? look.gender : i === 2 || i === 4 ? 'female' : 'male',
          team,
        });
      });
    };
    addUnit('home', rosters.home.offense, homeOffDefaults, 0);
    addUnit('home', rosters.home.defense, homeDefDefaults, 5);
    addUnit('away', rosters.away.offense, awayOffDefaults, 0);
    addUnit('away', rosters.away.defense, awayDefDefaults, 5);
    return new PlayerNames(identities);
  }

  private resetMatchTrackers(): void {
    if (this.replayActive) this.exitReplay();
    this.settlementShown = false;
    this.announcementBus = new AnnouncementBus(this.playerNames);
    this.matchStats = new MatchStats(this.playerNames, this.announcementBus);
    this.replayRecorder.clear();
    this.lastHighlight = undefined;
    this.hud.setReplayAvailable(false);
  }

  private buildReplayCameraInput(frame: ReplaySample): ReplayCameraInput {
    const owner = frame.ball.ownerId ? frame.players.find((p) => p.id === frame.ball.ownerId) : undefined;
    let carrierYaw: number | undefined;
    if (owner) {
      const { x, y, z, w } = owner.rotation;
      carrierYaw = Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));
    }
    const dir = this.lastHighlight?.attackDirection ?? -1;
    return {
      ball: frame.ball.position,
      carrier: owner?.position,
      carrierYaw,
      players: frame.players.map((p) => p.position),
      attackDirection: dir,
      goalZ: dir * FIELD.goal,
    };
  }

  private applyReplayFrame(frame: ReplaySample): void {
    const map = this.lastHighlight?.idToIndex;
    if (map) {
      for (const ra of frame.players) {
        const idx = map.get(ra.id);
        if (idx !== undefined) this.actors[idx]?.applyReplayPose(ra);
      }
    }
    if (this.ball) {
      // Ball is owned exclusively by the replay snapshot (live hand grip detached!)
      this.ball.visible = true;
      this.ball.position.set(frame.ball.position.x, frame.ball.position.y, frame.ball.position.z);
      this.ball.quaternion.set(frame.ball.rotation.x, frame.ball.rotation.y, frame.ball.rotation.z, frame.ball.rotation.w);
    }
  }

  private enterReplay(): void {
    // Replay mechanism disabled
  }

  private exitReplay(): void {
    if (!this.replayActive) return;
    this.replayActive = false;
    this.replayPlayer.pause();
    this.hud.setReplayOpen(false);
    if (this.savedLiveCamera) {
      this.camera.position.copy(this.savedLiveCamera.pos);
      this.currentLook.copy(this.savedLiveCamera.look);
      this.camera.fov = this.savedLiveCamera.fov;
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(this.currentLook);
      this.savedLiveCamera = undefined;
    }
    if (this.match) {
      for (let i = 0; i < 10; i++) {
        this.actors[i]?.setFlagSides(
          i === this.match.owner ? this.match.carrierFlags.leftFlag : true,
          i === this.match.owner ? this.match.carrierFlags.rightFlag : true,
        );
        this.actors[i]?.update(this.match.players[i], 0);
      }
      this.budget();
      this.street.setFlipped(Math.cos(this.cameraAzimuth) < 0);
    }
    this.accumulator = 0;
    this.hud.canvas.focus({ preventScroll: true });
  }

  private async handleShareScreenshot(isFinal: boolean): Promise<void> {
    if (!this.match) return;
    // Render one fresh frame right before capture so WebGL framebuffer is guaranteed up-to-date
    this.renderer.render(this.scene, this.camera);

    const rows = this.matchStats.snapshot();
    const sorted = [...rows].sort(
      (a, b) => b.touchdowns * 100 + b.advancementYards + b.flagPulls * 12 - (a.touchdowns * 100 + a.advancementYards + a.flagPulls * 12),
    );
    try {
      const outcome = await captureAndShareScreenshot({
        worldCanvas: this.hud.canvas,
        overlayCanvas: this.hud.overlay,
        stadiumName: getStadiumMeta(this.stadiumId).name.zh,
        homeScore: this.match.score.home,
        awayScore: this.match.score.away,
        statusLine: `${this.match.half}H · 第 ${this.match.down} 档 · ${this.perfPolicy.tier}`,
        isFinal,
        mvp: sorted[0],
      });
      this.hud.flashToast(outcome === 'shared' ? '📸 已调用系统分享战报！' : '📸 带水印高清战报已下载！');
    } catch {
      this.hud.flashToast('截图分享暂不可用');
    }
  }

  /** Public stadium switcher (hot-swaps 3-layer Gamified PBR city stadiums + disposes old GPU resources cleanly!). */
  applyStadium(id: StadiumId): void {
    this.stadiumId = id;
    this.match?.setVenueHasFoamPit(id === 'xmas');
    saveSelectedStadium(id);
    const meta = getStadiumMeta(id);
    const desiredKind = id === 'shenzhen' || id === 'montreal' || isCityStadium(id) ? id : 'classic';
    const effectiveOutline: OutlineMode = this.outlineMode;

    if (desiredKind !== this.streetKind) {
      if (this.street) {
        this.scene.remove(this.street.root);
        if (this.street.dispose) this.street.dispose();
        else disposeTree(this.street.root);
      }
      if (id === 'shenzhen') {
        this.street = new ShenzhenBay(this.scene, this.renderer, this.hud.canvas.parentElement!, mobileDevice(),
          !import.meta.env.PROD && new URLSearchParams(location.search).get('skyDebug') === '1');
      } else if (id === 'montreal') {
        this.street = new MontrealSnowPark(this.scene, this.renderer, this.hud.canvas.parentElement!, mobileDevice());
      } else {
        this.street = isCityStadium(id) ? buildCityStadium(id, effectiveOutline, this.perfPolicy) : buildStreet();
        this.street.root.scale.set(FIELD.halfWidth / 10, 1, FIELD.halfLength / 16.5);
      }
      this.streetKind = desiredKind;
      this.cameraInitialized = false;
      this.defenseBroadcast.reset();
      this.interceptionWaveId = undefined;
      this.updateCameraFov();
      this.street.applyPerformancePolicy(this.perfPolicy);
      this.scene.add(this.street.root);
    }

    const isDomeVenue = this.street instanceof ShenzhenBay || this.street instanceof MontrealSnowPark;
    this.pylons.root.visible = this.endzoneFX.root.visible = !isDomeVenue;
    if (!isDomeVenue) this.ibl ??= createLightweightIBL(this.renderer);
    if (this.street instanceof ShenzhenBay) {
      if (!this.shenzhenSuspended) this.street.resume();
      this.hemiLight.color.set('#7DC6F8');
      this.hemiLight.groundColor.set('#759B38');
      this.hemiLight.intensity = 0.85;
      this.ambientLight.intensity = 0;
      this.sunLight.color.set('#FFF8E8');
      this.sunLight.intensity = 2.05;
      this.sunLight.position.set(-14, 42, 12);
      this.baseExposure = 1;
      this.renderer.toneMappingExposure = this.brightness;
    } else if (this.street instanceof MontrealSnowPark) {
      if (!this.shenzhenSuspended) this.street.resume();
      this.hemiLight.color.set('#d4e6f8');
      this.hemiLight.groundColor.set('#8ea4b8');
      this.hemiLight.intensity = 0.92;
      this.ambientLight.intensity = 0;
      this.sunLight.color.set('#f2f7ff');
      this.sunLight.intensity = 1.85;
      this.sunLight.position.set(-16, 38, 14);
      this.baseExposure = MONTREAL_SKY_CONFIG.exposure;
      this.renderer.toneMappingExposure = this.baseExposure * this.brightness;
    } else if (isCityStadium(id)) {
      const lp = CITY_LIGHTING[id];
      this.scene.background = new Color(lp.skyHex);
      this.scene.fog = new FogExp2(lp.fogHex, lp.fogDensity);
      if (id === 'sydney') {
        if (this.sydneyHdrIbl) {
          this.scene.environment = this.sydneyHdrIbl.envMap;
          this.scene.environmentIntensity = 0.04;
        } else if (!this.sydneyHdrLoading) {
          this.sydneyHdrLoading = true;
          new RGBELoader().load('/assets/stadiums/sydney_sky.hdr', (hdrTex) => {
            const pmrem = new PMREMGenerator(this.renderer);
            pmrem.compileEquirectangularShader();
            const rt = pmrem.fromEquirectangular(hdrTex);
            hdrTex.dispose();
            pmrem.dispose();
            this.sydneyHdrIbl = { envMap: rt.texture, dispose: () => rt.dispose() };
            if (this.streetKind === 'sydney') {
              this.scene.environment = this.sydneyHdrIbl.envMap;
              this.scene.environmentIntensity = 0.04;
            }
          });
        }
      } else {
        this.scene.environment = this.ibl?.envMap ?? null;
        this.scene.environmentIntensity = 1.0;
      }
      this.hemiLight.color.setHex(lp.hemiSky);
      this.hemiLight.groundColor.setHex(lp.hemiGround);
      this.hemiLight.intensity = lp.hemiIntensity;
      this.ambientLight.color.setHex(lp.ambientColor);
      this.ambientLight.intensity = lp.ambientIntensity;
      this.sunLight.color.setHex(lp.sunColor);
      this.sunLight.intensity = lp.sunIntensity;
      this.sunLight.position.set(lp.sunPos[0], lp.sunPos[1], lp.sunPos[2]);
      this.baseExposure = lp.exposure;
      this.renderer.toneMappingExposure = this.baseExposure * this.brightness;
      this.street.setOutlineMode?.(effectiveOutline);
    } else if (this.nightMode) {
      // Night Mode: deep twilight sky & city surround + dedicated overhead stadium floodlights on the playing field!
      this.scene.environment = this.ibl?.envMap ?? null;
      this.scene.environmentIntensity = 0.14;
      this.scene.background = new Color('#091126');
      this.scene.fog = new Fog('#0d1730', 95, 210);
      this.hemiLight.color.setHex(0x2e4588);
      this.hemiLight.groundColor.setHex(0x101326);
      this.hemiLight.intensity = 0.38;
      this.ambientLight.color.setHex(0x223260);
      this.ambientLight.intensity = 0.14;
      this.sunLight.color.setHex(0x94b8ff);
      this.sunLight.intensity = 0.58;
      this.sunLight.position.set(-18, 34, 14);
      this.baseExposure = 0.98;
      this.renderer.toneMappingExposure = this.baseExposure * this.brightness;
      this.street.setAtmosphere(meta.skyHex, meta.horizonHex);
      this.street.setNightMode?.(true);
    } else {
      this.scene.environment = this.ibl?.envMap ?? null;
      this.scene.environmentIntensity = 1.0;
      this.scene.background = new Color(meta.skyHex);
      const warmFog = new Color(meta.horizonHex).lerp(new Color('#ffdcc2'), 0.34);
      this.scene.fog = new Fog(warmFog, 112, 235);
      this.hemiLight.color.setHex(0xfff4e0);
      this.hemiLight.groundColor.setHex(0x6a4e90);
      this.hemiLight.intensity = 1.42;
      this.ambientLight.color.setHex(0xffe4cc);
      this.ambientLight.intensity = 0.34;
      this.sunLight.color.setHex(0xffe6bc);
      this.sunLight.intensity = 2.68;
      this.sunLight.position.set(-26, 29, 18);
      this.baseExposure = 1.08;
      this.renderer.toneMappingExposure = this.baseExposure * this.brightness;
      this.street.setAtmosphere(meta.skyHex, meta.horizonHex);
      this.street.setNightMode?.(false);
    }

    this.hud.setStreetVibe(this.street.vibeName);
    this.hud.setStadium(id);
    this.locker.setStadium(id);
    this.hud.canvas.dataset.stadium = id;
    this.hud.canvas.dataset.outline = effectiveOutline;
  }

  /** Reserved celebration trigger for touchdown endzone light burst (callable from MatchDomainEvent). */
  triggerEndzoneTouchdownFX(side: EndzoneSide, burstHex?: string): void {
    this.endzoneFX.triggerTouchdownBurst(side, burstHex);
  }

  /** Reserved celebration trigger for player diving into the endzone exterior foam pit! */
  triggerFoamPitCelebration(side: EndzoneSide, x = 0): void {
    this.foamSplash.triggerFoamPitDive(side, x);
  }

  dispose(): void {
    this.online.dispose();
    this.aiDebug.dispose();
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeBallStyle();
    cancelAnimationFrame(this.frame);
    this.abort.abort();
    this.capture.cancel();
    this.unsubNames?.();
    this.recordedAudio.dispose();
    this.disposeFullscreen?.();
    this.defensePreview.dispose();
    this.flagRibbons.dispose();
    this.turfDust.dispose();
    this.interceptionQte.dispose();
    if (!this.interceptionWave.parent) {
      this.interceptionWave.geometry.dispose();
      this.interceptionWave.material.dispose();
    }
    this.input.dispose();
    this.worldMap.dispose();
    this.onboarding.dispose();
    this.miniGames.dispose();
    this.impactDirector.dispose();
    this.openReplay.dispose();
    this.beginnerCoach.dispose();
    this.animeOverlay.dispose();
    this.highlightSwapper.dispose();
    this.highlightRecorder.reset();
    this.locker.dispose();
    this.hud.dispose();
    for (const a of this.actors) a.dispose();
    this.actors = [];
    if (this.asset) {
      characterAssetManager.disposeAll();
      this.asset = undefined;
    }
    this.street.dispose?.();
    this.ibl?.dispose();
    this.sydneyHdrIbl?.dispose();
    this.scene.environment = null;
    disposeTree(this.scene);
    this.scene.clear();
    document.getElementById("ff-perf")?.remove();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
