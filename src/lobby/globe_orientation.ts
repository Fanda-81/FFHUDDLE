import { Quaternion } from 'three';

/** Swing–twist decomposition about world Y. At an exact end-over-end flip, longitude is indeterminate. */
export function uprightLongitude(current: Quaternion, fallbackYaw: number, target: Quaternion): number {
  const yaw = Math.hypot(current.y,current.w) > 1e-6 ? 2 * Math.atan2(current.y,current.w) : fallbackYaw;
  target.set(0,Math.sin(yaw / 2),0,Math.cos(yaw / 2));
  return yaw;
}
