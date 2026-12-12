import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DataTexture,
  DynamicDrawUsage,
  EquirectangularReflectionMapping,
  Fog,
  Group,
  HalfFloatType,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Points,
  PointsMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  type Scene,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { FIELD, type MatchSimulation } from '../core/sim/match_simulation';
import { disposeTree } from './resources';
import { APRON, buildShenzhenFence } from './shenzhen_ground';
import { ShenzhenPylons } from './shenzhen_pylons';
import type { StreetScene } from './street';

const BASE_URL = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
const HDRI_URL = BASE_URL + 'hdri/montreal-snowy-park.hdr';
const TEXTURE_DIR = BASE_URL + 'assets/stadiums/shenzhen/';
const SKY_EXTENSION = 56;

export const MONTREAL_SKY_CONFIG = {
  height: 10.5, // Lowered virtual camera height (9..12) to eliminate ground/dome seam trunk kinks
  radius: 265,  // Expanded dome radius (240..280) to push snowy park trees into natural distant horizon
  rotationY: 62, // Aligns clearest dual open snow clearings (150°/330°) directly behind N/S endzones
  fadeRadius: 48,
  exposure: 0.85, // Calibrated inside 0.82..0.90 to avoid harsh blown-out snow glare
  environmentIntensity: 0.34,
  snowFlakeCountDesktop: 800,
  snowFlakeCountMobile: 620,
} as const;

export const MONTREAL_CAMERA = {
  compact: { distance: 23, height: 15.5, fov: 45, lookAhead: 24 },
  desktop: { distance: 26, height: 18, fov: 46, lookAhead: 27 },
} as const;

