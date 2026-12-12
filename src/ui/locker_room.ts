import {MOBILE_DPR_MAX,mobileDevice} from '../app/mobile_quality';
import {loadOriginalUniformImages} from '../render/wardrobe';
import {viewportWidth,viewportHeight} from '../app/viewport';
import {BALL_STYLES, getBallStyle, setBallStyle, loadFootball, setFootballStyle, subscribeBallStyle} from '../render/football';
import type { Group } from 'three';
import {
  ACESFilmicToneMapping,
  AmbientLight,
  CircleGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { MotionKind } from '../contracts';
import { ActorView, type ActorAsset } from '../render/actors';
import { characterAssetManager, type CharacterLod } from '../assets/CharacterAssetManager';
import { chooseContrastFlagColor, FlagRibbonSystem, type FlagActorKinematics } from '../physics/FlagRibbonSim';
import { buildLockerBackdropScene } from '../render/locker_backdrop';
import { disposeTree } from '../render/resources';
import { getStadiumMeta, type StadiumId } from './stadiums';
import { shareOotdCollage } from './screenshot';
import {
  applyRosterLookChange,
  BOTTOM_STYLES,
  GLOVE_STYLES,
  HAIR_COLORS,
  hairStylesForGender,
  HEADGEAR_STYLES,
  OUTFIT_PRESETS,
  rosterFacesForGender,
  SHOE_STYLES,
  TOP_STYLES,
  type PlayerGender,
  type PlayerLook,
} from '../render/wardrobe';

const SLOT_TITLES = ['QB', 'C', 'X', 'Y', 'Z', 'LB', 'CB1', 'CB2', 'SS', 'FS'] as const;

const ARROW_LEFT_SVG = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M29 6L9 20L29 34L24 20Z" fill="currentColor" stroke="#1b1230" stroke-width="4" stroke-linejoin="round"/></svg>`;
const ARROW_RIGHT_SVG = `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M11 6L31 20L11 34L16 20Z" fill="currentColor" stroke="#1b1230" stroke-width="4" stroke-linejoin="round"/></svg>`;

/**
 * Full-screen BFCM-inspired 3D Locker Room customizer:
 * - Pastel lavender studio stage (#dcd0f8) + centered rotatable 3D player (Male/Female real wardrobe.blend models)
 * - 4 flanking comic < > arrow rows (Hair & Santa Hat, Top Style, Bottom & Socks, Shoes)
 * - Right-hand compact inspector for Team Outfit Color (syncs all 5 home players, includes original FLAMES & LUG),
 *   independent Jersey Number (0–99), expanded 14 Hair Colors, and Gloves
 * - Bottom RANDOM + 恢复默认 (RESET) + DONE buttons, persisting live to localStorage & 3D pitch!
 */
export class LockerRoomOverlay {
  private previewBall?:Group;
  private unsubscribeBallStyle=subscribeBallStyle(id=>{if(this.previewBall)setFootballStyle(this.previewBall,id);});
  private root: HTMLElement;
  private bgCanvas: HTMLCanvasElement;
  private bgRenderer?: WebGLRenderer;
  private bgScene?: Scene;
  private bgCamera?: PerspectiveCamera;
  private stadiumId: StadiumId = 'xmas';
  private canvas: HTMLCanvasElement;
  private renderer?: WebGLRenderer;
  private scene?: Scene;
  private camera?: PerspectiveCamera;
  private stageDisc?: Mesh;
// @studio-start
  private trailerRimLight?: DirectionalLight;
  private trailerFillLight?: DirectionalLight;
  private trailerRunway = false;
// @studio-end
  private previewActor?: ActorView;
  private previewFlags?: FlagRibbonSystem;
  private readonly previewFlagKin: [FlagActorKinematics] = [
    {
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
    },
  ];
  private previewGender?: PlayerGender;
  private previewLod: CharacterLod = 'field';
  private hqLoadToken = 0;
  private previewClip: MotionKind = 'reveal_2';
  private asset?: ActorAsset;
  private looks: PlayerLook[] = [];
  private selectedSlot = 0;
  private activeRow = 0;
  private yaw = 0.08;
  private dragging = false;
  private lastPointerX = 0;
  private raf = 0;
  private lastFrame = 0;
  private visible = false;
  private catalogueReady=false;
  private abort = new AbortController();
  private canvasAbort=new AbortController();

  onChange: (slot: number, look: PlayerLook, teamOutfitChanged: boolean) => void = () => {};
  onRename: (slot: number, name: string) => void = () => {};
  getPlayerName: (slot: number) => string = (slot) => `球员 ${slot + 1}`;
  onResetDefaults: () => PlayerLook[] = () => [];
  onStarsChange: (stars: 1 | 2 | 3) => void = () => {};
  onClose: () => void = () => {};

  constructor(parent: HTMLElement) {
    this.root = document.createElement('section');
    this.root.className = 'locker-overlay';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', 'FF-HUDDLE 更衣室 3D 定制');
    this.root.innerHTML = `
      <canvas class="locker-bg-canvas" id="locker-bg-canvas" aria-hidden="true"></canvas>
      <div class="locker-bg-veil" aria-hidden="true"></div>
      <canvas class="locker-canvas" id="locker-canvas"></canvas>
      <div class="locker-top">
        <div class="locker-roster" id="locker-roster">
          ${SLOT_TITLES.map((t, i) => `${i === 5 ? '<span class="roster-sep" aria-hidden="true"></span>' : ''}<button type="button" data-slot="${i}" class="${i === 0 ? 'active' : ''}">${t}</button>`).join('')}
        </div>
        <div class="locker-gender" id="locker-gender">
          <button type="button" data-gender="male" class="active">男球员</button>
          <button type="button" data-gender="female">女球员</button>
        </div>
      </div>
      <div class="locker-stage-ui">
        ${[0, 1, 2, 3]
          .map(
            (row) => `
          <div class="locker-row ${row === 0 ? 'active' : ''}" data-row="${row}">
            <button type="button" class="comic-arrow left" data-dir="-1" data-row="${row}" aria-label="上一项">${ARROW_LEFT_SVG}</button>
            <span class="locker-row-tag" id="locker-tag-${row}"></span>
            <button type="button" class="comic-arrow right" data-dir="1" data-row="${row}" aria-label="下一项">${ARROW_RIGHT_SVG}</button>
          </div>`,
          )
          .join('')}
      </div>
      <aside class="locker-side-card" aria-label="队服颜色与配饰设置">
        <div class="side-block">
          <div class="side-head"><b>比赛用球</b><span class="badge-solo">夜场可选荧光</span></div>
          <div class="stepper-row">
            <button type="button" class="mini-step" data-field="ball" data-dir="-1" aria-label="上一款比赛用球">◀</button>
            <span class="step-val" id="locker-ball-val"></span>
            <button type="button" class="mini-step" data-field="ball" data-dir="1" aria-label="下一款比赛用球">▶</button>
          </div>
          <div class="swatch-grid ball-grid" id="locker-ball-swatches">
            ${BALL_STYLES.map((s) => `<button type="button" class="dot-swatch" data-ball="${s.id}" title="${s.label}" style="background:${s.color}"></button>`).join('')}
          </div>
        </div>
        <div class="side-block">
          <div class="side-head"><b>球衣套装</b><span class="badge-team">全队同步</span></div>
          <div class="stepper-row">
            <button type="button" class="mini-step" data-field="outfit" data-dir="-1" aria-label="上一套球衣">◀</button>
            <span class="step-val" id="locker-outfit-val"></span>
            <button type="button" class="mini-step" data-field="outfit" data-dir="1" aria-label="下一套球衣">▶</button>
          </div>
          <div class="swatch-grid" id="locker-outfit-swatches">
            ${OUTFIT_PRESETS.map(
              (o, i) =>
                `<button type="button" class="dot-swatch orig-badge" data-outfit="${i}" title="${o.name}" style="background:${o.accent}">${o.kind === 'original_flames' ? 'F' : o.kind === 'original_lug' ? 'L' : o.kind === 'nova' ? 'N' : o.kind === 'ref_green' ? 'G' : o.kind === 'ref_wolves' ? 'W' : o.textureId==='shanghai_need'?'需':o.textureId==='xuzhou_lightning'?'闪':o.textureId==='mania_yellow'?'M':o.textureId==='lions_blue'?'狮':''}</button>`,
            ).join('')}
          </div>
        </div>
        <div class="side-block">
          <div class="side-head"><b>球员形象</b><span class="badge-solo" id="locker-face-count">角色贴图</span></div>
          <div class="stepper-row">
            <button type="button" class="mini-step" data-field="face" data-dir="-1" aria-label="上一位球员形象">◀</button>
            <span class="step-val" id="locker-face-val"></span>
            <button type="button" class="mini-step" data-field="face" data-dir="1" aria-label="下一位球员形象">▶</button>
          </div>
        </div>
        <div class="side-block">
          <div class="side-head"><b>球员姓名</b><span class="badge-solo">本局有效</span></div>
          <input type="text" class="locker-name-input" id="locker-name-input" maxlength="24" placeholder="输入球员姓名（刷新重置）" autocomplete="off" spellcheck="false">
        </div>
        <div class="side-block">
          <div class="side-head"><b>球衣号码</b><span class="badge-solo">独立</span></div>
          <div class="stepper-row">
            <button type="button" class="mini-step" data-field="number" data-dir="-1" aria-label="号码减一">◀</button>
            <span class="step-val num-big" id="locker-number-val">#7</span>
            <button type="button" class="mini-step" data-field="number" data-dir="1" aria-label="号码加一">▶</button>
          </div>
        </div>
        <div class="side-block">
          <div class="side-head"><b>发色</b><span class="badge-solo" id="locker-haircolor-name">墨黑</span></div>
          <div class="swatch-grid hair-grid" id="locker-hair-swatches">
            ${HAIR_COLORS.map((c, i) => `<button type="button" class="dot-swatch" data-haircolor="${i}" title="${c.name}" style="background:${c.hex}"></button>`).join('')}
          </div>
        </div>
        <div class="side-block">
          <div class="side-head"><b>手套</b><span class="badge-solo">独立</span></div>
          <div class="stepper-row">
            <button type="button" class="mini-step" data-field="glove" data-dir="-1" aria-label="上一款手套">◀</button>
            <span class="step-val" id="locker-glove-val"></span>
            <button type="button" class="mini-step" data-field="glove" data-dir="1" aria-label="下一款手套">▶</button>
          </div>
        </div>
        <div class="side-block">
          <div class="side-head"><b>头部配件</b><span class="badge-solo">防撞头套</span></div>
          <div class="stepper-row">
            <button type="button" class="mini-step" data-field="headgear" data-dir="-1" aria-label="上一款头套">◀</button>
            <span class="step-val" id="locker-headgear-val"></span>
            <button type="button" class="mini-step" data-field="headgear" data-dir="1" aria-label="下一款头套">▶</button>
          </div>
          <div class="swatch-grid headgear-grid" id="locker-headgear-swatches">
            ${HEADGEAR_STYLES.map(
              (h, i) =>
                `<button type="button" class="dot-swatch ${i === 0 ? 'none-swatch' : ''}" data-headgear="${i}" title="${h.name}" style="background:${i === 0 ? '#f1f5f9' : h.swatch}">${i === 0 ? '×' : ''}</button>`,
            ).join('')}
          </div>
        </div>
      </aside>
      <div class="locker-bottom">
        <button type="button" class="locker-btn locker-random" id="locker-random" data-live-target="outfit-random-btn">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.4" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.4" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.4" fill="currentColor"/></svg>
          RANDOM
        </button>
        <button type="button" class="locker-btn locker-reset" id="locker-reset">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
          恢复默认
        </button>
        <button type="button" class="locker-btn locker-ootd" id="locker-ootd">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h4l2-3h4l2 3h4v11H4Z"/><circle cx="12" cy="13.5" r="3.2"/></svg>
          分享 OOTD
        </button>
        <button type="button" class="locker-btn locker-done" id="locker-done" data-live-target="outfit-done-btn">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>
          DONE
        </button>
      </div>
    `;
    parent.appendChild(this.root);
    this.bgCanvas = this.root.querySelector<HTMLCanvasElement>('#locker-bg-canvas')!;
    this.canvas = this.root.querySelector<HTMLCanvasElement>('#locker-canvas')!;
    this.bindEvents();
  }

  private bindEvents(): void {
    const signal = this.abort.signal;
    this.root.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          this.selectedSlot = Number(btn.dataset.slot);
          this.yaw = 0.08;
          this.syncUI();
          this.applyPreview(true);
        },
        { signal },
      ),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-gender]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const look = this.looks[this.selectedSlot];
          const g = btn.dataset.gender as PlayerGender;
          if (!look || look.gender === g) return;
          look.gender = g;
          look.hairStyle = 0;
          look.face = 1;
          this.commitCurrent(false, true);
        },
        { signal },
      ),
    );
    this.root.querySelectorAll<HTMLButtonElement>('.comic-arrow').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const row = Number(btn.dataset.row);
          const dir = Number(btn.dataset.dir);
          this.activeRow = row;
          this.stepMainRow(row, dir);
        },
        { signal },
      ),
    );
    this.root.querySelectorAll<HTMLButtonElement>('.mini-step').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const field = btn.dataset.field!;
          const dir = Number(btn.dataset.dir);
          this.stepSideField(field, dir);
        },
        { signal },
      ),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-outfit]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const look = this.looks[this.selectedSlot];
          if (!look) return;
          const idx = Number(btn.dataset.outfit);
          if (look.outfit === idx) return;
          look.outfit = idx;
          this.commitCurrent(true);
        },
        { signal },
      ),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-ball]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const id = btn.dataset.ball as Parameters<typeof setBallStyle>[0];
          setBallStyle(id);
          this.syncUI();
        },
        { signal },
      ),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-headgear]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const look = this.looks[this.selectedSlot];
          if (!look) return;
          look.headgear = Number(btn.dataset.headgear);
          this.commitCurrent(false);
        },
        { signal },
      ),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-haircolor]').forEach((btn) =>
      btn.addEventListener(
        'click',
        () => {
          const look = this.looks[this.selectedSlot];
          if (!look) return;
          look.hairColor = Number(btn.dataset.haircolor);
          this.commitCurrent(false);
        },
        { signal },
      ),
    );

    this.root.querySelector('#locker-random')!.addEventListener('click', () => this.randomizeCurrent(), { signal });
    const nameInput = this.root.querySelector<HTMLInputElement>('#locker-name-input')!;
    nameInput.addEventListener(
      'change',
      () => {
        const val = nameInput.value.trim();
        if (val) {
          this.onRename(this.selectedSlot, val);
        }
        nameInput.value = this.getPlayerName(this.selectedSlot);
      },
      { signal },
    );
    nameInput.addEventListener(
      'keydown',
      (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') nameInput.blur();
      },
      { signal },
    );
    this.root.querySelector('#locker-reset')!.addEventListener('click', () => this.resetAllDefaults(), { signal });
    this.root.querySelector('#locker-ootd')!.addEventListener('click', () => void this.handleShareOotd(), { signal });
    this.root.querySelector('#locker-done')!.addEventListener('click', () => this.close(), { signal });

    // Drag anywhere on the lavender stage to rotate the 3D character 360°
    this.bindCanvasInput();
    window.addEventListener('resize', () => this.resize(), { signal });
    window.addEventListener(
      'keydown',
      (e) => {
        if (this.visible && e.code === 'Escape') this.close();
      },
      { signal },
    );
  }

  private bindCanvasInput():void{
    this.canvasAbort.abort();this.canvasAbort=new AbortController();
    const signal=this.canvasAbort.signal;
    this.canvas.addEventListener(
      'pointerdown',
      (e) => {
        this.dragging = true;
        this.lastPointerX = e.clientX;
        this.canvas.setPointerCapture(e.pointerId);
      },
      { signal },
    );
    this.canvas.addEventListener(
      'pointermove',
      (e) => {
        if (!this.dragging) return;
        const dx = e.clientX - this.lastPointerX;
        this.lastPointerX = e.clientX;
        this.yaw += dx * 0.012;
      },
      { signal },
    );
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.canvas.addEventListener(ev, () => (this.dragging = false), { signal });
    }
  }
  setStadium(stadiumId: StadiumId): void {
    this.stadiumId = stadiumId;
    const pill = this.root.querySelector('#locker-stadium-pill');
    if (pill) pill.textContent = getStadiumMeta(stadiumId).name.zh;
    if (this.bgRenderer) {
      if (this.bgScene) {
        disposeTree(this.bgScene);
        this.bgScene.clear();
      }
      this.bgScene = buildLockerBackdropScene(stadiumId);
      this.renderBackdrop();
    }
  }

  private renderBackdrop(): void {
    if (!this.bgRenderer || !this.bgScene || !this.bgCamera) return;
    this.bgRenderer.render(this.bgScene, this.bgCamera);
  }

  private ensureStage(): void {
    if (this.renderer || !this.asset) return;
    // Low-cost blurred stadium backdrop renderer (0.45x resolution -> smooth Gaussian DOF via CSS blur)
    if(!mobileDevice()){
    this.bgRenderer = new WebGLRenderer({ canvas: this.bgCanvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
    this.bgRenderer.outputColorSpace = SRGBColorSpace;
    this.bgRenderer.toneMapping = ACESFilmicToneMapping;
    this.bgRenderer.toneMappingExposure = 1.02;
    this.bgCamera = new PerspectiveCamera(42, 1, 0.2, 80);
    this.bgCamera.position.set(0, 3.2, 4.2);
    this.bgCamera.lookAt(0, 1.9, -18);
    this.bgScene = buildLockerBackdropScene(this.stadiumId);

    }else this.bgCanvas.hidden=true;
    // Foreground sharp character renderer (alpha: true so blurred stadium shows cleanly behind player!)
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;

    this.scene = new Scene();
    const ballScene=this.scene;
    void loadFootball().then(ball=>{
      if(this.abort.signal.aborted||this.scene!==ballScene||!this.visible){disposeTree(ball);return;}
      this.previewBall=ball;setFootballStyle(ball,getBallStyle());
      ball.position.set(.46,.086,.24);ball.rotation.y=.55;ballScene.add(ball);
    }).catch(error=>console.error('更衣室球模型加载失败',error));
    this.scene.background = null;

    this.camera = new PerspectiveCamera(34, 1, 0.1, 30);
    this.camera.position.set(0, 1.06, 4.55);
    this.camera.lookAt(0, 0.94, 0);

    this.scene.add(new HemisphereLight(0xffffff, 0x8f7bc9, 1.45), new AmbientLight(0xefe8ff, 0.4));
    const key = new DirectionalLight(0xfff6e5, 2.15);
    key.position.set(2.4, 4.2, 3.2);
    key.castShadow = true;
    key.shadow.mapSize.set(mobileDevice()?512:1024, mobileDevice()?512:1024);
    Object.assign(key.shadow.camera, { left: -2.2, right: 2.2, top: 2.6, bottom: -1.6, near: 0.5, far: 12 });
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const shadowFloor = new Mesh(
      new CircleGeometry(2.6, 36),
      new ShadowMaterial({ color: 0x624da6, opacity: 0.34 }),
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.receiveShadow = true;
    this.scene.add(shadowFloor);

    const disc = new Mesh(new CircleGeometry(0.65, 32), new MeshBasicMaterial({ color: 0xcab8f0, transparent: true, opacity: 0.45 }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = -0.002;
    this.stageDisc = disc;
    this.scene.add(disc);

// @studio-start
    // 3-point studio rim & sky-fill lights (activated for Trailer OOTD Runway showcase)
    const warmRim = new DirectionalLight(0xff7a2f, 0);
    warmRim.position.set(-2.6, 2.8, -2.5);
    const coolFill = new DirectionalLight(0x88d4ff, 0);
    coolFill.position.set(-2.8, 2.2, 2.6);
    this.trailerRimLight = warmRim;
    this.trailerFillLight = coolFill;
    this.scene.add(warmRim, coolFill);
// @studio-end
    this.resize();
  }

  private ensurePreviewActor(gender: PlayerGender): void {
    if (!this.scene || !this.asset) return;
    const cachedHq = characterAssetManager.getCachedHighPolyModel(gender);
    const targetLod: CharacterLod = cachedHq ? 'hq' : 'field';
    if (this.previewActor && this.previewGender === gender && this.previewLod === targetLod) return;

    if (this.previewActor) {
      this.scene.remove(this.previewActor.root);
      this.previewActor.dispose();
    }
    this.previewGender = gender;
    this.previewLod = targetLod;
    this.previewActor = new ActorView(this.asset, 0x35e4ff, 0, 0.0085, gender, undefined, cachedHq, targetLod);
    this.previewActor.setRingVisible(false);
    this.previewActor.setOutline(false);
    this.previewActor.setShadows(true);
    this.previewActor.setSecondary(true);
    this.scene.add(this.previewActor.root);
    if (!this.previewFlags) {
      this.previewFlags = new FlagRibbonSystem(1);
    }
    if (this.previewFlags.mesh.parent !== this.scene) {
      this.scene.add(this.previewFlags.mesh);
    }
    this.previewFlags.resetAll();

    if (cachedHq) return;

    // Lazily async-load HQ model in background for Locker Room close-up (without rendering technical LOD badge)
    const token = ++this.hqLoadToken;
    void characterAssetManager
      .loadHighPolyModel(gender, 'locker-room')
      .then((hqModel) => {
        if (!this.visible || !this.scene || !this.asset || token !== this.hqLoadToken || this.previewGender !== gender) {
          return;
        }
        const currentLook = this.looks[this.selectedSlot];
        if (!currentLook || currentLook.gender !== gender) return;

        if (this.previewActor) {
          this.scene.remove(this.previewActor.root);
          this.previewActor.dispose();
        }
        this.previewLod = 'hq';
        this.previewActor = new ActorView(this.asset, 0x35e4ff, 0, 0.0085, gender, undefined, hqModel, 'hq');
        this.previewActor.setRingVisible(false);
        this.previewActor.setOutline(true);
        this.previewActor.setShadows(true);
        this.previewActor.setSecondary(true);
        this.previewActor.applyLook(currentLook);
        this.scene.add(this.previewActor.root);
        if (this.previewFlags) {
          if (this.previewFlags.mesh.parent !== this.scene) this.scene.add(this.previewFlags.mesh);
          this.previewFlags.resetAll();
        }
      })
      .catch(() => {
        // Keep field model cleanly if HQ fails
      });
  }

  private resize(): void {
    if (!this.renderer || !this.camera || !this.visible) return;
    const w = this.root.clientWidth || viewportWidth();
    const h = this.root.clientHeight || viewportHeight();
    this.renderer.setPixelRatio(
      Math.min(devicePixelRatio, mobileDevice() ? MOBILE_DPR_MAX : import.meta.env.DEV && this.trailerRunway ? 2 : 1.5),
    );
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = h <= 500 ? 39 : 34;
    this.camera.updateProjectionMatrix();
    if (this.bgRenderer && this.bgCamera) {
      this.bgRenderer.setPixelRatio(0.45);
      this.bgRenderer.setSize(w, h, false);
      this.bgCamera.aspect = w / Math.max(1, h);
      this.bgCamera.updateProjectionMatrix();
      this.renderBackdrop();
    }
  }

  private pickRandomRevealClip(): void {
    const pool = this.previewActor?.availableRevealClips() ?? ['idle'];
    this.previewClip = pool[Math.floor(Math.random() * pool.length)] ?? 'idle';
  }

  private commitCurrent(teamOutfitChanged: boolean, rerollReveal = false): void {
    const updated = { ...this.looks[this.selectedSlot] };
    applyRosterLookChange(this.looks, this.selectedSlot, updated, teamOutfitChanged);
    this.syncUI();
    this.applyPreview(rerollReveal);
    this.onChange(this.selectedSlot, { ...this.looks[this.selectedSlot] }, teamOutfitChanged);
  }

  private stepMainRow(row: number, dir: number): void {
    const look = this.looks[this.selectedSlot];
    if (!look) return;
    if (row === 0) {
      const list = hairStylesForGender(look.gender);
      look.hairStyle = (look.hairStyle + dir + list.length) % list.length;
    } else if (row === 1) {
      const idx = TOP_STYLES.findIndex((t) => t.id === look.topStyle);
      look.topStyle = TOP_STYLES[(Math.max(0, idx) + dir + TOP_STYLES.length) % TOP_STYLES.length].id;
    } else if (row === 2) {
      const idx = BOTTOM_STYLES.findIndex((b) => b.id === look.bottomStyle);
      look.bottomStyle = BOTTOM_STYLES[(Math.max(0, idx) + dir + BOTTOM_STYLES.length) % BOTTOM_STYLES.length].id;
    } else if (row === 3) {
      look.shoeStyle = (look.shoeStyle + dir + SHOE_STYLES.length) % SHOE_STYLES.length;
    }
    this.commitCurrent(false);
  }

  private stepSideField(field: string, dir: number): void {
    if (field === 'ball') {
      const idx = Math.max(0, BALL_STYLES.findIndex((s) => s.id === getBallStyle()));
      const next = BALL_STYLES[(idx + dir + BALL_STYLES.length) % BALL_STYLES.length];
      setBallStyle(next.id);
      this.syncUI();
      return;
    }
    const look = this.looks[this.selectedSlot];
    if (!look) return;
    let outfitChanged = false;
    if (field === 'outfit') {
      look.outfit = (look.outfit + dir + OUTFIT_PRESETS.length) % OUTFIT_PRESETS.length;
      outfitChanged = true;
    } else if (field === 'number') {
      look.number = (look.number + dir + 100) % 100;
    } else if (field === 'glove') {
      look.gloveStyle = (look.gloveStyle + dir + GLOVE_STYLES.length) % GLOVE_STYLES.length;
    } else if (field === 'face') {
      const faces = rosterFacesForGender(look.gender);
      look.face = ((look.face ?? 0) + dir + faces.length) % faces.length;
    } else if (field === 'headgear') {
      look.headgear = ((look.headgear ?? 0) + dir + HEADGEAR_STYLES.length) % HEADGEAR_STYLES.length;
    }
    this.commitCurrent(outfitChanged);
  }

  private randomizeCurrent(): void {
    const look = this.looks[this.selectedSlot];
    if (!look) return;
    const hairList = hairStylesForGender(look.gender);
    look.hairStyle = Math.floor(Math.random() * hairList.length);
    look.hairColor = Math.floor(Math.random() * HAIR_COLORS.length);
    look.topStyle = TOP_STYLES[Math.floor(Math.random() * TOP_STYLES.length)].id;
    look.bottomStyle = BOTTOM_STYLES[Math.floor(Math.random() * BOTTOM_STYLES.length)].id;
    look.shoeStyle = Math.floor(Math.random() * SHOE_STYLES.length);
    look.gloveStyle = Math.floor(Math.random() * GLOVE_STYLES.length);
    look.face = 0;
    look.headgear = Math.random() < 0.4 ? Math.floor(Math.random() * HEADGEAR_STYLES.length) : 0;
    look.number = Math.floor(Math.random() * 100);
    // Never randomize team jersey outfit — only textured jerseys chosen explicitly!
    this.commitCurrent(false);
  }

  private resetAllDefaults(): void {
    const fresh = this.onResetDefaults();
    if (fresh.length === SLOT_TITLES.length) {
      this.looks = fresh.map((l) => ({ ...l }));
    }
    this.syncUI();
    this.applyPreview();
  }

  private applyPreview(rerollReveal = false): void {
    const look = this.looks[this.selectedSlot];
    if (!look) return;
    const genderChanged = this.previewGender !== look.gender || !this.previewActor;
    this.ensurePreviewActor(look.gender);
    this.previewActor?.applyLook(look);
    if (rerollReveal || genderChanged) {
      this.pickRandomRevealClip();
    }
  }

  private syncUI(): void {
    const look = this.looks[this.selectedSlot];
    if (!look) return;
    this.root.querySelectorAll<HTMLButtonElement>('[data-slot]').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.slot) === this.selectedSlot),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-gender]').forEach((b) =>
      b.classList.toggle('active', b.dataset.gender === look.gender),
    );
    this.root.querySelectorAll<HTMLElement>('.locker-row').forEach((r) =>
      r.classList.toggle('active', Number(r.dataset.row) === this.activeRow),
    );

    const hairList = hairStylesForGender(look.gender);
    const hair = hairList[look.hairStyle % hairList.length] ?? hairList[0];
    const color = HAIR_COLORS[look.hairColor % HAIR_COLORS.length] ?? HAIR_COLORS[0];
    const top = TOP_STYLES.find((t) => t.id === look.topStyle) ?? TOP_STYLES[0];
    const bottom = BOTTOM_STYLES.find((b) => b.id === look.bottomStyle) ?? BOTTOM_STYLES[0];
    const shoe = SHOE_STYLES[look.shoeStyle % SHOE_STYLES.length] ?? SHOE_STYLES[0];
    const glove = GLOVE_STYLES[look.gloveStyle % GLOVE_STYLES.length] ?? GLOVE_STYLES[0];
    const faces = rosterFacesForGender(look.gender);
    const face = faces[(look.face ?? 0) % faces.length] ?? faces[0];
    const headgear = HEADGEAR_STYLES[(look.headgear ?? 0) % HEADGEAR_STYLES.length] ?? HEADGEAR_STYLES[0];
    const outfit = OUTFIT_PRESETS[look.outfit % OUTFIT_PRESETS.length] ?? OUTFIT_PRESETS[0];
    const ballId = getBallStyle();
    const ballStyle = BALL_STYLES.find((s) => s.id === ballId) ?? BALL_STYLES[0];

    this.root.querySelector('#locker-tag-0')!.innerHTML = `<em>发型</em> <b>${hair.label}</b>`;
    this.root.querySelector('#locker-tag-1')!.innerHTML = `<em>上衣</em> <b>${top.label}</b>`;
    this.root.querySelector('#locker-tag-2')!.innerHTML = `<em>下装</em> <b>${bottom.label}</b>`;
    this.root.querySelector('#locker-tag-3')!.innerHTML = `<em>球鞋</em> <i class="swatch" style="background:${shoe.accent}"></i><b>${shoe.name}</b>`;

    this.root.querySelector('#locker-ball-val')!.textContent = ballStyle.label;
    this.root.querySelector('#locker-outfit-val')!.textContent = outfit.name;
    const faceValEl = this.root.querySelector('#locker-face-val');
    if (faceValEl) faceValEl.textContent = face.name;
    const faceCntEl = this.root.querySelector('#locker-face-count');
    if (faceCntEl) faceCntEl.textContent = `${faces.length} 位`;
    const nameInput = this.root.querySelector<HTMLInputElement>('#locker-name-input');
    if (nameInput && document.activeElement !== nameInput) {
      nameInput.value = this.getPlayerName(this.selectedSlot);
    }
    this.root.querySelector('#locker-number-val')!.textContent = `#${look.number}`;
    this.root.querySelector('#locker-haircolor-name')!.textContent = color.name;
    this.root.querySelector('#locker-glove-val')!.textContent = glove.name;
    this.root.querySelector('#locker-headgear-val')!.textContent = headgear.name;

    this.root.querySelectorAll<HTMLButtonElement>('[data-ball]').forEach((b) =>
      b.classList.toggle('active', b.dataset.ball === ballId),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-outfit]').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.outfit) === look.outfit),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-haircolor]').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.haircolor) === look.hairColor),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-headgear]').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.headgear) === (look.headgear ?? 0)),
    );
  }

  open(asset: ActorAsset, looks: PlayerLook[], initialSlot = 0): void {
    this.asset = asset;
    // Fixed catalogue only; loaded once on demand, not an unbounded URL cache.
    if(!this.catalogueReady){this.catalogueReady=true;void loadOriginalUniformImages().then(images=>{if(this.abort.signal.aborted)return;Object.assign(asset.uniformImages??={},images);if(this.visible)this.applyPreview(true);}).catch(()=>{this.catalogueReady=false;});}

    this.looks = looks.map((l) => ({ ...l }));
    this.selectedSlot = Math.max(0, Math.min(SLOT_TITLES.length - 1, initialSlot));
    this.yaw = 0.08;
    this.visible = true;
    this.root.hidden = false;
    this.ensureStage();
    this.resize();
    this.syncUI();
    this.applyPreview(true);
    this.lastFrame = performance.now();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame((t) => this.tick(t));
  }

  private async handleShareOotd(): Promise<void> {
    if (!this.renderer || !this.scene || !this.camera || !this.previewActor) return;
    const look = this.looks[this.selectedSlot];
    if (!look) return;
    const btn = this.root.querySelector<HTMLButtonElement>('#locker-ootd');
    const prevHtml = btn?.innerHTML;
    if (btn) btn.disabled = true;

    const savedPos = this.camera.position.clone();
    const savedFov = this.camera.fov;
    const savedAspect = this.camera.aspect;
    const savedYaw = this.yaw;
    const savedW = this.canvas.width;
    const savedH = this.canvas.height;
    const isFemale = look.gender === 'female';

    const captureShot = (
      shotW: number,
      shotH: number,
      camPos: [number, number, number],
      lookAtPt: [number, number, number],
      fov: number,
      charYaw: number,
    ): HTMLCanvasElement => {
      this.renderer!.setPixelRatio(1);
      this.renderer!.setSize(shotW, shotH, false);
      this.camera!.aspect = shotW / shotH;
      this.camera!.fov = fov;
      this.camera!.position.set(camPos[0], camPos[1], camPos[2]);
      this.camera!.lookAt(lookAtPt[0], lookAtPt[1], lookAtPt[2]);
      this.camera!.updateProjectionMatrix();
      this.previewActor!.updatePreview(0.0001, charYaw, 'idle');
      this.renderer!.render(this.scene!, this.camera!);

      const out = document.createElement('canvas');
      out.width = shotW;
      out.height = shotH;
      const ctx = out.getContext('2d')!;
      if (this.bgCanvas.width > 0 && this.bgCanvas.height > 0) {
        ctx.filter = 'blur(8px) brightness(1.06)';
        ctx.drawImage(this.bgCanvas, -16, -16, shotW + 32, shotH + 32);
        ctx.filter = 'none';
        ctx.fillStyle = 'rgba(232, 224, 252, 0.32)';
        ctx.fillRect(0, 0, shotW, shotH);
      } else {
        ctx.fillStyle = '#dcd0f8';
        ctx.fillRect(0, 0, shotW, shotH);
      }
      ctx.drawImage(this.canvas, 0, 0, shotW, shotH);
      return out;
    };

    try {
      const fullShot = captureShot(600, 960, [0, 1.05, 4.35], [0, 0.92, 0], 32, 0.14);
      const headY = isFemale ? 1.54 : 1.62;
      const headShot = captureShot(520, 420, [0.06, headY + 0.04, 1.08], [0, headY, 0], 26, 0.12);
      const gearY = isFemale ? 1.02 : 1.08;
      const gearShot = captureShot(520, 420, [0.18, gearY + 0.06, 1.68], [0, gearY, 0], 30, 0.34);
      const shoeShot = captureShot(520, 420, [0.34, 0.24, 1.12], [0, 0.12, 0.04], 26, 0.58);

      const outfit = OUTFIT_PRESETS[look.outfit % OUTFIT_PRESETS.length] ?? OUTFIT_PRESETS[0];
      const shoe = SHOE_STYLES[look.shoeStyle % SHOE_STYLES.length] ?? SHOE_STYLES[0];
      const glove = GLOVE_STYLES[look.gloveStyle % GLOVE_STYLES.length] ?? GLOVE_STYLES[0];
      const headgear = HEADGEAR_STYLES[(look.headgear ?? 0) % HEADGEAR_STYLES.length] ?? HEADGEAR_STYLES[0];
      const ballStyle = BALL_STYLES.find((s) => s.id === getBallStyle()) ?? BALL_STYLES[0];

      await shareOotdCollage({
        fullShot,
        headShot,
        gearShot,
        shoeShot,
        playerName: this.getPlayerName(this.selectedSlot),
        position: SLOT_TITLES[this.selectedSlot] ?? 'QB',
        number: look.number,
        outfitName: outfit.name,
        shoeName: shoe.name,
        gloveName: glove.name,
        headgearName: headgear.name,
        ballName: ballStyle.label,
        stadiumName: getStadiumMeta(this.stadiumId).name.zh,
      });
      if (btn) {
        btn.textContent = '✓ 已生成 OOTD';
        window.setTimeout(() => {
          if (btn && prevHtml) btn.innerHTML = prevHtml;
        }, 1800);
      }
    } finally {
      this.camera.position.copy(savedPos);
      this.camera.fov = savedFov;
      this.camera.aspect = savedAspect;
      this.camera.lookAt(0, 0.94, 0);
      this.camera.updateProjectionMatrix();
      this.yaw = savedYaw;
      if (savedW > 0 && savedH > 0) this.resize();
      if (btn) btn.disabled = false;
    }
  }

  close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.root.hidden = true;
    cancelAnimationFrame(this.raf);
    this.releaseStage();
    this.onClose();
  }

