/** Input/output: finite numeric DTOs in world units, X/Z ground, +Y up, yaw=0 faces +Z.
 * Import from ./index; host advances fixed dt and consumes returned events. No host APIs.
 */
export interface Vec2 { x: number; z: number }
export interface Vec3 extends Vec2 { y: number }
export type Team = 'home' | 'away';
export function finite(...values: number[]): void {
  if (!values.every(Number.isFinite)) throw new RangeError('Expected finite numbers');
}
export function nonnegative(value: number): number {
  finite(value); if (value < 0) throw new RangeError('Expected nonnegative number'); return value;
}
export function unitRandom(rand: () => number): number {
  const value = rand(); finite(value);
  if (value < 0 || value >= 1) throw new RangeError('PRNG must return [0,1)');
  return value;
}
