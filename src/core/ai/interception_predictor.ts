import type { Vec2 } from '../../contracts';
export interface BallObservation {
    position: {
        x: number;
        y: number;
        z: number;
    };
    velocity: {
        x: number;
        y: number;
        z: number;
    };
    acceleration: {
        x: number;
        y: number;
        z: number;
    };
}
/** Short-horizon estimate from observed position/velocity/acceleration only; never reads the selected receiver or route. */
export class InterceptionPredictor {
    predict(ball: BallObservation, maxSeconds = 1.2): {
        point: Vec2;
        seconds: number;
    } {
        let seconds = maxSeconds;
        for (let t = .02; t <= maxSeconds; t += .02) {
            const height = ball.position.y + ball.velocity.y * t + .5 * ball.acceleration.y * t * t;
            if (height <= 1.2 && (ball.velocity.y + ball.acceleration.y * t) < 0) {
                seconds = t;
                break;
            }
        }
        return { seconds, point: { x: ball.position.x + ball.velocity.x * seconds + .5 * ball.acceleration.x * seconds * seconds, z: ball.position.z + ball.velocity.z * seconds + .5 * ball.acceleration.z * seconds * seconds } };
    }
    reachable(from: Vec2, to: Vec2, seconds: number, speed: number, reaction: number) { const distance = Math.hypot(to.x - from.x, to.z - from.z); return distance <= Math.max(0, seconds - reaction) * speed; }
}