// @studio-start
  /** Trailer Studio helper: applies a curated OOTD look preset directly onto the HQ Locker Room actor. */
  showcaseLook(patch: Partial<PlayerLook>): void {
    if (!this.visible || !this.looks.length) return;
    const look = this.looks[this.selectedSlot];
    if (!look) return;
    Object.assign(look, patch);
    this.ensurePreviewActor(look.gender);
    this.previewActor?.applyLook(look);
    this.pickRandomRevealClip();
    this.syncUI();
    this.onChange(this.selectedSlot, { ...look }, true);
  }

  /** Trailer Studio helper: enables 3-point fashion runway lighting, hides gray floor disc, and permits desktop DPR 2. */
  setTrailerRunwayMode(enabled: boolean): void {
    this.trailerRunway = enabled;
    if (this.stageDisc) this.stageDisc.visible = !enabled;
    if (this.trailerRimLight) this.trailerRimLight.intensity = 0;
    if (this.trailerFillLight) this.trailerFillLight.intensity = enabled ? 0.95 : 0;
    if (this.renderer && this.visible) {
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobileDevice() ? MOBILE_DPR_MAX : enabled ? 2 : 1.5));
      this.resize();
    }
  }

  /** Trailer Studio helper: subtly pushes camera in during OOTD showcase shots. */
  setShowcaseZoom(zoom: number): void {
    if (!this.camera) return;
    const baseFov = (this.root.clientHeight || viewportHeight()) <= 500 ? 39 : 34;
    this.camera.fov = baseFov / Math.max(0.8, Math.min(1.4, zoom));
    this.camera.updateProjectionMatrix();
  }

