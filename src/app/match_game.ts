import { receptionGrip } from '../logic/receiving';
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
import { ActorView, loadActorAsset, type ActorAsset } from '../render/actors';
import { loadFootball, getBallStyle, setFootballStyle, subscribeBallStyle } from '../render/football';
import {snapProgress, SNAP_RECEIVE_SECONDS} from '../core/ball_motion';
import { disposeTree } from '../render/resources';
import { buildStreet, type StreetScene } from '../render/street';
import { SHENZHEN_CAMERA, ShenzhenBay } from '../render/shenzhen_bay';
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
import { FieldAudioBackend } from '../ui/sfx_backend';
import { DroppedFlagsFX, EndzoneLightFX, EndzonePylons, FoamPitSplash, PassTrail, TouchdownCelebration, type EndzoneSide } from '../render/vfx';
import {
  applyRosterLookChange,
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
    opacity: 0.72,
    side: DoubleSide,
    depthWrite: false,
  });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  return { mesh, positions };
}

function updateRouteRibbon(ribbon: RouteRibbon, poly: readonly Vec2[]): void {
  const pos = ribbon.positions;
  const sampled: Vec2[] = [];
  if (poly.length >= 2) {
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
  private camera = new PerspectiveCamera(44, 1, 0.1, 520);
  private renderer: WebGLRenderer;
  private hud: MatchHud;
  private locker: LockerRoomOverlay;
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
  private droppedFlagsFX = new DroppedFlagsFX();
  private lastDroppedCount = 0;
  private disposeFullscreen?: () => void;
  private perfPolicy: PerformancePolicy;
  private playerNames: PlayerNames;
  private announcementBus: AnnouncementBus;
  private matchStats: MatchStats;
  private unsubNames?: () => void;
  private sfx = new FieldAudioBackend();
  private settlementShown = false;
  // Wave 3 Replay Engine (bounded 10s@30Hz recorder + interpolated player + dual broadcast/cinematic cameras)
  private replayRecorder = new ReplayRecorder({ seconds: 10, sampleHz: 30, maxPlayers: 10 });
  private replayPlayer = new ReplayPlayer();
  private replayCamera = new ReplayCameraController({ sideline: 1, transitionSeconds: 0.65 });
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
  private landingRing: Mesh;
  private ballShadow: Mesh;
  private previous = new Float32Array(30);
  private demoTargets:HTMLElement[]=[];
  private markers: Marker[] = Array.from({ length: 5 }, (_, id) => ({ id, x: 0, y: 0, visible: false, eligible: false, openness: 0 }));
  private charging?: { id: number; startMs: number };
  private ctx: CanvasRenderingContext2D;
  private projected = new Vector3();
  private grip = new Vector3();
  private snapOrigin = new Vector3();
  private ballScratch = new Vector3();
  private readonly perfEnabled = new URLSearchParams(location.search).get("perf") === "1";
  private perfStamp=0;private perfFrames=0;
  private snapReleased=false;
  private lastGrip = new Vector3();
  private flightCorrection = new Vector3();
  private lastOwner: number | null = null;
  private priorSerial = -1;
  private lastScoreTotal = 0;
  private target = new Vector3();
  private look = new Vector3();
  private currentLook = new Vector3(0, 0.5, 9);
  private cameraFocus = 17;
  private cameraZoom = 1.0;
  private cameraZoomTarget = 1.0;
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
  private lastPossession: 'home' | 'away' = 'home';
  private possessionGlide = 0;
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
    this.input = new MatchInput(this.hud.left, this.hud.right, this.hud.canvas);
    // Desktop mouse wheel + mobile 2-finger pinch gentle tactical zoom (clamped so outer ground edges never appear!)
    const zoomEl = this.hud.canvas;
    const clampZoom = (z: number) => Math.max(0.86, Math.min(1.34, z));
    zoomEl.addEventListener(
      'wheel',
      (e: WheelEvent) => {
        if (this.hud.paused) return;
        e.preventDefault();
        const factor = Math.exp(e.deltaY * 0.0014);
        this.cameraZoomTarget = clampZoom(this.cameraZoomTarget * factor);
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
          this.cameraZoomTarget = clampZoom(this.pinchStartZoom * (this.pinchStartDist / cur));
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
    this.renderer = new WebGLRenderer({
      canvas: this.hud.canvas,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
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
    this.scene.add(sun, this.pylons.root, this.passTrail.root, this.tdVfx.root, this.endzoneFX.root, this.foamSplash.root, this.droppedFlagsFX.root);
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

    this.landingRing = new Mesh(
      new RingGeometry(0.42, 0.7, 28),
      new MeshBasicMaterial({ color: 0xffe44d, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.landingRing.rotation.x = -Math.PI / 2;
    this.landingRing.position.y = 0.078;
    this.landingRing.visible = false;
    this.scene.add(this.landingRing);

    this.ballShadow = new Mesh(
      new CircleGeometry(0.28, 16),
      new MeshBasicMaterial({ color: 0x291a4d, transparent: true, opacity: 0.45, depthWrite: false }),
    );
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.072;
    this.ballShadow.visible = false;
    this.scene.add(this.ballShadow);

    // Thick 3D Route Ribbons + Arrowheads (matching tactic_routes.SLOT_COLORS)
    for (let i = 0; i < 4; i++) {
      const ribbon = createRouteRibbon(ROUTE_COLORS[i]);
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
    this.hud.onOffensePlay = (id) => {
      if(this.online.team){this.online.choose(id);return;}
      this.match?.setOffensePlay(id);
      if (this.match) {
        this.rebuildRouteLines(this.match);
        this.hud.update(this.match);
      }
    };
    this.hud.onDefensePlan = (id) => {
      if(this.online.team){this.online.choose(id);return;}
      this.match?.setDefensePlan(id);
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
    this.hud.onSfxVolume = (v) => {
      this.sfx.setSfxVolume(v);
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
      if(this.entry?.onReturnToLobby&&!this.online.team){this.entry.onReturnToLobby();return;}
      this.hud.paused = true;
      this.input.reset();
      this.charging = undefined;
      this.accumulator = 0;
      this.worldMap.open(this.stadiumId);
    };
    this.hud.onLangChange = (lang) => {
      this.worldMap.setLang(lang);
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
      const shenzhen = this.street instanceof ShenzhenBay ? this.street : undefined;
      if (shenzhen) {
        this.shenzhenSuspended = true;
        shenzhen.suspend();
      }
      try {
        this.locker.open(this.asset, this.rosterLooks, offset + Math.min(4, this.match.controlled));
      } catch (error) {
        this.shenzhenSuspended = false;
        shenzhen?.resume();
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
      this.shenzhenSuspended = false;
      if (!this.disposed && this.street instanceof ShenzhenBay) this.street.resume();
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
      this.droppedFlagsFX.clear();
      this.lastDroppedCount = 0;
      this.charging = undefined;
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
      this.droppedFlagsFX.clear();
      this.lastDroppedCount = 0;
      this.charging = undefined;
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
    this.resize();
  }

  timeScale=1;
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
  closeDemoPanels(){this.hud.close();this.locker.close();}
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
  async start(): Promise<void> {
    this.frame = requestAnimationFrame((t) => this.loop(t));
    try {
      const [asset, ball] = await Promise.all([loadActorAsset((t) => this.hud.progress(t), [...this.rosterLooks,{...this.rosterLooks[0],gender:'female',outfit:1}]), loadFootball()]);
      if (this.disposed) {
        disposeTree(asset.model);
        disposeTree(ball);
        return;
      }
      this.asset = asset;
      this.ball = ball;
      setFootballStyle(ball,getBallStyle());
      this.scene.add(ball);
      this.match = new MatchSimulation(new Map(asset.manifest.clips.map((c) => [c.name, c])));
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
      this.match.onAudioCue = (effect, playerIndex) => {
        const gender = this.actors[playerIndex]?.gender ?? 'male';
        if(effect==='flag')this.recordedAudio.cue('velcro');
        else if(effect==='touchdown')this.recordedAudio.cue('touchdown');
        else this.sfx.trigger(effect, gender);
      };
      if (new URLSearchParams(location.search).get('side') === 'defense') this.match.restart('away');
      const homeOffset = this.activeRosterOffset();
      for (let i = 0; i < 10; i++) {
        if (this.disposed) return;
        const homeLook = i < 5 ? this.rosterLooks[homeOffset + i] : undefined;
        const gender = homeLook ? homeLook.gender : i === 7 || i === 9 ? 'female' : 'male';
        const a = new ActorView(asset, i < 5 ? 0x35e4ff : 0xff5a8a, i / 10, 0.0085, gender);
        if (homeLook) a.applyLook(homeLook);
        else a.setTeam('away');
        this.actors.push(a);
        this.scene.add(a.root);
        a.update(this.match.players[i], 0);
        if (i % 2 === 1) await new Promise((r) => setTimeout(r, 0));
      }
      this.applyAiContrastStyle();
      this.storePrevious();
      this.rebuildRouteLines(this.match);
      this.budget();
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
      ? SHENZHEN_CAMERA[compact ? 'compact' : 'desktop'].fov : (compact ? 38 : 44);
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
    const baseR = compact ? 12.5 : 15.5;
    const pulse = 0.5 + 0.5 * Math.sin(m.totalTime * 6.5);
    const nowMs = performance.now();
    const ownTeam=this.online.team??'home';
    const defending = m.possession !== ownTeam;

    if (this.charging && !defending) {
      const held = nowMs - this.charging.startMs;
      if (!this.online.team&&!m.eligible(this.charging.id)) {
        this.charging = undefined;
      } else if (held >= PASS_CHARGE.maxMs) {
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
      marker.y = (-this.projected.y * 0.5 + 0.5) * viewportHeight() - (compact ? 10 : 14);
      marker.eligible = this.online.team ? !defending && m.phase==='live' && m.owner===m.controlled && index!==m.owner : m.eligible(index);
      marker.openness = marker.eligible && !this.online.team ? m.receiverOpenness(index) : 0;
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
      const palette = SLOT_PALETTE[i];
      const label = defending ? DEF_SLOT_BY_INDEX[i] : m.rbIndex === i && m.rbTask !== 'none' ? 'RB' : OFF_BADGES[i];
      const r = active ? baseR : baseR * 0.86;
      const pillHalfW = label.length >= 3 ? r + 6 : label.length === 2 ? r + 3 : r;

      // Downward pointer stem toward the player's head
      ctx.beginPath();
      ctx.moveTo(marker.x - 5, marker.y + r - 1);
      ctx.lineTo(marker.x + 5, marker.y + r - 1);
      ctx.lineTo(marker.x, marker.y + r + 7);
      ctx.closePath();
      ctx.fillStyle = active ? '#1b1230' : 'rgba(27, 18, 48, 0.55)';
      ctx.fill();

      const drawShape = (cx: number, cy: number, hw: number, hr: number) => {
        ctx.beginPath();
        if (hw > hr + 0.5) ctx.roundRect(cx - hw, cy - hr, hw * 2, hr * 2, hr);
        else ctx.arc(cx, cy, hr, 0, Math.PI * 2);
      };

      // Pulsing halo (vivid green on wide-open receiver, gold on active controlled defender)
      if (active) {
        drawShape(marker.x, marker.y, pillHalfW + 3.5 + pulse * 3.5, r + 3.5 + pulse * 3.5);
        ctx.strokeStyle = isControlled
          ? `rgba(255, 228, 77, ${(0.72 - pulse * 0.3).toFixed(2)})`
          : wideOpen
            ? `rgba(74, 240, 145, ${(0.88 - pulse * 0.25).toFixed(2)})`
            : `${palette.halo}${(0.68 - pulse * 0.38).toFixed(2)})`;
        ctx.lineWidth = wideOpen || isControlled ? 3.2 : 2.3;
        ctx.stroke();
      }

      // Hard offset shadow
      drawShape(marker.x + 2, marker.y + 3, pillHalfW, r);
      ctx.fillStyle = active ? 'rgba(24, 15, 46, 0.85)' : 'rgba(24, 15, 46, 0.38)';
      ctx.fill();

      // Main color-coded disc / defense position pill
      ctx.save();
      ctx.globalAlpha = active ? 1 : 0.78;
      drawShape(marker.x, marker.y, pillHalfW, r);
      ctx.fillStyle = isControlled ? '#ffe44d' : palette.fill;
      ctx.fill();
      ctx.lineWidth = active ? 2.6 : 2;
      ctx.strokeStyle = '#1b1230';
      ctx.stroke();

      // Bright inner rim highlight
      drawShape(marker.x, marker.y, pillHalfW - 3, r - 3);
      ctx.strokeStyle = isControlled ? 'rgba(255,255,255,0.75)' : wideOpen ? '#86ff9f' : palette.rim;
      ctx.lineWidth = wideOpen ? 2.2 : active ? 1.6 : 1.1;
      ctx.stroke();

      // Centered slot/position label sharing exact projection center
      ctx.font = `900 ${label.length >= 3 ? (compact ? 9.5 : 11) : compact ? 11 : 13}px "Arial Black", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isControlled ? '#1b1230' : '#ffffff';
      ctx.fillText(label, marker.x, marker.y + 0.5);
      ctx.restore();

      // FF Pass Charge radial arc when holding a receiver badge
      if (this.charging && this.charging.id === i) {
        const ratio = chargeFromHoldMs(nowMs - this.charging.startMs);
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, r + 6.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.08, ratio));
        ctx.strokeStyle = ratio >= 0.5 ? '#ff5b45' : '#f2ff6e';
        ctx.lineWidth = 4;
        ctx.stroke();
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
    this.passTrail.clear();this.pylons.reset();this.tdVfx.clear();this.droppedFlagsFX.clear();this.lastDroppedCount=0;
    if (this.street instanceof ShenzhenBay) this.street.resetPylons();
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
    if (current.gender !== look.gender) {
      this.scene.remove(current.root);
      current.dispose();
      const next = new ActorView(this.asset, 0x35e4ff, actorIndex / 10, 0.0085, look.gender);
      next.applyLook(look);
      this.actors[actorIndex] = next;
      this.scene.add(next.root);
      if (this.match) next.update(this.match.players[actorIndex], 0);
    } else {
      current.applyLook(look);
    }
  }

  /** Applies Codex's contrast-checked AI uniform + greyish semi-transparent ghost look on players 5..9. */
  private applyAiContrastStyle(): void {
    this.hud.setHomeTeamIdentity((OUTFIT_PRESETS[this.rosterLooks[0]?.outfit??0]??OUTFIT_PRESETS[0]).id);
    const homeOutfit = OUTFIT_PRESETS[this.rosterLooks[0]?.outfit ?? 0] ?? OUTFIT_PRESETS[0];
    if(this.awayKit!==undefined){
      for(let i=5;i<10;i++)this.actors[i]?.applyLook({...this.rosterLooks[i-5],gender:this.actors[i].gender,outfit:this.awayKit,number:10+(i-5)*7});
      return;
    }
    const aiColors = chooseAiUniform({ primary: homeOutfit.jerseyBg, secondary: homeOutfit.accent });
    for (let i = 5; i < 10; i++) {
      this.actors[i]?.setAiGhostStyle(aiColors.primary, aiColors.secondary);
    }
  }

  private rebuildRouteLines(m: MatchSimulation): void {
    for (let i = 0; i < 4; i++) {
      updateRouteRibbon(this.routes[i], m.routeWaypoints(i + 1));
    }
  }

  private updatePerf():void {
    if(!this.perfEnabled)return;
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
      rawDt = this.last ? (now - this.last) / 1000 : 0,
      dt = Math.min(0.1, rawDt)*this.timeScale;
    this.poseUpdates = 0;
    this.simSteps = 0;
    this.last = now;
    const m = this.match, online=!!this.online.team;
    if(m&&online)this.online.apply(m,now,dt);
    if(online&&(this.hud.paused||this.portrait||document.hidden))this.online.controls({move:{x:0,z:0},sprint:false});
    const active = this.ready && m && !this.hud.paused && !this.portrait && !document.hidden && !this.replayActive;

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
      let g;
      while ((g = this.input.gesture()) !== undefined) {
        if(online)this.online.gesture(g);else m.queueGesture(g);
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
        this.input.read(this.intent);
        const screen = m.direction(m.possession) < 0 ? 1 : -1;
        this.intent.move.x *= screen;
        this.intent.move.z *= screen;
        m.step({[m.slotIndex(m.controlled)]:{moveX:this.intent.move.x,moveY:this.intent.move.z,sprint:this.intent.sprint,action:'none'}});
        this.simSteps++;
        this.accumulator -= STEP;
      }
      }
      if (this.priorSerial !== m.playSerial) {
        this.priorSerial = m.playSerial;
        this.storePrevious();
        this.input.reset();
        this.charging = undefined;
        this.pylons.reset();
        this.passTrail.clear();
        this.droppedFlagsFX.clear();
        this.lastDroppedCount = 0;
        for (const a of this.actors) {
          a.reset();
          a.setFlagSides(true, true);
        }
        this.lastOwner = null;
        this.rebuildRouteLines(m);
      }

      // Sync Codex's 2-flag state machine -> 3D dropped flags on turf + carrier's remaining L/R flags
      while (this.lastDroppedCount < m.droppedFlags.length) {
        const drop = m.droppedFlags[this.lastDroppedCount++];
        this.droppedFlagsFX.spawn(drop.x, drop.y, drop.z, drop.side === 'left' ? 0xfacc15 : 0xf97316);
      }
      if (m.owner !== null) {
        this.actors[m.owner]?.setFlagSides(m.carrierFlags.leftFlag, m.carrierFlags.rightFlag);
      }

      // Drain Codex AnnouncementBus (extended "#number name" callouts) & step gendered SFX AudioRouter
      for (const notice of this.announcementBus.drain()) {
        this.hud.showAnnouncement(notice);
      }
      this.sfx.step(dt, false);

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
      }

      if (this.pylons.root.visible) this.pylons.update(m.players, dt);
      if (this.street instanceof ShenzhenBay) this.street.updatePylons(dt, m);

      if (this.ball) {
        if(online){
          this.ball.position.set(m.ball.x,m.ball.y,m.ball.z);
          if(this.online.phase===MatchPhase.LIVE_PLAY&&m.owner===null)this.ball.rotateZ(dt*15);
        }else if (m.owner !== null) {
          const holder = m.players[m.owner];
          this.actors[m.owner].grip(this.grip, holder.duck ? 'two' : receptionGrip(holder.visual?.kind));
          if (m.phase === 'ready' || (m.phase === 'live' && m.owner === m.quarterback && m.snapElapsed < m.snapReceiveSeconds)) {
            const centerActor = this.actors[m.offenseBase + 1];
            const pSnap = m.phase === 'ready' ? 0 : snapProgress(m.snapElapsed * SNAP_RECEIVE_SECONDS / m.snapReceiveSeconds);
            if(pSnap === 0){centerActor.grip(this.snapOrigin, 'two');this.snapReleased=false;}
            else if(!this.snapReleased){centerActor.grip(this.snapOrigin,'two');this.snapReleased=true;}
            this.ball.position.lerpVectors(this.snapOrigin, this.grip, pSnap);
            this.ball.position.y += Math.sin(pSnap * Math.PI) * 0.12;
            this.ball.rotation.set(0.3, m.players[m.owner].yaw, m.snapElapsed * 24);
          } else {
            this.ball.position.copy(this.grip);
            this.ball.rotation.set(0.2, m.players[m.owner].yaw, Math.PI / 8);
          }
          this.lastGrip.copy(this.grip);
        } else {
          if (this.lastOwner !== null) this.flightCorrection.copy(this.lastGrip).sub(this.ballScratch.set(m.ball.x, m.ball.y, m.ball.z));
          const blend = m.flight ? Math.max(0, 1 - m.flight.elapsed / 0.14) : 0;
          this.ball.position.set(m.ball.x, m.ball.y, m.ball.z).addScaledVector(this.flightCorrection, blend);
          if (m.flight) {
            const v=sampleGodotPass(m.flight.from,m.flight.to,m.flight.duration,m.flight.elapsed,m.flight.drag,m.flight.gravityScale).velocity;
            this.ball.lookAt(this.ball.position.x+v.x,this.ball.position.y+v.y,this.ball.position.z+v.z);
            this.ball.rotateZ(-m.flight.elapsed*Math.PI*2*8);
          }
        }
        this.lastOwner = m.owner;
        this.ball.visible = m.phase !== 'dead' && m.phase !== 'over';
      }

      const inFlight = m.phase === 'flight';
      if (this.ball) this.passTrail.update(inFlight, this.ball.position, dt, m.totalTime);
      if (inFlight && m.flight) {
        this.landingRing.visible = true;
        this.landingRing.position.set(m.flight.to.x, 0.078, m.flight.to.z);
        const s = 0.88 + 0.16 * Math.sin(m.totalTime * 12);
        this.landingRing.scale.set(s, s, 1);
        this.ballShadow.visible = true;
        this.ballShadow.position.set(m.ball.x, 0.072, m.ball.z);
        const shadowScale = Math.max(0.55, 1.15 - m.ball.y * 0.14);
        this.ballShadow.scale.set(shadowScale, shadowScale, 1);
      } else {
        this.landingRing.visible = false;
        this.ballShadow.visible = false;
      }

      this.tdVfx.update(dt, m.totalTime);
      this.endzoneFX.update(dt, m.totalTime);
      this.foamSplash.update(dt);
      this.droppedFlagsFX.update(dt);

      // Replay mechanism disabled
      for (const r of this.routes) r.mesh.visible = !online && m.possession === 'home' && m.phase === 'ready';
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
      // Always keep attacking team driving bottom -> top of screen:
      // - Player on Offense: attacks upward from bottom of screen
      // - Player on Defense: smoothly orbits 180° so defenders face downward toward bottom of screen!
      const desiredAzimuth = m.direction(this.online.team??m.possession) < 0 ? 0 : Math.PI;
      const p = m.players[m.controlled];
      const focus = m.phase === 'ready' ? m.los : m.phase === 'flight' ? (m.ball.z + p.position.z) * 0.5 : p.position.z;
      const compact = viewportHeight() <= 520;
      const bay = this.streetKind === 'shenzhen' ? SHENZHEN_CAMERA[compact ? 'compact' : 'desktop'] : undefined;
      const dist = bay?.distance ?? (compact ? 20 : 24);
      const height = bay?.height ?? (compact ? 18 : 21);
      const lookAhead = bay?.lookAhead ?? (compact ? 8 : 10);

      if (!this.cameraInitialized) {
        this.cameraInitialized = true;
        this.cameraAzimuth = this.cameraOrbitFrom = this.cameraOrbitTo = desiredAzimuth;
        this.cameraOrbitT = 1;
        this.lastPossession = m.possession;
        this.cameraFocus = focus;
        this.currentLook.set(0, 0.5, focus - Math.cos(desiredAzimuth) * lookAhead);
        this.camera.position.set(Math.sin(desiredAzimuth) * dist, height, focus + Math.cos(desiredAzimuth) * dist);
        this.camera.lookAt(this.currentLook);
      } else {
        // Trigger smooth 180° orbital sweep when field direction flips (1H <-> 2H)
        if (Math.abs(desiredAzimuth - this.cameraOrbitTo) > 0.01) {
          this.cameraOrbitFrom = this.cameraAzimuth;
          this.cameraOrbitTo = desiredAzimuth;
          this.cameraOrbitT = 0;
        }
        // Trigger smooth broadcast rotation glide when possession flips (Offense <-> Defense)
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
        this.cameraZoom += (this.cameraZoomTarget - this.cameraZoom) * (1 - Math.exp(-dt * 8.5));
        const zFactor = this.cameraZoom;
        const zoomDist = dist * zFactor;
        const effAzimuth = this.cameraAzimuth + glideArc * (m.possession === 'away' ? 0.38 : -0.38);
        const camY = height * (1 + (zFactor - 1) * 0.65) + Math.max(orbitArc * 3.8, glideArc * 2.4);

        const focusRate = this.possessionGlide > 0 || this.cameraOrbitT < 1 ? 2.1 : 3.2;
        this.cameraFocus += (focus - this.cameraFocus) * (1 - Math.exp(-dt * focusRate));
        this.target.set(
          Math.sin(effAzimuth) * zoomDist,
          camY,
          this.cameraFocus + Math.cos(effAzimuth) * zoomDist,
        );
        this.look.set(
          Math.sin(effAzimuth) * -2.2,
          0.5,
          this.cameraFocus - Math.cos(effAzimuth) * lookAhead,
        );
        const camLerp = 1 - Math.exp(-dt * (this.possessionGlide > 0 || this.cameraOrbitT < 1 ? 3.2 : 4.6));
        this.camera.position.lerp(this.target, camLerp);
        this.currentLook.lerp(this.look, 1 - Math.exp(-dt * 4.8));
        this.camera.lookAt(this.currentLook);
      }
      // Sync field yardage numbers, endzone text & center logo 180° upright with camera azimuth!
      this.street.setFlipped(Math.cos(this.cameraAzimuth) < 0);
      if (this.ready && this.actors.length === 10) this.drawMarkers();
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
    this.sfx.stopAll();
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
    saveSelectedStadium(id);
    const meta = getStadiumMeta(id);
    const desiredKind = id === 'shenzhen' || isCityStadium(id) ? id : 'classic';
    const effectiveOutline: OutlineMode = this.outlineMode;

    if (desiredKind !== this.streetKind) {
      if (this.street) {
        this.scene.remove(this.street.root);
        if (this.street.dispose) this.street.dispose();
        else disposeTree(this.street.root);
      }
      if (id === 'shenzhen') {
        this.street = new ShenzhenBay(this.scene, this.renderer, this.hud.canvas.parentElement!, mobileDevice(),
          new URLSearchParams(location.search).get('skyDebug') === '1');
      } else {
        this.street = isCityStadium(id) ? buildCityStadium(id, effectiveOutline, this.perfPolicy) : buildStreet();
        this.street.root.scale.set(FIELD.halfWidth / 10, 1, FIELD.halfLength / 16.5);
      }
      this.streetKind = desiredKind;
      this.cameraInitialized = false;
      this.updateCameraFov();
      this.street.applyPerformancePolicy(this.perfPolicy);
      this.scene.add(this.street.root);
    }

    const isShenzhen = this.street instanceof ShenzhenBay;
    this.pylons.root.visible = this.endzoneFX.root.visible = this.foamSplash.root.visible = !isShenzhen;
    if (!isShenzhen) this.ibl ??= createLightweightIBL(this.renderer);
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
    this.sfx.dispose();
    this.recordedAudio.dispose();
    this.disposeFullscreen?.();
    this.droppedFlagsFX.dispose();
    this.input.dispose();
    this.worldMap.dispose();
    this.onboarding.dispose();
    this.miniGames.dispose();
    this.locker.dispose();
    this.hud.dispose();
    for (const a of this.actors) a.dispose();
    if (this.asset) {
      disposeTree(this.asset.model);
      if (this.asset.femaleModel) disposeTree(this.asset.femaleModel);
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
