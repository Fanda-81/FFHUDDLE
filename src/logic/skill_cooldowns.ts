/** Input: skill/group IDs, duration and fixed dt seconds. Output: accepted flag and remaining/progress DTO.
 * Example: const c = new SkillCooldowns(); if(c.activate('spin',1.5)) emitSpin(); c.step(1/60).
 * Multiple skills may share a group; activation is atomic, zero-duration releases still require one step.
 */
import { nonnegative } from './types';
export class SkillCooldowns {
  private entries = new Map<string,{ remaining:number; duration:number }>();
  activate(group: string, seconds: number): boolean {
    nonnegative(seconds);
    if (this.entries.has(group)) return false;
    this.entries.set(group,{remaining:seconds,duration:seconds}); return true;
  }
  step(dt: number): void {
    nonnegative(dt);
    for (const [id,e] of this.entries) {
      e.remaining = Math.max(0,e.remaining-dt);
      if (e.remaining === 0 && dt > 0) this.entries.delete(id);
    }
  }
  status(group: string) {
    const e = this.entries.get(group);
    return { remaining:e?.remaining ?? 0, ready:!e, progress:e ? (e.duration ? 1-e.remaining/e.duration : 0) : 1 };
  }
  reset(): void { this.entries.clear(); }
}
