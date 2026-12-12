import {
  BoxGeometry, CanvasTexture, DoubleSide, Group, InstancedMesh, Mesh, MeshStandardMaterial,
  Object3D, PlaneGeometry, RepeatWrapping, SRGBColorSpace, Vector2, Vector3, type Texture,
} from 'three';
import { FIELD } from '../core/sim/match_simulation';

// Ground footprint measured from rooftop.fbx after Godot's horizontal normalization.
// The seaside fence keeps the footprint and panel construction with a lower profile.
export const APRON = { x: 17, z: 32.5 };
const FENCE = { wallHeight: 0.32, postHeight: 2.42, braceRise: 0.44, braceReach: 0.32, panelSpan: 3.4 };
const SKY_EXTENSION = 60;

export function makeShenzhenPaint(flipped: boolean): CanvasTexture {
  const canvas = document.createElement('canvas');
  const width = canvas.width = 512;
  const height = canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const yard = height * FIELD.yard / (2 * FIELD.halfLength);
  const end = Math.round((FIELD.halfLength - FIELD.goal) / FIELD.yard) * yard;
  ctx.fillStyle = 'rgba(60, 134, 188, .70)';
  ctx.fillRect(0, 0, width, end);
  ctx.fillRect(0, height - end, width, end);

  ctx.strokeStyle = 'rgba(255, 253, 239, .80)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, width - 3, height - 3);
  for (let i = 0; i <= 10; i++) {
    const y = end + i * 5 * yard;
    ctx.fillStyle = i % 2 === 0 || i === 5 ? 'rgba(255, 253, 239, .80)' : 'rgba(255, 253, 239, .57)';
    ctx.fillRect(0, y - 1.5, width, 3);
    if (i === 0 || i === 10) continue;
    for (const x of [44, width - 44]) {
      if (i % 2 && i !== 5) continue;
      ctx.save();
      ctx.translate(x, y + (flipped ? 14 : -14));
      if (flipped) ctx.rotate(Math.PI);
      ctx.font = 'bold 21px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(i === 5 ? 'MID' : String(Math.min(i, 10 - i) * 5), 0, 0);
      ctx.restore();
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export function buildShenzhenGround(paint: Texture, fade: number, brightness: number) {
  const margin = SKY_EXTENSION;
  const fullWidth = 2 * (APRON.x + margin);
  const fullLength = 2 * (APRON.z + margin);
  const uniforms = {
    pitchPaint: { value: paint },
    turfFade: { value: fade },
    turfBrightness: { value: brightness },
    pitchHalf: { value: new Vector2(FIELD.halfWidth, FIELD.halfLength) },
    apronHalf: { value: new Vector2(APRON.x, APRON.z) },
  };
  const material = new MeshStandardMaterial({
    roughness: 0.92, metalness: 0,
    color: '#869e4b', transparent: true, depthWrite: false,
    normalScale: new Vector2(0.72, 0.72), envMapIntensity: 0.09,
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 bayGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nbayGround = (modelMatrix * vec4(position, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec2 bayGround;
      uniform sampler2D pitchPaint;
      uniform vec2 pitchHalf;
      uniform vec2 apronHalf;
      uniform float turfFade;
      uniform float turfBrightness;
    `).replace('#include <map_fragment>', `
      vec3 grass = diffuseColor.rgb;
      float blade = 1.0;
      #ifdef USE_MAP
        vec3 grassSample = texture2D(map, vMapUv).rgb;
        vec3 leaf = clamp(grassSample / vec3(0.066, 0.113, 0.027), 0.37, 1.9);
        blade = dot(leaf, vec3(0.23, 0.68, 0.09));
        float broadGrass = dot(texture2D(map, vMapUv * 0.28).rgb, vec3(0.21, 0.72, 0.07));
        grass *= mix(vec3(0.84), leaf, 0.54) * clamp(0.79 + broadGrass * 2.4, 0.81, 1.16);
      #endif
      vec2 fromApron = abs(bayGround) - apronHalf;
      float distanceOut = length(max(fromApron, 0.0));
      float coverage = 1.0 - smoothstep(0.0, turfFade, distanceOut);
      if (coverage < 0.004) discard;
      float distanceToWall = abs(max(fromApron.x, fromApron.y));
      float contactAO = (1.0 - smoothstep(0.02, 0.85, distanceToWall)) * 0.23;
      float mow = smoothstep(-0.2, 0.2, sin(bayGround.y * 0.739)) * 0.031;
      float macro = sin(bayGround.x * 0.73 + bayGround.y * 0.19) * sin(bayGround.y * 0.83) * 0.027;
      grass *= (1.0 - contactAO + mow + macro) * turfBrightness;
      vec2 paintUV = bayGround / (pitchHalf * 2.0) + 0.5;
      paintUV.y = 1.0 - paintUV.y;
      if (all(lessThanEqual(abs(bayGround), pitchHalf))) {
        vec4 paint = texture2D(pitchPaint, paintUV);
        float paintGrain = clamp(0.42 + 0.57 * blade, 0.43, 1.23);
        grass = mix(grass * 1.04, paint.rgb * paintGrain, paint.a);
      }
      float turfLuma = dot(grass, vec3(0.299, 0.587, 0.114));
      grass = mix(vec3(turfLuma), grass, 0.88);
      diffuseColor = vec4(grass, coverage);
    `);
  };
  const root = new Mesh(new PlaneGeometry(fullWidth, fullLength), material);
  root.rotation.x = -Math.PI / 2;
  root.position.y = 0.02;
  root.receiveShadow = true;
  // Draw the blended turf after opaque objects and before translucent field markings and player indicators.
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

export function buildShenzhenFence(net: Texture): Group {
  const root = new Group();
  root.name = 'Shenzhen fence (3 instanced draws)';
  const ranges = [
    { x: -APRON.x, z: 0, length: APRON.z * 2, turn: Math.PI / 2 },
    { x: APRON.x, z: 0, length: APRON.z * 2, turn: -Math.PI / 2 },
    { x: 0, z: -APRON.z, length: APRON.x * 2, turn: 0 },
    { x: 0, z: APRON.z, length: APRON.x * 2, turn: Math.PI },
  ];
  const panels = ranges.reduce((sum, run) => sum + Math.ceil(run.length / FENCE.panelSpan), 0);
  const walls = new InstancedMesh(new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial({ color: '#e2e3d8', roughness: 0.96 }), 4);
  const steel = new InstancedMesh(new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial({ color: '#315742', roughness: 0.85 }), panels * 3 + 8);
  const mesh = new InstancedMesh(new PlaneGeometry(1, 1),
    new MeshStandardMaterial({ color: '#68846f', map: net, side: DoubleSide,
      roughness: 0.85, alphaTest: 0.30, alphaToCoverage: true }), panels * 2);
  net.wrapS = net.wrapT = RepeatWrapping;
  net.repeat.set(2, 2);
  const pose = new Object3D();
  const worldY = new Vector3(0, 1, 0);
  const vector = new Vector3();
  let post = 0, face = 0;
  ranges.forEach(({x, z, length, turn}, index) => {
    const size = Math.ceil(length / FENCE.panelSpan);
    const span = length / size;
    const dx = Math.cos(turn), dz = -Math.sin(turn);
    const nx = Math.sin(turn), nz = Math.cos(turn);
    const put = (batch: InstancedMesh, i: number, along: number, y: number, inset: number,
      sx: number, sy: number, sz: number, leaning = false) => {
      pose.position.set(x + dx * along + nx * inset, y, z + dz * along + nz * inset);
      pose.rotation.set(0, turn, 0);
      if (leaning && batch === steel) {
        vector.set(nx * FENCE.braceReach, FENCE.braceRise, nz * FENCE.braceReach).normalize();
        pose.quaternion.setFromUnitVectors(worldY, vector);
      } else if (leaning) pose.rotateX(Math.atan2(FENCE.braceReach, FENCE.braceRise));
      pose.scale.set(sx, sy, sz);
      pose.updateMatrix();
      batch.setMatrixAt(i, pose.matrix);
    };
    put(walls, index, 0, FENCE.wallHeight * 0.5, 0, length, FENCE.wallHeight, 0.24);
    const slant = Math.hypot(FENCE.braceRise, FENCE.braceReach);
    for (let i = 0; i <= size; i++) {
      const offset = i * span - length / 2;
      put(steel, post++, offset, FENCE.postHeight / 2, 0, 0.075, FENCE.postHeight, 0.075);
      put(steel, post++, offset, FENCE.postHeight + FENCE.braceRise / 2,
        FENCE.braceReach / 2, 0.067, slant, 0.067, true);
      if (i === size) continue;
      const middle = offset + span / 2;
      put(steel, post++, middle, FENCE.postHeight, 0, span, 0.055, 0.055);
      put(mesh, face++, middle, (FENCE.wallHeight + FENCE.postHeight) / 2, 0,
        span, FENCE.postHeight - FENCE.wallHeight, 1);
      put(mesh, face++, middle, FENCE.postHeight + FENCE.braceRise / 2,
        FENCE.braceReach / 2, span, slant, 1, true);
    }
  });
  root.add(walls, steel, mesh);
  return root;
}