function makeMontrealPaint(flipped: boolean): CanvasTexture {
  const canvas = document.createElement('canvas');
  const width = (canvas.width = 512);
  const height = (canvas.height = 1024);
  const ctx = canvas.getContext('2d')!;
  const yard = (height * FIELD.yard) / (2 * FIELD.halfLength);
  const end = Math.round((FIELD.halfLength - FIELD.goal) / FIELD.yard) * yard;

  // Deep winter navy-blue endzones so bright white MONTREAL lettering & orange pylons pop clearly
  ctx.fillStyle = 'rgba(30, 58, 98, 0.86)';
  ctx.fillRect(0, 0, width, end);
  ctx.fillRect(0, height - end, width, end);

  // Subtle icy-blue inner border trim along endzone goal lines
  ctx.fillStyle = 'rgba(186, 224, 255, 0.45)';
  ctx.fillRect(0, end - 4, width, 4);
  ctx.fillRect(0, height - end, width, 4);

  // Bold high-contrast MONTREAL lettering in both endzones
  const drawEndzoneLabel = (cy: number, upsideDown: boolean) => {
    ctx.save();
    ctx.translate(width / 2, cy);
    if (upsideDown) ctx.rotate(Math.PI);
    ctx.font = '900 58px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(15, 29, 52, 0.90)';
    ctx.strokeText('MONTREAL', 0, 0);
    ctx.fillStyle = 'rgba(248, 252, 255, 0.95)';
    ctx.fillText('MONTREAL', 0, 0);
    ctx.restore();
  };
  drawEndzoneLabel(end * 0.5, flipped);
  drawEndzoneLabel(height - end * 0.5, !flipped);

  // Crisp pure-white perimeter & yard lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, width - 4, height - 4);
  for (let i = 0; i <= 10; i++) {
    const y = end + i * 5 * yard;
    ctx.fillStyle = i % 2 === 0 || i === 5 ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.68)';
    ctx.fillRect(0, y - 1.75, width, 3.5);
    if (i === 0 || i === 10) continue;
    for (const x of [44, width - 44]) {
      if (i % 2 && i !== 5) continue;
      ctx.save();
      ctx.translate(x, y + (flipped ? 14 : -14));
      if (flipped) ctx.rotate(Math.PI);
      ctx.font = 'bold 22px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.fillText(i === 5 ? 'MID' : String(Math.min(i, 10 - i) * 5), 0, 0);
      ctx.restore();
    }
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function buildMontrealGround(paint: Texture, fade: number) {
  const margin = SKY_EXTENSION;
  const fullWidth = 2 * (APRON.x + margin);
  const fullLength = 2 * (APRON.z + margin);
  const uniforms = {
    pitchPaint: { value: paint },
    turfFade: { value: fade },
    pitchHalf: { value: new Vector2(FIELD.halfWidth, FIELD.halfLength) },
    apronHalf: { value: new Vector2(APRON.x, APRON.z) },
  };
  const material = new MeshStandardMaterial({
    roughness: 0.94,
    metalness: 0,
    color: '#6b7e57', // Lower-saturation frosty winter turf matching snowy park dome temperature
    transparent: true,
    depthWrite: false,
    normalScale: new Vector2(0.65, 0.65),
    envMapIntensity: 0.14,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 snowGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nsnowGround = (modelMatrix * vec4(position, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `
        #include <common>
        varying vec2 snowGround;
        uniform sampler2D pitchPaint;
        uniform vec2 pitchHalf;
        uniform vec2 apronHalf;
        uniform float turfFade;
      `,
      )
      .replace(
        '#include <map_fragment>',
        `
        vec3 grass = diffuseColor.rgb;
        float blade = 1.0;
        #ifdef USE_MAP
          vec3 grassSample = texture2D(map, vMapUv).rgb;
          vec3 leaf = clamp(grassSample / vec3(0.066, 0.113, 0.027), 0.37, 1.8);
          blade = dot(leaf, vec3(0.23, 0.68, 0.09));
          float broadGrass = dot(texture2D(map, vMapUv * 0.28).rgb, vec3(0.21, 0.72, 0.07));
          grass *= mix(vec3(0.86), leaf, 0.48) * clamp(0.80 + broadGrass * 2.1, 0.82, 1.12);
        #endif
        vec2 fromApron = abs(snowGround) - apronHalf;
        float distanceOut = length(max(fromApron, 0.0));
        float coverage = 1.0 - smoothstep(0.0, turfFade, distanceOut);
        if (coverage < 0.004) discard;

        // Subtle winter mowing bands + organic procedural snow-frost patches
        float mow = smoothstep(-0.2, 0.2, sin(snowGround.y * 0.739)) * 0.025;
        float frostNoise =
          0.5 +
          0.28 * sin(snowGround.x * 0.43 + snowGround.y * 0.29) * cos(snowGround.y * 0.37 - snowGround.x * 0.19) +
          0.22 * sin(snowGround.x * 1.17 - snowGround.y * 0.91);

        // Desaturate grass slightly for crisp cold Canadian winter palette
        float luma = dot(grass, vec3(0.299, 0.587, 0.114));
        grass = mix(vec3(luma), grass, 0.64) * (0.94 + mow);

        // Thin frost dusting inside pitch; heavier snow drift accumulation along sidelines & outside apron
        vec2 edgeRatio = abs(snowGround) / pitchHalf;
        float edgeMask = smoothstep(0.76, 1.06, max(edgeRatio.x, edgeRatio.y));
        float outsidePitch = smoothstep(0.98, 1.15, max(edgeRatio.x, edgeRatio.y));
        float frostFactor = clamp(0.10 + frostNoise * 0.12 + edgeMask * 0.42 + outsidePitch * 0.56, 0.0, 0.92);
        vec3 snowColor = vec3(0.83, 0.88, 0.93); // Soft cool snow (never clipped pure white!)
        grass = mix(grass, snowColor, frostFactor);

        // Crisp high-contrast paint markings & MONTREAL endzones stay sharply legible above frost
        vec2 paintUV = snowGround / (pitchHalf * 2.0) + 0.5;
        paintUV.y = 1.0 - paintUV.y;
        if (all(lessThanEqual(abs(snowGround), pitchHalf))) {
          vec4 paint = texture2D(pitchPaint, paintUV);
          float paintGrain = clamp(0.58 + 0.42 * blade, 0.58, 1.12);
          vec3 painted = mix(grass, paint.rgb * paintGrain, paint.a);
          // Very light frost whisper over endzone paint only (never dulls white yard lines)
          grass = mix(painted, snowColor, 0.04 * frostNoise);
        }
        diffuseColor = vec4(grass, coverage);
      `,
      );
  };
  const root = new Mesh(new PlaneGeometry(fullWidth, fullLength), material);
  root.rotation.x = -Math.PI / 2;
  root.position.y = 0.02;
  root.receiveShadow = true;
  root.renderOrder = -10;

  function setGrass(color: Texture, normal: Texture, roughness: Texture, maxAnisotropy: number) {
    for (const texture of [color, normal, roughness]) {
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.repeat.set(fullWidth / 1.7, fullLength / 1.7);
      texture.anisotropy = Math.min(8, maxAnisotropy);
      texture.needsUpdate = true;
    }
    material.map = color;
    material.normalMap = normal;
    material.roughnessMap = roughness;
    material.roughness = 1;
    material.needsUpdate = true;
  }

  return { root, uniforms, setGrass };
}

function makeSnowFlakeTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.5, 'rgba(235, 245, 255, 0.55)');
  grad.addColorStop(1, 'rgba(235, 245, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** Single-draw-call ultra-lightweight snowfall (620..800 particles, pre-allocated TypedArrays, zero GC). */
export class MontrealSnowfall {
  readonly points: Points;
  readonly count: number;
  private readonly positions: Float32Array;
  private readonly fallSpeeds: Float32Array;
  private readonly swayPhases: Float32Array;
  private readonly posAttr: BufferAttribute;
  private readonly texture: CanvasTexture;
  private lastTime = 0;

  constructor(count: number) {
    this.count = count;
    this.positions = new Float32Array(count * 3);
    this.fallSpeeds = new Float32Array(count);
    this.swayPhases = new Float32Array(count);

    let seed = 20260214;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < count; i++) {
      this.positions[i * 3] = (rand() - 0.5) * 48;
      this.positions[i * 3 + 1] = 0.2 + rand() * 18.5;
      this.positions[i * 3 + 2] = (rand() - 0.5) * 76;
      this.fallSpeeds[i] = 1.15 + rand() * 1.35;
      this.swayPhases[i] = rand() * Math.PI * 2;
    }

    const geometry = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(DynamicDrawUsage);
    geometry.setAttribute('position', this.posAttr);

    this.texture = makeSnowFlakeTexture();
    const material = new PointsMaterial({
      size: 0.26,
      map: this.texture,
      color: 0xf4f9ff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.points = new Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.name = 'Montreal snowfall points';
  }

  update(totalTime: number): void {
    const dt = this.lastTime > 0 ? Math.min(0.05, Math.max(0.001, totalTime - this.lastTime)) : 1 / 60;
    this.lastTime = totalTime;
    const pos = this.positions;
    const speeds = this.fallSpeeds;
    const phases = this.swayPhases;
    for (let i = 0; i < this.count; i++) {
      const o = i * 3;
      const phase = phases[i];
      pos[o] += Math.sin(totalTime * 0.9 + phase) * 0.42 * dt;
      pos[o + 1] -= speeds[i] * dt;
      pos[o + 2] += Math.cos(totalTime * 0.7 + phase) * 0.25 * dt;
      if (pos[o + 1] < 0.12) {
        pos[o + 1] = 18.5;
      }
      if (pos[o] > 24) pos[o] -= 48;
      else if (pos[o] < -24) pos[o] += 48;
      if (pos[o + 2] > 38) pos[o + 2] -= 76;
      else if (pos[o + 2] < -38) pos[o + 2] += 76;
    }
    this.posAttr.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as PointsMaterial).dispose();
    this.texture.dispose();
  }
}

export class MontrealSnowPark implements StreetScene {
  readonly root = new Group();
  readonly vibeName = '蒙特利尔雪山公园球场';
  private readonly details = new Group();
  private readonly fog = new Fog('#d6e2ec', 68, 235);
  private sky?: GroundedSkybox;
  private skyTexture?: DataTexture;
  private ground?: ReturnType<typeof buildMontrealGround>;
  private pylons?: ShenzhenPylons;
  private snowfall?: MontrealSnowfall;
  private normal?: Texture;
  private reverse?: Texture;
  private reflection?: WebGLRenderTarget;
  private flipped = false;
  private active = false;
  private readonly textures = new Set<Texture>();
  private readonly texLoader = new TextureLoader();
  private readonly rgbeLoader = new RGBELoader().setDataType(HalfFloatType);
  private generation = 0;

  constructor(
    private readonly scene: Scene,
    private readonly renderer: WebGLRenderer,
    private readonly host: HTMLElement,
    private readonly mobile: boolean,
  ) {
    this.root.name = 'montreal-snow-park';
    this.root.add(this.details);
  }

  configureLighting(): void {
    this.scene.background = new Color('#c9d9e8');
    this.scene.fog = this.fog;
    this.scene.environment = this.reflection?.texture ?? null;
    this.scene.environmentIntensity = MONTREAL_SKY_CONFIG.environmentIntensity;
    this.scene.environmentRotation.y = (MONTREAL_SKY_CONFIG.rotationY * Math.PI) / 180;
  }

  resume(): void {
    if (this.active) return;
    this.active = true;
    this.configureLighting();
    const generation = ++this.generation;

    this.normal = makeMontrealPaint(false);
    this.textures.add(this.normal);
    this.ground = buildMontrealGround(this.normal, MONTREAL_SKY_CONFIG.fadeRadius);
    this.pylons ??= new ShenzhenPylons();
    this.snowfall = new MontrealSnowfall(
      this.mobile ? MONTREAL_SKY_CONFIG.snowFlakeCountMobile : MONTREAL_SKY_CONFIG.snowFlakeCountDesktop,
    );
    this.details.add(this.ground.root, this.pylons.mesh, this.pylons.shadows, this.snowfall.points);
    this.setFlipped(this.flipped);
    this.loadGround(generation);

    this.host.dataset.montrealSky = 'loading';
    this.rgbeLoader.load(
      HDRI_URL,
      (hdrTex) => {
        if (this.generation !== generation) {
          hdrTex.dispose();
          return;
        }
        hdrTex.mapping = EquirectangularReflectionMapping;
        hdrTex.needsUpdate = true;
        this.skyTexture = hdrTex;

        const sky = new GroundedSkybox(
          hdrTex,
          MONTREAL_SKY_CONFIG.height,
          MONTREAL_SKY_CONFIG.radius,
          this.mobile ? 28 : 40,
        );
        // Smooth upper-dome horizon transition to prevent any sharp tree-trunk break along ground/sphere seam
        const pos = sky.geometry.getAttribute('position');
        const horizonDrop = Math.min(8.5, MONTREAL_SKY_CONFIG.height * 0.62);
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          const weight = Math.max(0, Math.min(1, 1 + y / MONTREAL_SKY_CONFIG.height));
          const skyline = Math.max(0, y) * Math.max(0, 1 - y / 120) * 0.28;
          pos.setY(i, y - horizonDrop * weight - skyline);
        }
        pos.needsUpdate = true;
        sky.name = 'Montreal snowy park GroundedSkybox';
        sky.material.fog = true;
        sky.material.toneMapped = true;
        sky.position.y = MONTREAL_SKY_CONFIG.height;
        sky.rotation.y = (MONTREAL_SKY_CONFIG.rotationY * Math.PI) / 180;
        sky.renderOrder = -1;
        this.sky = sky;
        this.details.add(sky);
        this.scene.environmentRotation.y = sky.rotation.y;
        this.host.dataset.montrealSky = 'ready';

        const pmrem = new PMREMGenerator(this.renderer);
        try {
          pmrem.compileEquirectangularShader();
          this.reflection = pmrem.fromEquirectangular(hdrTex);
          this.scene.environment = this.reflection.texture;
          this.scene.environmentIntensity = MONTREAL_SKY_CONFIG.environmentIntensity;
        } catch (err) {
          console.warn('Montreal HDR environment reflection unavailable', err);
        } finally {
          pmrem.dispose();
        }
      },
      undefined,
      () => {
        if (this.generation !== generation) return;
        this.host.dataset.montrealSky = 'error';
      },
    );
  }

  suspend(): void {
    if (!this.active) return;
    this.active = false;
    this.generation++;

    if (this.scene.environment === this.reflection?.texture) this.scene.environment = null;
    this.reflection?.dispose();
    this.reflection = undefined;

    this.snowfall?.dispose();
    this.snowfall = undefined;

    this.details.traverse((item) => {
      if (item instanceof InstancedMesh) item.dispose();
    });
    if (this.ground) {
      const mat = this.ground.root.material;
      mat.map = mat.normalMap = mat.roughnessMap = null;
    }
    if (this.sky) {
      this.sky.material.map = null;
      this.sky.geometry.dispose();
      this.sky.material.dispose();
      this.sky = undefined;
    }
    this.skyTexture?.dispose();
    this.skyTexture = undefined;

    for (const tex of this.textures) tex.dispose();
    this.textures.clear();

    this.normal = undefined;
    this.reverse = undefined;
    this.ground = undefined;
    this.pylons?.forgetContacts();
    disposeTree(this.details);
    this.details.clear();
    delete this.host.dataset.montrealSky;
  }

  setFlipped(flipped: boolean): void {
    this.flipped = flipped;
    if (!this.ground || !this.normal) return;
    if (flipped && !this.reverse) {
      this.reverse = makeMontrealPaint(true);
      this.textures.add(this.reverse);
    }
    this.ground.uniforms.pitchPaint.value = flipped ? this.reverse! : this.normal;
  }

  resetPylons(): void {
    this.pylons?.reset();
  }

  updatePylons(dt: number, match: MatchSimulation): void {
    if (!this.pylons) return;
    const live = match.phase === 'live' || match.phase === 'flight';
    this.pylons.step(dt, match.players, match.ball, match.owner === null && live, live, match.playSerial);
  }

  setAtmosphere(): void {}
  applyPerformancePolicy(): void {}

  update(time: number): void {
    this.snowfall?.update(time);
  }

  dispose(): void {
    this.suspend();
    this.pylons = undefined;
    this.scene.environmentRotation.y = 0;
    this.root.removeFromParent();
  }

  private loadTexture(url: string, generation: number, onLoad: (texture: Texture) => void): void {
    const texture = this.texLoader.load(
      url,
      (loaded) => {
        if (this.generation === generation) onLoad(loaded);
      },
      undefined,
      () => {
        if (this.generation !== generation) return;
        this.textures.delete(texture);
        texture.dispose();
      },
    );
    this.textures.add(texture);
  }

  private loadGround(generation: number): void {
    const urls = ['grass-color.webp', 'grass-normal.png', 'grass-roughness.webp'] as const;
    const loaded: Texture[] = [];
    let ready = 0;
    urls.forEach((url, index) =>
      this.loadTexture(TEXTURE_DIR + url, generation, (texture) => {
        if (index === 0) texture.colorSpace = SRGBColorSpace;
        loaded[index] = texture;
        if (++ready === urls.length) {
          this.ground?.setGrass(loaded[0], loaded[1], loaded[2], this.renderer.capabilities.getMaxAnisotropy());
        }
      }),
    );
    this.loadTexture(TEXTURE_DIR + 'fence-net.png', generation, (texture) => {
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 2;
      const fence = buildShenzhenFence(texture);
      // Frost-tint fence curb & winter steel posts cleanly
      fence.traverse((obj) => {
        if (obj instanceof InstancedMesh && obj.material instanceof MeshStandardMaterial) {
          if (obj.count === 4) obj.material.color.set('#e8eff6');
          else if (!obj.material.map) obj.material.color.set('#455b70');
          else obj.material.color.set('#7a8f9e');
        }
      });
      this.details.add(fence);
      this.textures.delete(texture); // Owned & disposed via disposeTree(details)
    });
  }
}
