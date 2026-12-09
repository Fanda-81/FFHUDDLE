import {
  BoxGeometry, CanvasTexture, Color, EquirectangularReflectionMapping, Fog, Group, Mesh,
  MeshStandardMaterial, PlaneGeometry, PMREMGenerator, ShaderMaterial, SRGBColorSpace, TextureLoader,
  Vector2, type Scene, type Texture, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { FIELD } from '../core/sim/match_simulation';
import { disposeTree } from './resources';
import { makeFieldTexture, type StreetScene } from './street';
import './shenzhen_bay.css';

const PANORAMA_URL = import.meta.env.BASE_URL + 'assets/stadiums/shenzhen-bay.webp';
const RADIUS = 220;
const RESOLUTION = 48;
const DEFAULTS = { height: 18, rotationY: 75, multiplier: 1, fadeRadius: 42 };
const TURF = {
  stripeA: '#85B147', stripeB: '#93BE54', endzone: '#4A93D8',
  endText: 'FF-HUDDLE SHENZHEN', outline: '#17396D', shadow: '#20558E',
};

function resizeSource(image: CanvasImageSource, width: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = width / 2;
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function buildSkirt(fade: number, brightness: number) {
  const margin = 60;
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    uniforms: {
      halfField: { value: new Vector2(FIELD.halfWidth, FIELD.halfLength) },
      grass: { value: new Color('#7AA33B') },
      fade: { value: fade },
      brightness: { value: brightness },
    },
    vertexShader: `
      varying vec2 turf;
      void main() {
        turf = (modelMatrix * vec4(position, 1.0)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec2 halfField;
      uniform vec3 grass;
      uniform float fade;
      uniform float brightness;
      varying vec2 turf;
      void main() {
        float distanceFromPitch = length(max(abs(turf) - halfField, 0.0));
        float alpha = 1.0 - smoothstep(0.0, fade, distanceFromPitch);
        vec2 grainCell = floor(turf * 23.0);
        float grain = fract(sin(dot(grainCell, vec2(12.9898, 78.233))) * 43758.5453);
        grain = mix(grain, 0.5, smoothstep(0.02, 0.15, length(fwidth(turf))));
        float mow = 0.015 * cos(turf.y * 0.74);
        float edgeShade = 0.055 * (1.0 - smoothstep(0.0, 1.1, distanceFromPitch));
        gl_FragColor = vec4(grass * (brightness + mow + (grain - 0.5) * 0.05 - edgeShade), alpha);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(new PlaneGeometry(2 * (FIELD.halfWidth + margin), 2 * (FIELD.halfLength + margin)), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -0.02;
  return mesh;
}

export class ShenzhenBay implements StreetScene {
  readonly root = new Group();
  readonly vibeName = '深圳湾海滨场';
  private readonly params = { ...DEFAULTS };
  private readonly details = new Group();
  private readonly fog = new Fog('#B7DCF7', 95, 280);
  private panel?: HTMLElement;
  private sky?: GroundedSkybox;
  private turf?: MeshStandardMaterial;
  private skirt?: ReturnType<typeof buildSkirt>;
  private normal?: Texture;
  private reverse?: Texture;
  private reflection?: WebGLRenderTarget;
  private flipped = false;
  private active = false;
  private pending?: Texture;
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
    const resolution = this.mobile ? 512 : 768;
    this.normal = makeFieldTexture(false, TURF, resolution);
    this.turf = new MeshStandardMaterial({
      map: this.normal, roughness: 0.9, color: new Color().setScalar(this.params.multiplier),
    });
    const field = new Mesh(new PlaneGeometry(2 * FIELD.halfWidth, 2 * FIELD.halfLength), this.turf);
    field.rotation.x = -Math.PI / 2;
    field.position.y = 0.035;
    field.receiveShadow = true;
    this.skirt = buildSkirt(this.params.fadeRadius, this.params.multiplier);
    this.details.add(field, this.skirt);
    this.setFlipped(this.flipped);
    const geometry = new BoxGeometry(0.19, 0.43, 0.19);
    const material = new MeshStandardMaterial({ color: '#FF8427', roughness: 0.8 });
    for (const x of [-1, 1]) {
      for (const z of [-1, 1]) {
        const pylon = new Mesh(geometry, material);
        pylon.position.set(x * (FIELD.halfWidth - 0.14), 0.25, z * (FIELD.halfLength - 0.15));
        this.details.add(pylon);
      }
    }

    this.host.dataset.shenzhenSky = 'loading';
    this.pending = new TextureLoader().load(PANORAMA_URL, texture => {
      if (generation !== this.generation) {
        texture.dispose();
        return;
      }
      this.pending = undefined;
      if (this.mobile) texture.image = resizeSource(texture.image, 2048);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 1;
      texture.needsUpdate = true;
      this.sky = new GroundedSkybox(texture, this.params.height, RADIUS, RESOLUTION);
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
    }, undefined, () => {
      if (generation !== this.generation) return;
      this.pending?.dispose();
      this.pending = undefined;
      this.host.dataset.shenzhenSky = 'error';
    });
    if (this.debug) this.openPanel();
  }

  suspend() {
    if (!this.active) return;
    this.active = false;
    this.generation++;
    this.pending?.dispose();
    this.pending = undefined;
    if (this.scene.environment === this.reflection?.texture) this.scene.environment = null;
    this.reflection?.dispose();
    this.reflection = undefined;
    if (this.turf) this.turf.map = null;
    this.normal?.dispose();
    this.reverse?.dispose();
    this.normal = undefined;
    this.reverse = undefined;
    this.turf = undefined;
    this.skirt = undefined;
    this.sky = undefined;
    disposeTree(this.details);
    this.details.clear();
    this.panel?.remove();
    this.panel = undefined;
    delete this.host.dataset.shenzhenSky;
  }

  setFlipped(flipped: boolean) {
    this.flipped = flipped;
    if (!this.turf || !this.normal) return;
    if (flipped && !this.reverse) this.reverse = makeFieldTexture(true, TURF, this.mobile ? 512 : 768);
    this.turf.map = flipped ? this.reverse! : this.normal;
  }

  setAtmosphere() {}
  applyPerformancePolicy() {}
  update() {}
  dispose() {
    this.suspend();
    this.scene.environmentRotation.y = 0;
    this.root.removeFromParent();
  }

  private placeSky() {
    if (!this.sky) return;
    this.sky.position.y = this.params.height;
    this.sky.rotation.y = this.params.rotationY * Math.PI / 180;
    this.scene.environmentRotation.y = this.sky.rotation.y;
  }

  private change(key: keyof typeof DEFAULTS, value: number) {
    this.params[key] = value;
    if (key === 'height' && this.sky) {
      const geometry = new GroundedSkybox(this.sky.material.map!, value, RADIUS, RESOLUTION);
      this.sky.geometry.dispose();
      this.sky.geometry = geometry.geometry;
      geometry.material.dispose();
    }
    this.placeSky();
    if (this.turf) this.turf.color.setScalar(this.params.multiplier);
    if (this.skirt) {
      this.skirt.material.uniforms.fade.value = this.params.fadeRadius;
      this.skirt.material.uniforms.brightness.value = this.params.multiplier;
    }
  }

  private openPanel() {
    const panel = document.createElement('section');
    panel.className = 'shenzhen-sky-debug';
    panel.setAttribute('aria-label', '深圳场景调试');
    this.panel = panel;
    const controls = [
      ['height', '穹顶高度', 5, 45, 1],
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
    panel.append(copy);
    this.host.append(panel);
  }
}
