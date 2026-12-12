import {
  CanvasTexture, Color, EquirectangularReflectionMapping, Fog, Group, InstancedMesh,
  PMREMGenerator, SRGBColorSpace, TextureLoader,
  type Scene, type Texture, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import type { MatchSimulation } from '../core/sim/match_simulation';
import { disposeTree } from './resources';
import type { StreetScene } from './street';
import { buildShenzhenFence, buildShenzhenGround, makeShenzhenPaint } from './shenzhen_ground';
import { ShenzhenPylons } from './shenzhen_pylons';
import './shenzhen_bay.css';

const PANORAMA_URL = import.meta.env.BASE_URL + 'assets/stadiums/shenzhen-bay.webp';
const TEXTURE_DIR = import.meta.env.BASE_URL + 'assets/stadiums/shenzhen/';
const DEFAULTS = { height: 16, radius: 218, rotationY: 75, multiplier: 1, fadeRadius: 42 };
export const SHENZHEN_CAMERA = {
  compact: { distance: 23, height: 15.5, fov: 45, lookAhead: 24 },
  desktop: { distance: 26, height: 18, fov: 46, lookAhead: 27 },
};

function resizeSource(image: CanvasImageSource, width: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = width / 2;
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export class ShenzhenBay implements StreetScene {
  readonly root = new Group();
  readonly vibeName = '深圳湾海滨场';
  private readonly params = { ...DEFAULTS };
  private readonly details = new Group();
  private readonly fog = new Fog('#B7DCF7', 95, 280);
  private panel?: HTMLElement;
  private pylonCounter?: HTMLOutputElement;
  private sky?: GroundedSkybox;
  private ground?: ReturnType<typeof buildShenzhenGround>;
  private pylons?: ShenzhenPylons;
  private normal?: Texture;
  private reverse?: Texture;
  private reflection?: WebGLRenderTarget;
  private flipped = false;
  private active = false;
  private readonly textures = new Set<Texture>();
  private readonly loader = new TextureLoader();
  private generation = 0;

  constructor(
    private readonly scene: Scene, private readonly renderer: WebGLRenderer,
    private readonly host: HTMLElement, private readonly mobile: boolean, private readonly debug: boolean,
  ) {
    this.root.name = 'shenzhen-bay';
    this.root.add(this.details);
  }

  configureLighting() {
    this.scene.background = new Color('#B7DCF7');
    this.scene.fog = this.fog;
    this.scene.environment = this.reflection?.texture ?? null;
    this.scene.environmentIntensity = 0.18;
    this.scene.environmentRotation.y = this.params.rotationY * Math.PI / 180;
  }

  resume() {
    if (this.active) return;
    this.active = true;
    this.configureLighting();
    const generation = ++this.generation;
    this.normal = makeShenzhenPaint(false);
    this.textures.add(this.normal);
    this.ground = buildShenzhenGround(this.normal, this.params.fadeRadius, this.params.multiplier);
    this.pylons ??= new ShenzhenPylons();
    this.details.add(this.ground.root, this.pylons.mesh, this.pylons.shadows);
    this.setFlipped(this.flipped);
    this.loadGround(generation);

    this.host.dataset.shenzhenSky = 'loading';
    this.loadTexture(PANORAMA_URL, generation, texture => {
      if (this.mobile) texture.image = resizeSource(texture.image, 2048);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 1;
      texture.needsUpdate = true;
      this.sky = this.createSky(texture);
      this.sky.name = 'Shenzhen ground-projected panorama';
      this.sky.material.fog = false;
      this.sky.material.toneMapped = false;
      this.sky.material.color.setScalar(1.05);
      this.sky.renderOrder = -1;
      this.details.add(this.sky);
      this.placeSky();
      this.host.dataset.shenzhenSky = 'ready';

      const reflectionSource = new CanvasTexture(resizeSource(texture.image, 512));
      reflectionSource.colorSpace = SRGBColorSpace;
      reflectionSource.mapping = EquirectangularReflectionMapping;
      const pmrem = new PMREMGenerator(this.renderer);
      try {
        this.reflection = pmrem.fromEquirectangular(reflectionSource);
        this.scene.environment = this.reflection.texture;
      } catch (error) {
        console.warn('Shenzhen environment reflection unavailable', error);
      } finally {
        reflectionSource.dispose();
        pmrem.dispose();
      }
    }, () => {
      this.host.dataset.shenzhenSky = 'error';
    });
    if (!import.meta.env.PROD && this.debug) this.openPanel();
  }

  suspend() {
    if (!this.active) return;
    this.active = false;
    this.generation++;
    if (this.scene.environment === this.reflection?.texture) this.scene.environment = null;
    this.reflection?.dispose();
    this.reflection = undefined;
    this.details.traverse(item => {
      if (item instanceof InstancedMesh) item.dispose();
    });
    if (this.ground) {
      const material = this.ground.root.material;
      material.map = material.normalMap = material.roughnessMap = null;
    }
    if (this.sky) this.sky.material.map = null;
    for (const texture of this.textures) texture.dispose();
    this.textures.clear();
    this.normal = undefined;
    this.reverse = undefined;
    this.ground = undefined;
    this.pylons?.forgetContacts();
    this.sky = undefined;
    disposeTree(this.details);
    this.details.clear();
    this.panel?.remove();
    this.panel = undefined;
    this.pylonCounter = undefined;
    delete this.host.dataset.shenzhenSky;
    delete this.host.dataset.shenzhenPylons;
    delete this.host.dataset.shenzhenTurf;
  }

  setFlipped(flipped: boolean) {
    this.flipped = flipped;
    if (!this.ground || !this.normal) return;
    if (flipped && !this.reverse) {
      this.reverse = makeShenzhenPaint(true);
      this.textures.add(this.reverse);
    }
    this.ground.uniforms.pitchPaint.value = flipped ? this.reverse! : this.normal;
  }

  resetPylons() { this.pylons?.reset(); }

  updatePylons(dt: number, match: MatchSimulation) {
    if (!this.pylons) return;
    const live = match.phase === 'live' || match.phase === 'flight';
    this.pylons.step(dt, match.players, match.ball, match.owner === null && live, live, match.playSerial);
    const counter = this.pylonCounter;
    if (counter) {
      const count = String(this.pylons.uprightCount);
      if (this.host.dataset.shenzhenPylons !== count) {
        this.host.dataset.shenzhenPylons = count;
        counter.value = `标志柱 ${count}/10 直立`;
      }
    }
  }

  setAtmosphere() {}
  applyPerformancePolicy() {}
  update() {}
  dispose() {
    this.suspend();
    this.pylons = undefined;
    this.scene.environmentRotation.y = 0;
    this.root.removeFromParent();
  }

  private loadTexture(url: string, generation: number, onLoad: (texture: Texture) => void, onError?: () => void) {
    const texture = this.loader.load(url, loaded => {
      if (this.generation === generation) onLoad(loaded);
    }, undefined, () => {
      if (this.generation !== generation) return;
      this.textures.delete(texture);
      texture.dispose();
      onError?.();
    });
    this.textures.add(texture);
  }

  private loadGround(generation: number) {
    this.host.dataset.shenzhenTurf = 'loading';
    const urls = ['grass-color.webp', 'grass-normal.png', 'grass-roughness.webp'] as const;
    const loaded: Texture[] = [];
    let ready = 0;
    urls.forEach((url, index) => this.loadTexture(TEXTURE_DIR + url, generation, texture => {
      if (index === 0) texture.colorSpace = SRGBColorSpace;
      loaded[index] = texture;
      if (++ready === urls.length) {
        this.ground?.setGrass(loaded[0], loaded[1], loaded[2], this.renderer.capabilities.getMaxAnisotropy());
        this.host.dataset.shenzhenTurf = 'ready';
      }
    }, () => { this.host.dataset.shenzhenTurf = 'error'; }));
    this.loadTexture(TEXTURE_DIR + 'fence-net.png', generation, texture => {
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 2;
      this.details.add(buildShenzhenFence(texture));
      this.textures.delete(texture); // The attached fence now owns this map via disposeTree.
    });
  }

  private createSky(texture: Texture) {
    const sky = new GroundedSkybox(texture, this.params.height, this.params.radius, this.mobile ? 24 : 32);
    const positions = sky.geometry.getAttribute('position');
    const horizonDrop = Math.min(14, this.params.height * 0.86);
    for (let i = 0; i < positions.count; i++) {
      const y = positions.getY(i);
      // Lower the upper dome without reprojecting the photo's skyline onto the ground band.
      const weight = Math.max(0, Math.min(1, 1 + y / this.params.height));
      const skyline = Math.max(0, y) * Math.max(0, 1 - y / 100) * 0.40;
      positions.setY(i, y - horizonDrop * weight - skyline);
    }
    positions.needsUpdate = true;
    return sky;
  }

  private placeSky() {
    if (!this.sky) return;
    this.sky.position.y = this.params.height;
    this.sky.rotation.y = this.params.rotationY * Math.PI / 180;
    this.scene.environmentRotation.y = this.sky.rotation.y;
  }

  private change(key: keyof typeof DEFAULTS, value: number) {
    this.params[key] = value;
    if ((key === 'height' || key === 'radius') && this.sky) {
      const geometry = this.createSky(this.sky.material.map!);
      this.sky.geometry.dispose();
      this.sky.geometry = geometry.geometry;
      geometry.material.dispose();
    }
    this.placeSky();
    if (this.ground) {
      this.ground.uniforms.turfFade.value = this.params.fadeRadius;
      this.ground.uniforms.turfBrightness.value = this.params.multiplier;
    }
  }

  private openPanel() {
    const panel = document.createElement('section');
    panel.className = 'shenzhen-sky-debug';
    panel.setAttribute('aria-label', '深圳场景调试');
    this.panel = panel;
    const controls = [
      ['height', '穹顶高度', 5, 45, 1],
      ['radius', '穹顶半径', 170, 280, 1],
      ['rotationY', '穹顶朝向', -180, 180, 1],
      ['multiplier', '草坪明度', 0.75, 1.25, 0.01],
      ['fadeRadius', '裙边渐隐', 15, 60, 1],
    ] as const;
    for (const [key, label, min, max, step] of controls) {
      const row = document.createElement('label');
      const output = document.createElement('output');
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = String(min);
      slider.max = String(max);
      slider.step = String(step);
      slider.value = String(this.params[key]);
      slider.setAttribute('aria-label', label);
      output.value = slider.value;
      slider.addEventListener('input', () => {
        this.change(key, slider.valueAsNumber);
        output.value = slider.value;
      });
      row.append(label, slider, output);
      panel.append(row);
    }
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = '复制当前参数';
    copy.addEventListener('click', async () => {
      const json = JSON.stringify(this.params);
      try {
        await navigator.clipboard.writeText(json);
        copy.textContent = '参数已复制';
      } catch {
        const fallback = document.createElement('input');
        fallback.readOnly = true;
        fallback.value = json;
        fallback.setAttribute('aria-label', '当前参数');
        copy.replaceWith(fallback);
        fallback.select();
      }
    });
    panel.addEventListener('keydown', event => event.stopPropagation());
    const pylonCount = document.createElement('output');
    pylonCount.dataset.pylonCount = '';
    pylonCount.value = '标志柱 10/10 直立';
    this.pylonCounter = pylonCount;
    panel.append(copy, pylonCount);
    this.host.append(panel);
  }
}
