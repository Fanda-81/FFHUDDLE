import {
  ACESFilmicToneMapping,
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type Texture,
} from 'three';
import { mobileDevice } from '../../app/mobile_quality';
import { angleDelta, clamp, createPlayer, type PlayerState } from '../../core/simulation';
import { ActorView, loadActorAsset, type ActorAsset } from '../../render/actors';
import { getBallStyle, loadFootball } from '../../render/football';
import { createLightweightIBL } from '../../render/gamified_pbr';
import { disposeTree } from '../../render/resources';
import { loadSavedRosterLooks, type PlayerLook } from '../../render/wardrobe';
import { leaderboardService, type LeaderboardId, type SubmitScoreResult } from '../services/leaderboardService';
import { DRILL_DEFINITIONS, getDrillById, pointToSegmentDist, type DrillDefinition, type DrillId } from './drills';

export interface FootworkDrillOptions {
  onBack: () => void;
  onOpenLeaderboard: (boardId: LeaderboardId) => void;
  getActorAsset?: () => ActorAsset | undefined;
  getPlayerLook?: () => PlayerLook;
  getQbLook?: () => PlayerLook;
  getPlayerName?: () => string;
}

type DrillPhase = 'select' | 'countdown' | 'running' | 'ball_flight' | 'finished';
type CatchGrade = '完美接球' | '稳健接球' | '脱手';

interface DustPuff {
  mesh: Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

class DrillSynthAudio {
  private ctx: AudioContext | null = null;

  private ensure(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    return this.ctx;
  }

  whistle(duration = 0.24): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(2680, now);
    osc2.frequency.setValueAtTime(2745, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + duration + 0.02);
    osc2.stop(now + duration + 0.02);
  }

  cutBoost(perfect: boolean): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(perfect ? 520 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(perfect ? 940 : 480, now + 0.12);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  throwWhoosh(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.22);
    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  catchResult(success: boolean): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = success ? [523.25, 659.25, 783.99] : [220, 175];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = success ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + i * 0.07);
      gain.gain.setValueAtTime(0.09, now + i * 0.07);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.2);
    });
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

function makeTurfTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  // Mowed emerald stripes
  const stripeCount = 16;
  const stripeH = canvas.height / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#2e8b47' : '#277a3d';
    ctx.fillRect(0, i * stripeH, canvas.width, stripeH);
  }

  // Subtle turf grain
  let seed = 1337;
  for (let i = 0; i < 16000; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const x = seed % 1024;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const y = seed % 1024;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Sidelines
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(48, 24, canvas.width - 96, canvas.height - 48);

  // Yard lines & hash marks
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  for (let i = 1; i < stripeCount; i++) {
    const y = Math.round(i * stripeH);
    ctx.fillRect(52, y - 2, canvas.width - 104, 4);
    for (let h = 1; h <= 4; h++) {
      const hy = y - stripeH + (stripeH * h) / 5;
      ctx.fillRect(360, hy - 1, 20, 2);
      ctx.fillRect(canvas.width - 380, hy - 1, 20, 2);
    }
  }

  // Training Camp center stencil
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.font = '900 44px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FF-HUDDLE TRAINING CAMP', 0, 0);
  ctx.restore();

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class FootworkDrillGame {
  private readonly host: HTMLElement;
  private readonly opts: FootworkDrillOptions;
  private readonly root: HTMLDivElement;
  private readonly stageHost: HTMLDivElement;
  private readonly hudLayer: HTMLDivElement;
  private readonly popupLayer: HTMLDivElement;
  private readonly modalLayer: HTMLDivElement;

  private readonly audio = new DrillSynthAudio();
  private readonly abort = new AbortController();

  // Three.js scene
  private renderer?: WebGLRenderer;
  private scene?: Scene;
  private camera?: PerspectiveCamera;
  private ibl?: { envMap: Texture; dispose: () => void };
  private turfTex?: CanvasTexture;
  private drillPropsGroup?: Group;
  private dustGroup?: Group;

  // Reused FF-HUDDLE 3D assets
  private playerActor?: ActorView;
  private qbActor?: ActorView;
  private ballMesh?: Group;
  private playerState: PlayerState = createPlayer('drill_player', 'home', 0, 2);
  private qbState: PlayerState = createPlayer('drill_qb', 'home', 0, -9);

  // Dynamic visual references for active drill
  private coneRings: Mesh[] = [];
  private catchRingOuter?: Mesh;
  private catchRingFill?: Mesh;
  private catchRingTimer?: Mesh;
  private routeArrowMeshes: Mesh[] = [];
  private flightArcLine?: Line;
  private dustPuffs: DustPuff[] = [];
  private readonly tmpVec = new Vector3();
  private readonly tmpVec2 = new Vector3();
  private readonly ballStart = new Vector3();
  private readonly ballEnd = new Vector3();

  // Drill state
  private selectedDrill: DrillDefinition = DRILL_DEFINITIONS[0];
  private demoDriver?: (x:number,z:number,action:boolean)=>void;
  setDemoDriver(driver?: (x:number,z:number,action:boolean)=>void){
    if(!driver&&this.demoDriver){
      this.stickVec.x=this.stickVec.z=0;
      if(this.stickThumbEl)this.stickThumbEl.style.transform='';
    }
    this.demoDriver=driver;
  }
  private assistedRun=false;
  private phase: DrillPhase = 'select';
  private countdownSec = 0;
  private elapsedSec = 0;
  private nextConeIdx = 0;
  private perfectCuts = 0;
  private cutBurstTimer = 0;
  private cutAnimTimer = 0;
  private deviationSum = 0;
  private deviationSamples = 0;
  private flightElapsed = 0;
  private qbThrowTimer = 0;
  private catchPressedAt = -1;
  private catchGrade: CatchGrade = '脱手';
  private ballCaught = false;
  private catchAnimTimer = 0;
  private finishDelay = 0;
  private actionSerial = 1;

  // Inputs
  private readonly keys = new Set<string>();
  private stickVec = { x: 0, z: 0 };
  private stickPointerId: number | null = null;
  private stickCenter = { x: 0, y: 0 };

  // HUD refs
  private timerEl?: HTMLElement;
  private statusEl?: HTMLElement;
  private accuracyEl?: HTMLElement;
  private cutCountEl?: HTMLElement;
  private actionBtnEl?: HTMLButtonElement;
  private stickThumbEl?: HTMLElement;
  private stickBaseEl?: HTMLElement;

  // Loop
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private disposed = false;

  constructor(host: HTMLElement, opts: FootworkDrillOptions) {
    this.host = host;
    this.opts = opts;

    this.root = document.createElement('div');
    this.root.className = 'mg-screen mg-drill-screen';
    this.root.innerHTML = `
      <div class="mg-drill-canvas-host"></div>
      <div class="mg-drill-hud"></div>
      <div class="mg-drill-popups"></div>
      <div class="mg-drill-modal"></div>
    `;
    this.host.appendChild(this.root);

    this.stageHost = this.root.querySelector('.mg-drill-canvas-host') as HTMLDivElement;
    this.hudLayer = this.root.querySelector('.mg-drill-hud') as HTMLDivElement;
    this.popupLayer = this.root.querySelector('.mg-drill-popups') as HTMLDivElement;
    this.modalLayer = this.root.querySelector('.mg-drill-modal') as HTMLDivElement;

    this.bindGlobalEvents();
    this.renderDrillSelect();
    void this.initSceneAndAssets();
  }

  private getResolvedPlayerLook(): PlayerLook {
    if (this.opts.getPlayerLook) return this.opts.getPlayerLook();
    const looks = loadSavedRosterLooks();
    return looks[2] ?? looks[0];
  }

  private getResolvedQbLook(): PlayerLook {
    if (this.opts.getQbLook) return this.opts.getQbLook();
    const looks = loadSavedRosterLooks();
    return looks[0];
  }

  private async initSceneAndAssets(): Promise<void> {
    if (this.disposed) return;

    const scene = new Scene();
    scene.background = new Color('#9bd6fa');
    scene.fog = new Fog('#d8ecff', 28, 72);
    this.scene = scene;

    const width = Math.max(320, this.stageHost.clientWidth || window.innerWidth);
    const height = Math.max(240, this.stageHost.clientHeight || window.innerHeight);

    const camera = new PerspectiveCamera(46, width / height, 0.2, 120);
    camera.position.set(0, 8.6, 12.2);
    camera.lookAt(0, 0.8, 0);
    this.camera = camera;

    const renderer = new WebGLRenderer({ antialias: !mobileDevice(), powerPreference: 'high-performance' });
    const maxDpr = mobileDevice() ? 1.35 : 1.75;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    this.renderer = renderer;

    renderer.domElement.className = 'mg-drill-webgl';
    this.stageHost.appendChild(renderer.domElement);

    // Lightweight procedural IBL & compact shadow lights
    this.ibl = createLightweightIBL(renderer);
    scene.environment = this.ibl.envMap;

    const hemi = new HemisphereLight(0xfff6e5, 0x3b6e4c, 1.35);
    const ambient = new AmbientLight(0xffe9d2, 0.3);
    const sun = new DirectionalLight(0xfff0d4, 2.35);
    sun.position.set(-14, 22, 12);
    sun.castShadow = true;
    const shadowRes = mobileDevice() ? 512 : 1024;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 18, bottom: -18, near: 2, far: 60 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;
    scene.add(hemi, ambient, sun);

    // Lightweight turf pitch (zero city buildings)
    this.turfTex = makeTurfTexture();
    const turfMesh = new Mesh(
      new PlaneGeometry(26, 36),
      new MeshStandardMaterial({ map: this.turfTex, roughness: 0.92, metalness: 0.02 }),
    );
    turfMesh.rotation.x = -Math.PI / 2;
    turfMesh.receiveShadow = true;
    scene.add(turfMesh);

    // Outer stadium apron border
    const apron = new Mesh(
      new PlaneGeometry(68, 76),
      new MeshStandardMaterial({ color: 0x1e293b, roughness: 0.96, metalness: 0.0 }),
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.02;
    scene.add(apron);

    this.drillPropsGroup = new Group();
    this.dustGroup = new Group();
    scene.add(this.drillPropsGroup, this.dustGroup);

    // Reuse existing ActorAsset + Football from FF-HUDDLE
    try {
      const existing = this.opts.getActorAsset?.();
      const playerLook = this.getResolvedPlayerLook();
      const qbLook = this.getResolvedQbLook();
      const asset = existing ?? (await loadActorAsset(() => {}, [playerLook, qbLook]));
      if (this.disposed) return;

      const playerActor = new ActorView(asset, 0xf97316, 0, 0.008, playerLook.gender);
      playerActor.applyLook(playerLook);
      scene.add(playerActor.root);
      this.playerActor = playerActor;

      const qbActor = new ActorView(asset, 0x38bdf8, 0.35, 0.008, qbLook.gender);
      qbActor.applyLook(qbLook);
      scene.add(qbActor.root);
      this.qbActor = qbActor;

      const ball = await loadFootball(getBallStyle());
      if (this.disposed) {
        disposeTree(ball);
        return;
      }
      scene.add(ball);
      this.ballMesh = ball;
    } catch (err) {
      console.warn('[FootworkDrill] 3D asset load fallback:', err);
    }

    this.buildDrillProps(this.selectedDrill);
    this.resetActorsToDrillStart(this.selectedDrill);

    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  private clearDrillProps(): void {
    if (this.drillPropsGroup) {
      disposeTree(this.drillPropsGroup);
      this.drillPropsGroup.clear();
    }
    this.coneRings = [];
    this.routeArrowMeshes = [];
    this.catchRingOuter = undefined;
    this.catchRingFill = undefined;
    this.catchRingTimer = undefined;
    this.flightArcLine = undefined;
  }

  private buildDrillProps(drill: DrillDefinition): void {
    this.clearDrillProps();
    if (!this.drillPropsGroup) return;
    const group = this.drillPropsGroup;

    // 1. InstancedMesh Orange Cones (body + base + reflective stripe)
    const count = drill.cones.length;
    const coneGeo = new ConeGeometry(0.24, 0.56, 12);
    const coneMat = new MeshStandardMaterial({ color: 0xff5a00, roughness: 0.45, metalness: 0.05 });
    const coneInst = new InstancedMesh(coneGeo, coneMat, count);
    coneInst.castShadow = true;

    const baseGeo = new BoxGeometry(0.56, 0.06, 0.56);
    const baseMat = new MeshStandardMaterial({ color: 0x111827, roughness: 0.8 });
    const baseInst = new InstancedMesh(baseGeo, baseMat, count);

    const collarGeo = new CylinderGeometry(0.11, 0.16, 0.1, 12);
    const collarMat = new MeshBasicMaterial({ color: 0xf8fafc });
    const collarInst = new InstancedMesh(collarGeo, collarMat, count);

    const mtx = new Matrix4();
    drill.cones.forEach((pt, idx) => {
      mtx.makeTranslation(pt.x, 0.31, pt.z);
      coneInst.setMatrixAt(idx, mtx);
      mtx.makeTranslation(pt.x, 0.03, pt.z);
      baseInst.setMatrixAt(idx, mtx);
      mtx.makeTranslation(pt.x, 0.38, pt.z);
      collarInst.setMatrixAt(idx, mtx);

      // Luminous foot checkpoint ring around each cone
      const ring = new Mesh(
        new RingGeometry(0.85, 1.18, 32),
        new MeshBasicMaterial({
          color: idx === 0 ? 0xfacc15 : 0xf97316,
          side: DoubleSide,
          transparent: true,
          opacity: idx === 0 ? 0.92 : 0.45,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pt.x, 0.035, pt.z);
      group.add(ring);
      this.coneRings.push(ring);
    });
    coneInst.instanceMatrix.needsUpdate = true;
    baseInst.instanceMatrix.needsUpdate = true;
    collarInst.instanceMatrix.needsUpdate = true;
    group.add(coneInst, baseInst, collarInst);

    // 2. Glowing dashed path line + directional chevron arrows
    const pathNodes = [
      { x: drill.start.x, z: drill.start.z },
      ...drill.cones,
      { x: drill.catchZone.x, z: drill.catchZone.z },
    ];

    const linePts: Vector3[] = pathNodes.map((p) => new Vector3(p.x, 0.055, p.z));
    const lineGeo = new BufferGeometry().setFromPoints(linePts);
    const lineMat = new LineDashedMaterial({
      color: 0x38f8ff,
      dashSize: 0.45,
      gapSize: 0.28,
      transparent: true,
      opacity: 0.85,
    });
    const pathLine = new Line(lineGeo, lineMat);
    pathLine.computeLineDistances();
    group.add(pathLine);

    // Directional chevron arrows along each segment
    const arrowGeo = new ConeGeometry(0.24, 0.46, 3);
    arrowGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < pathNodes.length - 1; i++) {
      const a = pathNodes[i];
      const b = pathNodes[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      const yaw = Math.atan2(dx, dz);
      const steps = Math.max(1, Math.floor(dist / 2.2));
      for (let s = 1; s <= steps; s++) {
        const u = s / (steps + 1);
        const arrow = new Mesh(
          arrowGeo,
          new MeshBasicMaterial({
            color: i === pathNodes.length - 2 ? 0xfacc15 : 0x22d3ee,
            transparent: true,
            opacity: 0.85,
            depthWrite: false,
          }),
        );
        arrow.position.set(a.x + dx * u, 0.06, a.z + dz * u);
        arrow.rotation.y = yaw;
        arrow.scale.set(1, 0.15, 1);
        arrow.userData.phase = i * 1.1 + s * 0.5;
        group.add(arrow);
        this.routeArrowMeshes.push(arrow);
      }
    }

    // 3. Target Catch Zone Ring + Inner Fill + Flight Sync Ring
    const cz = drill.catchZone;
    const outer = new Mesh(
      new RingGeometry(cz.radius - 0.18, cz.radius, 40),
      new MeshBasicMaterial({
        color: 0xfacc15,
        side: DoubleSide,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.set(cz.x, 0.04, cz.z);
    group.add(outer);
    this.catchRingOuter = outer;

    const fill = new Mesh(
      new RingGeometry(0.05, cz.radius - 0.18, 36),
      new MeshBasicMaterial({
        color: 0x22c55e,
        side: DoubleSide,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      }),
    );
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(cz.x, 0.032, cz.z);
    group.add(fill);
    this.catchRingFill = fill;

    const timerRing = new Mesh(
      new RingGeometry(cz.radius - 0.12, cz.radius, 40),
      new MeshBasicMaterial({
        color: 0xffffff,
        side: DoubleSide,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      }),
    );
    timerRing.rotation.x = -Math.PI / 2;
    timerRing.position.set(cz.x, 0.05, cz.z);
    group.add(timerRing);
    this.catchRingTimer = timerRing;

    // 4. QB throwing mat marker
    const qbPad = new Mesh(
      new RingGeometry(0.55, 0.78, 28),
      new MeshBasicMaterial({ color: 0x38bdf8, side: DoubleSide, transparent: true, opacity: 0.72, depthWrite: false }),
    );
    qbPad.rotation.x = -Math.PI / 2;
    qbPad.position.set(drill.qbPos.x, 0.035, drill.qbPos.z);
    group.add(qbPad);
  }

  private resetActorsToDrillStart(drill: DrillDefinition): void {
    this.playerState = createPlayer('drill_player', 'home', drill.start.x, drill.start.z);
    this.playerState.yaw = drill.start.yaw;
    this.playerState.lastIntentYaw = drill.start.yaw;
    this.playerState.defenseBackpedal = drill.startsWithBackpedal;
    this.playerState.lookTarget = { x: drill.qbPos.x, z: drill.qbPos.z };

    this.qbState = createPlayer('drill_qb', 'home', drill.qbPos.x, drill.qbPos.z);
    this.qbState.yaw = Math.atan2(drill.start.x - drill.qbPos.x, drill.start.z - drill.qbPos.z);
    this.qbState.motion = 'idle';

    this.nextConeIdx = 0;
    this.perfectCuts = 0;
    this.cutBurstTimer = 0;
    this.cutAnimTimer = 0;
    this.deviationSum = 0;
    this.deviationSamples = 0;
    this.elapsedSec = 0;
    this.flightElapsed = 0;
    this.qbThrowTimer = 0;
    this.catchPressedAt = -1;
    this.catchGrade = '脱手';
    this.ballCaught = false;
    this.catchAnimTimer = 0;
    this.finishDelay = 0;

    if (this.flightArcLine) {
      this.flightArcLine.removeFromParent();
      this.flightArcLine.geometry.dispose();
      (this.flightArcLine.material as LineBasicMaterial).dispose();
      this.flightArcLine = undefined;
    }

    this.playerActor?.update(this.playerState, 0.016);
    this.qbActor?.update(this.qbState, 0.016);
    if (this.ballMesh && this.qbActor) {
      this.qbActor.grip(this.tmpVec);
      this.ballMesh.position.copy(this.tmpVec);
      this.ballMesh.visible = true;
    }
  }

  private renderDrillSelect(): void {
    this.phase = 'select';
    this.hudLayer.innerHTML = '';
    this.popupLayer.innerHTML = '';

    this.modalLayer.innerHTML = `
      <div class="mg-drill-select-shell">
        <header class="mg-topbar">
          <button type="button" class="mg-btn mg-btn-ghost" data-act="back">← 返回训练营</button>
          <div class="mg-topbar-title">
            <span class="mg-kicker">NFL COMBINE · 3D 脚步与接球实战</span>
            <h2>实景训练场 · 选择训练科目</h2>
          </div>
          <button type="button" class="mg-btn mg-btn-navy" data-act="lb">🏆 科目榜单</button>
        </header>

        <div class="mg-drill-cards">
          ${DRILL_DEFINITIONS.map(
            (d) => `
            <article class="mg-drill-card ${d.id === this.selectedDrill.id ? 'active' : ''}" data-drill="${d.id}">
              <div class="mg-drill-card-head">
                <span class="mg-mode-pill">${d.badge}</span>
                <span class="mg-drill-par">目标参考 ${d.parTimeSec.toFixed(1)}s</span>
              </div>
              <h3>${d.name}</h3>
              <div class="mg-drill-en">${d.englishName}</div>
              <p>${d.summary}</p>
              <div class="mg-drill-tip">💡 ${d.tip}</div>
              <button type="button" class="mg-btn mg-btn-orange mg-btn-full" data-start="${d.id}">开始本科目训练</button>
            </article>`,
          ).join('')}
        </div>

        <div class="mg-drill-controls-note">
          <span><strong>PC 操作：</strong>WASD / 方向键移动，空格键触发「急停变向 / 精准接球」</span>
          <span><strong>手机操作：</strong>左下虚拟摇杆跑位，右下大按钮触发「急停变向 → 接球！」</span>
        </div>
      </div>
    `;

    this.modalLayer.querySelector('[data-act="back"]')?.addEventListener('click', () => this.opts.onBack());
    this.modalLayer.querySelector('[data-act="lb"]')?.addEventListener('click', () => {
      this.opts.onOpenLeaderboard(this.selectedDrill.boardId);
    });
    this.modalLayer.querySelectorAll<HTMLElement>('[data-drill]').forEach((card) => {
      card.addEventListener('click', () => {
        const id = card.dataset.drill as DrillId;
        this.selectedDrill = getDrillById(id);
        this.buildDrillProps(this.selectedDrill);
        this.resetActorsToDrillStart(this.selectedDrill);
        this.modalLayer.querySelectorAll('[data-drill]').forEach((el) => el.classList.remove('active'));
        card.classList.add('active');
      });
    });
    this.modalLayer.querySelectorAll<HTMLButtonElement>('[data-start]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.start as DrillId;
        this.startDrill(id);
      });
    });
  }

  private startDrill(id: DrillId): void {
    this.selectedDrill = getDrillById(id);
    this.buildDrillProps(this.selectedDrill);
    this.resetActorsToDrillStart(this.selectedDrill);
    this.modalLayer.innerHTML = '';
    this.popupLayer.innerHTML = '';
    this.renderPlayHud();

    this.assistedRun=false;
    this.phase = 'countdown';
    this.countdownSec = 1.6;
    this.updateStatusBanner('准备起跑… 听哨出发！');
  }

  private renderPlayHud(): void {
    const drill = this.selectedDrill;
    this.hudLayer.innerHTML = `
      <div class="mg-drill-top-hud">
        <button type="button" class="mg-btn mg-btn-ghost mg-btn-sm" data-act="menu">← 换科目</button>
        <div class="mg-drill-telemetry">
          <div class="mg-tele-pill">
            <span>科目</span>
            <strong>${drill.name}</strong>
          </div>
          <div class="mg-tele-pill accent">
            <span>用时</span>
            <strong data-ref="timer">0.00s</strong>
          </div>
          <div class="mg-tele-pill">
            <span>路线精准</span>
            <strong data-ref="acc">100%</strong>
          </div>
          <div class="mg-tele-pill">
            <span>完美急停</span>
            <strong data-ref="cuts">0</strong>
          </div>
        </div>
        <button type="button" class="mg-btn mg-btn-navy mg-btn-sm" data-act="restart">↻ 重来</button>
      </div>

      <div class="mg-drill-status-banner" data-ref="status">准备起跑…</div>

      <div class="mg-drill-touch-controls">
        <div class="mg-drill-stick mg-drill-stick-left" data-ref="stick-base" aria-label="移动摇杆">
          <i></i>
          <span data-ref="stick-thumb"><em></em></span>
        </div>
        <button type="button" class="mg-drill-stick mg-drill-stick-right" data-ref="action-btn" aria-label="点击变向或接球">
          <i></i>
          <span><em></em></span>
          <b class="mg-stick-hint" data-ref="action-hint">点击变向</b>
        </button>
      </div>
    `;

    this.timerEl = this.hudLayer.querySelector('[data-ref="timer"]') as HTMLElement;
    this.statusEl = this.hudLayer.querySelector('[data-ref="status"]') as HTMLElement;
    this.accuracyEl = this.hudLayer.querySelector('[data-ref="acc"]') as HTMLElement;
    this.cutCountEl = this.hudLayer.querySelector('[data-ref="cuts"]') as HTMLElement;
    this.actionBtnEl = this.hudLayer.querySelector('[data-ref="action-btn"]') as HTMLButtonElement;
    this.stickBaseEl = this.hudLayer.querySelector('[data-ref="stick-base"]') as HTMLElement;
    this.stickThumbEl = this.hudLayer.querySelector('[data-ref="stick-thumb"]') as HTMLElement;

    this.hudLayer.querySelector('[data-act="menu"]')?.addEventListener('click', () => {
      this.renderDrillSelect();
    });
    this.hudLayer.querySelector('[data-act="restart"]')?.addEventListener('click', () => {
      this.startDrill(this.selectedDrill.id);
    });

    this.actionBtnEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.triggerActionKey();
    });

    this.bindVirtualStick();
  }

  private bindVirtualStick(): void {
    const base = this.stickBaseEl;
    if (!base) return;
    const maxR = 42;

    const updateStick = (clientX: number, clientY: number) => {
      const dx = clientX - this.stickCenter.x;
      const dy = clientY - this.stickCenter.y;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, maxR);
      const nx = dist > 4 ? (dx / dist) * (clamped / maxR) : 0;
      const ny = dist > 4 ? (dy / dist) * (clamped / maxR) : 0;
      this.stickVec.x = nx;
      this.stickVec.z = ny;
      if (this.stickThumbEl) {
        this.stickThumbEl.style.transform = `translate(${(nx * maxR).toFixed(1)}px, ${(ny * maxR).toFixed(1)}px)`;
      }
    };

    const resetStick = () => {
      this.stickPointerId = null;
      this.stickVec.x = 0;
      this.stickVec.z = 0;
      if (this.stickThumbEl) {
        this.stickThumbEl.style.transform = 'translate(0px, 0px)';
      }
    };

    base.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      base.setPointerCapture(e.pointerId);
      this.stickPointerId = e.pointerId;
      const rect = base.getBoundingClientRect();
      this.stickCenter.x = rect.left + rect.width / 2;
      this.stickCenter.y = rect.top + rect.height / 2;
      updateStick(e.clientX, e.clientY);
    });
    base.addEventListener('pointermove', (e) => {
      if (this.stickPointerId !== e.pointerId) return;
      updateStick(e.clientX, e.clientY);
    });
    base.addEventListener('pointerup', (e) => {
      if (this.stickPointerId === e.pointerId) resetStick();
    });
    base.addEventListener('pointercancel', (e) => {
      if (this.stickPointerId === e.pointerId) resetStick();
    });
  }

  private bindGlobalEvents(): void {
    const sig = this.abort.signal;
    window.addEventListener(
      'keydown',
      (e) => {
        if (this.phase === 'select' || this.phase === 'finished') return;
        const code = e.code;
        if (
          code === 'KeyW' ||
          code === 'KeyA' ||
          code === 'KeyS' ||
          code === 'KeyD' ||
          code === 'ArrowUp' ||
          code === 'ArrowDown' ||
          code === 'ArrowLeft' ||
          code === 'ArrowRight' ||
          code === 'Space'
        ) {
          e.preventDefault();
        }
        if (code === 'Space' && !e.repeat) {
          this.triggerActionKey();
        }
        this.keys.add(code);
      },
      { signal: sig },
    );

    window.addEventListener(
      'keyup',
      (e) => {
        this.keys.delete(e.code);
      },
      { signal: sig },
    );

    window.addEventListener(
      'resize',
      () => {
        this.handleResize();
      },
      { signal: sig },
    );
  }

  private handleResize(): void {
    if (!this.renderer || !this.camera) return;
    const width = Math.max(320, this.stageHost.clientWidth || window.innerWidth);
    const height = Math.max(240, this.stageHost.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private updateStatusBanner(text: string): void {
    if (this.statusEl) this.statusEl.textContent = text;
  }

  private setActionButtonMode(mode: 'cut' | 'catch'): void {
    if (!this.actionBtnEl) return;
    const hint = this.actionBtnEl.querySelector('[data-ref="action-hint"]');
    if (mode === 'catch') {
      this.actionBtnEl.classList.add('is-catch');
      if (hint) hint.textContent = '点击接球';
    } else {
      this.actionBtnEl.classList.remove('is-catch');
      if (hint) hint.textContent = '点击变向';
    }
  }

  private spawnPopup(text: string, variant: 'perfect' | 'good' | 'catch' | 'miss'): void {
    const el = document.createElement('div');
    el.className = `mg-float-pop pop-${variant}`;
    el.textContent = text;
    this.popupLayer.appendChild(el);
    window.setTimeout(() => el.remove(), 950);
  }

  private spawnDustBurst(x: number, z: number): void {
    if (!this.dustGroup) return;
    const geo = new SphereGeometry(0.08, 6, 6);
    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI * 2 * i) / 10 + Math.random() * 0.4;
      const spd = 1.2 + Math.random() * 2.1;
      const mat = new MeshBasicMaterial({
        color: i % 2 === 0 ? 0xfef08a : 0xd9f99d,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new Mesh(geo, mat);
      mesh.position.set(x, 0.12, z);
      this.dustGroup.add(mesh);
      this.dustPuffs.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 1.4 + Math.random() * 1.4,
        vz: Math.sin(ang) * spd,
        life: 0,
        maxLife: 0.36 + Math.random() * 0.16,
      });
    }
  }

  private triggerActionKey(): void {
    if (this.phase === 'running') {
      const cone = this.selectedDrill.cones[this.nextConeIdx];
      if (!cone) return;
      const dist = Math.hypot(this.playerState.position.x - cone.x, this.playerState.position.z - cone.z);
      if (dist <= 1.85) {
        this.clearCurrentCone(true);
      } else {
        // Minor burst juke anywhere
        this.triggerCutVisual(false);
      }
    } else if (this.phase === 'ball_flight') {
      const cz = this.selectedDrill.catchZone;
      const dist = Math.hypot(this.playerState.position.x - cz.x, this.playerState.position.z - cz.z);
      if (dist <= cz.radius + 0.65) {
        this.catchPressedAt = this.flightElapsed;
        this.spawnPopup('锁定接球！', 'good');
        this.audio.cutBoost(false);
      }
    }
  }

  private triggerCutVisual(perfect: boolean): void {
    this.cutBurstTimer = perfect ? 0.5 : 0.25;
    this.cutAnimTimer = 0.38;
    const kind =
      this.selectedDrill.id === 'slalom'
        ? this.nextConeIdx % 2 === 0
          ? 'juke'
          : 'hop_right'
        : this.playerState.velocity.x < 0
          ? 'cut_right'
          : 'cut_left';
    this.playerState.visual = {
      kind,
      elapsed: 0,
      serial: ++this.actionSerial,
    };
    this.audio.cutBoost(perfect);
    this.spawnDustBurst(this.playerState.position.x, this.playerState.position.z);
  }

  private clearCurrentCone(perfect: boolean): void {
    const idx = this.nextConeIdx;
    const ring = this.coneRings[idx];
    if (ring) {
      const mat = ring.material as MeshBasicMaterial;
      mat.color.setHex(0x22c55e);
      mat.opacity = 0.85;
    }

    if (perfect) {
      this.perfectCuts += 1;
      if (this.cutCountEl) this.cutCountEl.textContent = String(this.perfectCuts);
      this.spawnPopup('PERFECT CUT! +150', 'perfect');
    } else {
      this.spawnPopup('CUT!', 'good');
    }
    this.triggerCutVisual(perfect);

    this.nextConeIdx += 1;
    if (this.nextConeIdx < this.selectedDrill.cones.length) {
      const nextRing = this.coneRings[this.nextConeIdx];
      if (nextRing) {
        const mat = nextRing.material as MeshBasicMaterial;
        mat.color.setHex(0xfacc15);
        mat.opacity = 0.95;
      }
      const nextLabel = this.selectedDrill.cones[this.nextConeIdx].label || `桶 ${this.nextConeIdx + 1}`;
      this.updateStatusBanner(`冲向 ${nextLabel}！`);
    } else {
      // Cleared final cone -> QB launches pass!
      this.launchQbPass();
    }
  }

  private launchQbPass(): void {
    this.phase = 'ball_flight';
    this.flightElapsed = 0;
    this.playerState.defenseBackpedal = false;
    this.setActionButtonMode('catch');

    if (this.selectedDrill.id === 'backpedal') {
      this.audio.whistle(0.22);
      this.spawnPopup('响哨！前冲抄截！', 'perfect');
    } else {
      this.audio.throwWhoosh();
      this.spawnPopup('四分卫出球！冲向接球区！', 'catch');
    }
    this.updateStatusBanner('四分卫已出手！冲入金色光圈按「接球！」');

    // Trigger QB throw clip
    this.qbThrowTimer = 0.65;
    this.qbState.visual = {
      kind: 'pass_right',
      elapsed: 0,
      serial: ++this.actionSerial,
    };

    // Ball flight trajectory
    if (this.qbActor) {
      this.qbActor.grip(this.ballStart);
    } else {
      this.ballStart.set(this.selectedDrill.qbPos.x, 1.85, this.selectedDrill.qbPos.z);
    }
    this.ballEnd.set(this.selectedDrill.catchZone.x, 1.25, this.selectedDrill.catchZone.z);

    // Build luminous 3D flight arc preview
    if (this.scene) {
      const arcPts: Vector3[] = [];
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const px = this.ballStart.x + (this.ballEnd.x - this.ballStart.x) * u;
        const pz = this.ballStart.z + (this.ballEnd.z - this.ballStart.z) * u;
        const arcH = 3.2 * Math.sin(Math.PI * u);
        const py = this.ballStart.y + (this.ballEnd.y - this.ballStart.y) * u + arcH;
        arcPts.push(new Vector3(px, py, pz));
      }
      const geo = new BufferGeometry().setFromPoints(arcPts);
      const mat = new LineDashedMaterial({
        color: 0xfacc15,
        dashSize: 0.35,
        gapSize: 0.22,
        transparent: true,
        opacity: 0.85,
      });
      const line = new Line(geo, mat);
      line.computeLineDistances();
      this.scene.add(line);
      this.flightArcLine = line;
    }

    if (this.catchRingOuter && this.catchRingFill) {
      (this.catchRingOuter.material as MeshBasicMaterial).opacity = 0.98;
      (this.catchRingFill.material as MeshBasicMaterial).opacity = 0.32;
    }
  }

  private resolveCatchArrival(): void {
    const cz = this.selectedDrill.catchZone;
    const dist = Math.hypot(this.playerState.position.x - cz.x, this.playerState.position.z - cz.z);
    const inRing = dist <= cz.radius + 0.35;
    const pressedNearArrival =
      this.catchPressedAt >= 0 &&
      Math.abs(this.selectedDrill.flightDurationSec - this.catchPressedAt) <= 0.55;

    if (inRing && pressedNearArrival) {
      this.catchGrade = '完美接球';
      this.ballCaught = true;
      this.spawnPopup('PERFECT CATCH! +300', 'perfect');
      this.audio.catchResult(true);
    } else if (inRing) {
      this.catchGrade = '稳健接球';
      this.ballCaught = true;
      this.spawnPopup('SOLID CATCH! +200', 'catch');
      this.audio.catchResult(true);
    } else {
      this.catchGrade = '脱手';
      this.ballCaught = false;
      this.spawnPopup('脱手！差一步到达光圈', 'miss');
      this.audio.catchResult(false);
    }

    this.audio.whistle(0.32);

    if (this.ballCaught) {
      this.catchAnimTimer = 0.6;
      this.playerState.visual = {
        kind: 'catch',
        elapsed: 0,
        serial: ++this.actionSerial,
      };
    }

    this.phase = 'finished';
    this.finishDelay = 0.72;
    this.updateStatusBanner(this.ballCaught ? '终场哨响！本轮训练完成！' : '球落地，本轮结束！');
  }

  private readMoveInput(): { x: number; z: number } {
    let x = this.stickVec.x;
    let z = this.stickVec.z;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z += 1;
    const mag = Math.hypot(x, z);
    if (mag > 1) {
      x /= mag;
      z /= mag;
    }
    return { x, z };
  }

  private computeRouteAccuracy(): number {
    if (this.deviationSamples === 0) return 100;
    const avgDev = this.deviationSum / this.deviationSamples;
    return Math.round(clamp(100 - avgDev * 22, 35, 100));
  }

  private computeFinalScore(accuracyPct: number): number {
    const drill = this.selectedDrill;
    const timeBonus = Math.round(clamp((drill.parTimeSec + 4.5 - this.elapsedSec) * 110, 120, 720));
    const accBonus = Math.round(accuracyPct * 4.5);
    const cutBonus = this.perfectCuts * 150;
    const catchBonus = this.catchGrade === '完美接球' ? 300 : this.catchGrade === '稳健接球' ? 200 : 0;
    return Math.max(0, timeBonus + accBonus + cutBonus + catchBonus);
  }

  private async showSettlement(): Promise<void> {
    const accuracyPct = this.computeRouteAccuracy();
    const totalScore = this.computeFinalScore(accuracyPct);
    const drill = this.selectedDrill;
    const playerName = this.opts.getPlayerName?.() || '你 (YOU)';

    const lbResult: SubmitScoreResult | undefined = this.assistedRun ? undefined : await leaderboardService.submitScore(
      drill.boardId,
      totalScore,
      playerName,
      `${this.elapsedSec.toFixed(2)}s · ${this.catchGrade}`,
    );

    if (this.disposed) return;

    let rankBadge = '已自动上榜';
    if (lbResult && lbResult.previousRank !== null && lbResult.rank < lbResult.previousRank) {
      rankBadge = `↑ 上升 ${lbResult.previousRank - lbResult.rank} 名`;
    } else if (lbResult?.isNewBest) {
      rankBadge = '★ 刷新个人纪录 PB';
    }

    this.modalLayer.innerHTML = `
      <div class="mg-drill-result-card">
        <div class="mg-drill-result-head">
          <span class="mg-mode-pill">${drill.badge} · ${drill.name}</span>
          <h2>训练科目结算</h2>
        </div>

        <div class="mg-drill-result-grid">
          <div class="mg-stat-box">
            <span>本轮用时</span>
            <strong>${this.elapsedSec.toFixed(2)}s</strong>
            <small>参考 ${drill.parTimeSec.toFixed(1)}s</small>
          </div>
          <div class="mg-stat-box">
            <span>路线精准度</span>
            <strong>${accuracyPct}%</strong>
            <small>贴合荧光路径</small>
          </div>
          <div class="mg-stat-box">
            <span>完美急停</span>
            <strong>${this.perfectCuts} / ${drill.cones.length}</strong>
            <small>桶位爆发次数</small>
          </div>
          <div class="mg-stat-box">
            <span>接球评价</span>
            <strong class="${this.ballCaught ? 'accent-ok' : 'accent-miss'}">${this.catchGrade}</strong>
            <small>终点落点闭环</small>
          </div>
        </div>

        <div class="mg-drill-score-bar">
          <div>
            <span>综合总分</span>
            <strong>${totalScore}</strong>
          </div>
          <div>
            <span>${lbResult?'科目榜单排名':'AI'}</span>
            <strong>${lbResult?'#'+lbResult.rank:'AI DEMO'}</strong>
            <small class="mg-rank-up">${lbResult?rankBadge:""}</small>
          </div>
        </div>

        <div class="mg-result-actions">
          <button type="button" class="mg-btn mg-btn-orange" data-act="retry">再来一轮</button>
          <button type="button" class="mg-btn mg-btn-navy" data-act="switch">切换科目</button>
          <button type="button" class="mg-btn mg-btn-ghost" data-act="lb">🏆 查看榜单</button>
          <button type="button" class="mg-btn mg-btn-ghost" data-act="hub">返回训练营</button>
        </div>
      </div>
    `;

    this.modalLayer.querySelector('[data-act="retry"]')?.addEventListener('click', () => {
      this.startDrill(this.selectedDrill.id);
    });
    this.modalLayer.querySelector('[data-act="switch"]')?.addEventListener('click', () => {
      this.renderDrillSelect();
    });
    this.modalLayer.querySelector('[data-act="lb"]')?.addEventListener('click', () => {
      this.opts.onOpenLeaderboard(this.selectedDrill.boardId);
    });
    this.modalLayer.querySelector('[data-act="hub"]')?.addEventListener('click', () => {
      this.opts.onBack();
    });
  }

  private stepSimulation(dt: number, nowSec: number): void {
    const drill = this.selectedDrill;

    // Animate route chevron pulse
    for (const arrow of this.routeArrowMeshes) {
      const ph = Number(arrow.userData.phase ?? 0);
      const pulse = 0.55 + 0.45 * Math.sin(nowSec * 5.2 - ph);
      (arrow.material as MeshBasicMaterial).opacity = pulse;
    }

    // Update dust puffs
    for (let i = this.dustPuffs.length - 1; i >= 0; i--) {
      const p = this.dustPuffs[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.mesh.removeFromParent();
        (p.mesh.material as MeshBasicMaterial).dispose();
        this.dustPuffs.splice(i, 1);
      } else {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.vy -= 5.8 * dt;
        const u = 1 - p.life / p.maxLife;
        (p.mesh.material as MeshBasicMaterial).opacity = u * 0.85;
        p.mesh.scale.setScalar(0.6 + (1 - u) * 1.1);
      }
    }

    // Countdown before GO whistle
    if (this.phase === 'countdown') {
      this.countdownSec -= dt;
      if (this.countdownSec <= 0) {
        this.phase = 'running';
        this.audio.whistle(0.2);
        this.setActionButtonMode('cut');
        const firstLabel = drill.cones[0]?.label || '桶 1';
        this.updateStatusBanner(
          drill.startsWithBackpedal ? `GO！面向四分卫倒退至 ${firstLabel}！` : `GO！冲向 ${firstLabel}！`,
        );
        this.spawnPopup('GO!!', 'perfect');
      } else {
        this.updateStatusBanner(`准备起跑… ${Math.ceil(this.countdownSec)}`);
      }
    }

    // Active movement during running & ball_flight
    if (this.phase === 'running' || this.phase === 'ball_flight') {
      this.elapsedSec += dt;
      if (this.timerEl) this.timerEl.textContent = `${this.elapsedSec.toFixed(2)}s`;

      if(this.demoDriver){
        this.assistedRun=true;
        const cone=this.phase==='running'?drill.cones[this.nextConeIdx]:undefined;
        const goal=cone??drill.catchZone;
        const dx=goal.x-this.playerState.position.x,dz=goal.z-this.playerState.position.z;
        const distance=Math.hypot(dx,dz), scale=1/Math.max(1,distance);
        const action=cone?distance<1.6:distance<drill.catchZone.radius&&
          this.flightElapsed>=drill.flightDurationSec*.82&&this.catchPressedAt<0;
        this.stickVec.x=dx*scale;this.stickVec.z=dz*scale;
        if(this.stickThumbEl)this.stickThumbEl.style.transform='translate('+this.stickVec.x*42+'px,'+this.stickVec.z*42+'px)';
        this.demoDriver(this.stickVec.x,this.stickVec.z,action);
        if(action)this.triggerActionKey();
      }
      const input = this.readMoveInput();
      const inputMag = Math.hypot(input.x, input.z);

      const isBackpedal = this.phase === 'running' && drill.startsWithBackpedal;
      this.playerState.defenseBackpedal = isBackpedal;

      const baseMaxSpeed = isBackpedal ? 4.35 : 6.85;
      const burstBonus = this.cutBurstTimer > 0 ? 1.85 : 0;
      const targetSpeed = inputMag > 0.08 ? (baseMaxSpeed + burstBonus) * inputMag : 0;

      const targetVx = input.x * targetSpeed;
      const targetVz = input.z * targetSpeed;
      const accelRate = this.cutBurstTimer > 0 ? 16 : 10.5;
      const blend = Math.min(1, dt * accelRate);

      const prevVx = this.playerState.velocity.x;
      const prevVz = this.playerState.velocity.z;
      this.playerState.velocity.x += (targetVx - this.playerState.velocity.x) * blend;
      this.playerState.velocity.z += (targetVz - this.playerState.velocity.z) * blend;

      this.playerState.position.x = clamp(this.playerState.position.x + this.playerState.velocity.x * dt, -10.5, 10.5);
      this.playerState.position.z = clamp(this.playerState.position.z + this.playerState.velocity.z * dt, -11.5, 11.5);
      this.playerState.speed = Math.hypot(this.playerState.velocity.x, this.playerState.velocity.z);

      // Yaw & procedural banking roll
      const prevYaw = this.playerState.yaw;
      if (isBackpedal) {
        // Lock facing toward QB while backpedaling!
        const qbYaw = Math.atan2(drill.qbPos.x - this.playerState.position.x, drill.qbPos.z - this.playerState.position.z);
        this.playerState.yaw += angleDelta(this.playerState.yaw, qbYaw) * Math.min(1, dt * 14);
      } else if (this.playerState.speed > 0.35) {
        const moveYaw = Math.atan2(this.playerState.velocity.x, this.playerState.velocity.z);
        this.playerState.yaw += angleDelta(this.playerState.yaw, moveYaw) * Math.min(1, dt * 13);
      }
      const dYaw = angleDelta(prevYaw, this.playerState.yaw);
      this.playerState.yawRate = dYaw / Math.max(dt, 0.001);
      this.playerState.turn = clamp(this.playerState.yawRate * 0.25, -1, 1);
      const prevSpeed = Math.hypot(prevVx, prevVz);
      this.playerState.longitudinalAccel = (this.playerState.speed - prevSpeed) / Math.max(dt, 0.001);
      this.playerState.movementPhase = this.playerState.speed > 0.4 ? 'cruising' : 'idle';
      this.playerState.lookTarget = { x: drill.qbPos.x, z: drill.qbPos.z };

      // Sample route deviation accuracy
      const prevNode =
        this.nextConeIdx === 0
          ? drill.start
          : this.nextConeIdx <= drill.cones.length
            ? drill.cones[this.nextConeIdx - 1]
            : drill.cones[drill.cones.length - 1];
      const nextNode =
        this.nextConeIdx < drill.cones.length ? drill.cones[this.nextConeIdx] : drill.catchZone;
      const dev = pointToSegmentDist(
        this.playerState.position.x,
        this.playerState.position.z,
        prevNode.x,
        prevNode.z,
        nextNode.x,
        nextNode.z,
      );
      this.deviationSum += dev;
      this.deviationSamples += 1;
      if (this.accuracyEl) this.accuracyEl.textContent = `${this.computeRouteAccuracy()}%`;

      // Auto-clear active cone on footstep contact
      if (this.phase === 'running') {
        const cone = drill.cones[this.nextConeIdx];
        if (cone) {
          const dist = Math.hypot(this.playerState.position.x - cone.x, this.playerState.position.z - cone.z);
          if (dist <= 1.25) {
            // Check if player made a crisp sharp turn or burst inside the cone
            const sharpCut = Math.abs(this.playerState.yawRate) > 3.2;
            this.clearCurrentCone(sharpCut);
          }
        }
      }

      // Ball flight update
      if (this.phase === 'ball_flight') {
        this.flightElapsed += dt;
        const u = clamp(this.flightElapsed / drill.flightDurationSec, 0, 1);

        if (this.catchRingTimer) {
          const scale = Math.max(0.15, 1.35 - u * 1.05);
          this.catchRingTimer.scale.setScalar(scale);
          (this.catchRingTimer.material as MeshBasicMaterial).opacity = 0.85;
        }

        if (this.ballMesh) {
          const px = this.ballStart.x + (this.ballEnd.x - this.ballStart.x) * u;
          const pz = this.ballStart.z + (this.ballEnd.z - this.ballStart.z) * u;
          const arcH = 3.2 * Math.sin(Math.PI * u);
          const py = this.ballStart.y + (this.ballEnd.y - this.ballStart.y) * u + arcH;
          this.ballMesh.position.set(px, py, pz);

          // Orient nose along tangent + spiral spin
          const nextU = Math.min(1, u + 0.02);
          const nx = this.ballStart.x + (this.ballEnd.x - this.ballStart.x) * nextU;
          const nz = this.ballStart.z + (this.ballEnd.z - this.ballStart.z) * nextU;
          const ny =
            this.ballStart.y +
            (this.ballEnd.y - this.ballStart.y) * nextU +
            3.2 * Math.sin(Math.PI * nextU);
          this.tmpVec2.set(nx, ny, nz);
          this.ballMesh.lookAt(this.tmpVec2);
          this.ballMesh.rotateZ(this.flightElapsed * 18);
        }

        if (u >= 1) {
          this.resolveCatchArrival();
        }
      }
    } else if (this.phase === 'finished') {
      // Decelerate smoothly after whistle
      this.playerState.velocity.x *= Math.max(0, 1 - dt * 7);
      this.playerState.velocity.z *= Math.max(0, 1 - dt * 7);
      this.playerState.position.x += this.playerState.velocity.x * dt;
      this.playerState.position.z += this.playerState.velocity.z * dt;
      this.playerState.speed = Math.hypot(this.playerState.velocity.x, this.playerState.velocity.z);
      this.playerState.movementPhase = this.playerState.speed > 0.35 ? 'cruising' : 'idle';

      if (this.finishDelay > 0) {
        this.finishDelay -= dt;
        if (this.finishDelay <= 0) {
          void this.showSettlement();
        }
      }
    }

    // Action timers
    if (this.cutBurstTimer > 0) this.cutBurstTimer = Math.max(0, this.cutBurstTimer - dt);
    if (this.cutAnimTimer > 0) {
      this.cutAnimTimer -= dt;
      if (this.playerState.visual) {
        this.playerState.visual.elapsed += dt;
        if (this.cutAnimTimer <= 0) this.playerState.visual = undefined;
      }
    }
    if (this.catchAnimTimer > 0) {
      this.catchAnimTimer -= dt;
      if (this.playerState.visual) {
        this.playerState.visual.elapsed += dt;
        if (this.catchAnimTimer <= 0) this.playerState.visual = undefined;
      }
    }
    if (this.qbThrowTimer > 0) {
      this.qbThrowTimer -= dt;
      if (this.qbState.visual) {
        this.qbState.visual.elapsed += dt;
        if (this.qbThrowTimer <= 0) this.qbState.visual = undefined;
      }
    }

    // QB continuously faces the player
    const qbTargetYaw = Math.atan2(
      this.playerState.position.x - this.qbState.position.x,
      this.playerState.position.z - this.qbState.position.z,
    );
    this.qbState.yaw += angleDelta(this.qbState.yaw, qbTargetYaw) * Math.min(1, dt * 8);

    // Update 3D ActorViews
    this.playerActor?.update(this.playerState, dt);
    this.qbActor?.update(this.qbState, dt);

    // Keep ball attached to QB before throw, or to Player after catch
    if (this.ballMesh) {
      if (this.phase === 'select' || this.phase === 'countdown' || this.phase === 'running') {
        if (this.qbActor) {
          this.qbActor.grip(this.tmpVec);
          this.ballMesh.position.copy(this.tmpVec);
        }
      } else if (this.phase === 'finished' && this.ballCaught && this.playerActor) {
        this.playerActor.grip(this.tmpVec, 'two');
        this.ballMesh.position.copy(this.tmpVec);
      }
    }

    // Smooth Combine follow camera
    if (this.camera) {
      const targetCamX = clamp(this.playerState.position.x * 0.45, -4.5, 4.5);
      const targetCamZ = clamp(this.playerState.position.z + 9.2, 2.5, 16.5);
      const targetCamY = 8.4;
      this.camera.position.x += (targetCamX - this.camera.position.x) * Math.min(1, dt * 5.5);
      this.camera.position.y += (targetCamY - this.camera.position.y) * Math.min(1, dt * 5.5);
      this.camera.position.z += (targetCamZ - this.camera.position.z) * Math.min(1, dt * 5.5);

      const lookX = this.playerState.position.x * 0.55;
      const lookZ = (this.playerState.position.z + drill.qbPos.z * 0.42) * 0.72;
      this.camera.lookAt(lookX, 0.9, lookZ);
    }
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    this.stepSimulation(dt, nowMs / 1000);
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
    this.rafId = window.requestAnimationFrame(this.loop);
  };

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.audio.dispose();

    this.playerActor?.dispose();
    this.qbActor?.dispose();
    this.playerActor = undefined;
    this.qbActor = undefined;

    if (this.ballMesh) {
      disposeTree(this.ballMesh);
      this.ballMesh = undefined;
    }
    if (this.flightArcLine) {
      this.flightArcLine.geometry.dispose();
      (this.flightArcLine.material as LineBasicMaterial).dispose();
      this.flightArcLine = undefined;
    }
    for (const p of this.dustPuffs) {
      (p.mesh.material as MeshBasicMaterial).dispose();
    }
    this.dustPuffs = [];

    if (this.scene) {
      disposeTree(this.scene);
      this.scene.clear();
      this.scene = undefined;
    }
    this.ibl?.dispose();
    this.turfTex?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer?.domElement.remove();
    this.renderer = undefined;

    this.root.remove();
  }
}
