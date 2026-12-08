import type { Vec2 } from '../../contracts';
export class PursuitController {
    target(position: Vec2, holder: {
        position: Vec2;
        velocity: Vec2;
    }, maxSpeed: number): Vec2 {
        let time = Math.min(1.8, Math.hypot(holder.position.x - position.x, holder.position.z - position.z) / Math.max(.1, maxSpeed));
        for (let i = 0; i < 3; i++)
            time = Math.min(1.8, Math.hypot(holder.position.x + holder.velocity.x * time - position.x, holder.position.z + holder.velocity.z * time - position.z) / Math.max(.1, maxSpeed));
        return { x: holder.position.x + holder.velocity.x * time, z: holder.position.z + holder.velocity.z * time };
    }
}