// @studio-end
  private tick(now: number): void {
    if (!this.visible) return;
    this.raf = requestAnimationFrame((t) => this.tick(t));
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    // No auto-rotation in Locker Room (manual drag-to-rotate still supported); plays real card-reveal animation!
    this.previewActor?.updatePreview(dt, this.yaw, this.previewClip, false);
    if (this.previewActor && this.previewFlags) {
      const look = this.looks[this.selectedSlot];
      const outfit = OUTFIT_PRESETS[(look?.outfit ?? 0) % OUTFIT_PRESETS.length] ?? OUTFIT_PRESETS[0];
      const side: 'offense' | 'defense' = this.selectedSlot < 5 ? 'offense' : 'defense';
      const flagColor = chooseContrastFlagColor(side, outfit.jerseyBg, outfit.pants ?? '#111827');
      this.previewFlags.setTeamColors(flagColor, flagColor);
      this.previewActor.sampleFlagKinematics(this.previewFlagKin[0], 0, 0, true);
      this.previewFlags.update(dt, this.previewFlagKin, now * 0.001);
    }
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  getResourceStats():{geometries:number;textures:number;contexts:number}{
    return {geometries:(this.renderer?.info.memory.geometries??0)+(this.bgRenderer?.info.memory.geometries??0),textures:(this.renderer?.info.memory.textures??0)+(this.bgRenderer?.info.memory.textures??0),contexts:Number(!!this.renderer)+Number(!!this.bgRenderer)};
  }
  private releaseStage():void{
    this.hqLoadToken++;
    this.previewFlags?.dispose();
    this.previewFlags = undefined;
    this.previewActor?.dispose();this.previewActor=undefined;this.previewGender=undefined;this.previewLod='field';
    if(this.previewBall){disposeTree(this.previewBall);this.previewBall.removeFromParent();this.previewBall=undefined;}
    if(this.scene){disposeTree(this.scene);this.scene.clear();this.scene=undefined;}
    this.renderer?.dispose();this.renderer?.forceContextLoss();this.renderer=undefined;
    const next=this.canvas.cloneNode(false) as HTMLCanvasElement;this.canvas.replaceWith(next);this.canvas=next;this.bindCanvasInput();
    if(this.bgScene){disposeTree(this.bgScene);this.bgScene.clear();this.bgScene=undefined;}
    this.bgRenderer?.dispose();this.bgRenderer?.forceContextLoss();this.bgRenderer=undefined;
    const bg=this.bgCanvas.cloneNode(false) as HTMLCanvasElement;this.bgCanvas.replaceWith(bg);this.bgCanvas=bg;
    // Strict VRAM reclamation: release unused HQ templates once previewActor is disposed
    characterAssetManager.releaseHighPolyConsumer('locker-room', true);
  }
  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.abort.abort();
    this.unsubscribeBallStyle();
    this.releaseStage();
    this.canvasAbort.abort();
    this.root.remove();
  }
}
