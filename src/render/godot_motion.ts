import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';
import type { ClipSpec, MotionKind, MotionManifest } from '../contracts';

export const GODOT_MOTION_ASSETS = '/assets/godot-motion-v1/';

interface TrackIndex { target: string; offset: number; count: number }
interface ClipIndex { name: MotionKind; tracks: TrackIndex[] }
export interface ActionCatalogue {
  items: { name: MotionKind; label: string; source: string }[];
  clips: ClipSpec[];
}

export async function fetchMotionJson<T>(name: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(GODOT_MOTION_ASSETS + name, { signal });
  if (!response.ok) throw new Error(`动作包载入失败 (${response.status}): ${name}`);
  return response.json();
}

export function decodeGodotClips(bytes: ArrayBuffer, index: ClipIndex[], specs: readonly ClipSpec[]): AnimationClip[] {
  const view = new DataView(bytes);
  const entries = new Map(index.map((clip) => [clip.name, clip]));
  return specs.map((spec) => {
    const entry = entries.get(spec.name);
    if (!entry?.tracks.length) throw new Error(`缺少骨骼轨道: ${spec.name}`);
    const tracks = entry.tracks.map(({ target, offset, count }) => {
      const rotation = target.endsWith('.quaternion');
      const width = rotation ? 4 : 3;
      const size = rotation ? 2 : 4;
      if (count < 1 || offset < 0 || offset + count * width * size > bytes.byteLength) {
        throw new Error(`无效骨骼轨道: ${spec.name} ${target}`);
      }
      const times = Float32Array.from({ length: count }, (_, frame) => Math.min(frame / spec.root_hz, spec.length));
      const values = Float32Array.from({ length: count * width }, (_, i) => rotation
        ? view.getInt16(offset + i * size, true) / 32767
        : view.getFloat32(offset + i * size, true));
      if (rotation) {
        for (let i = 0; i < values.length; i += 4) {
          const n = Math.hypot(values[i], values[i + 1], values[i + 2], values[i + 3]);
          for (let k = 0; k < 4; k++) values[i + k] /= n;
        }
      }
      return rotation ? new QuaternionKeyframeTrack(target, times, values) : new VectorKeyframeTrack(target, times, values);
    });
    return new AnimationClip(spec.name, spec.length, tracks);
  });
}

export async function loadGodotMotionPack(name: string, specs: readonly ClipSpec[], signal?: AbortSignal): Promise<AnimationClip[]> {
  const [index, bytes] = await Promise.all([
    fetchMotionJson<ClipIndex[]>(name + '.json', signal),
    fetch(GODOT_MOTION_ASSETS + name + '.bin', { signal }).then((response) => {
      if (!response.ok) throw new Error(`动作轨道载入失败 (${response.status}): ${name}`);
      return response.arrayBuffer();
    }),
  ]);
  return decodeGodotClips(bytes, index, specs);
}

export const loadGodotMotionManifest = () => fetchMotionJson<MotionManifest>('motion.json');
