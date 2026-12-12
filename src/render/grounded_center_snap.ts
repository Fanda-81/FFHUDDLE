import { Bone, Quaternion, Vector3 } from 'three';

type Limb = readonly [Bone, Bone, Bone];

/** Two-link IK for the planted centre. The existing knee/elbow plane supplies the pole. */
export class GroundedCenterSnap {
  private readonly origin = new Vector3();
  private readonly joint = new Vector3();
  private readonly tip = new Vector3();
  private readonly axis = new Vector3();
  private readonly pole = new Vector3();
  private readonly bend = new Vector3();
  private readonly goal = new Vector3();
  private readonly current = new Vector3();
  private readonly desired = new Vector3();
  private readonly world = new Quaternion();
  private readonly inverseParent = new Quaternion();
  private readonly change = new Quaternion();
  private readonly tipWorld = new Quaternion();
  private readonly originals = new Map<Bone, Quaternion>();
  private readonly touched = new Set<Bone>();

  register(limb: Limb): void {
    for (const bone of limb) this.originals.set(bone, new Quaternion());
  }

  restore(): void {
    for (const bone of this.touched) bone.quaternion.copy(this.originals.get(bone)!);
    this.touched.clear();
  }

  plant(limb: Limb, yOffset: number, weight: number): void {
    limb[2].getWorldPosition(this.goal);
    this.goal.y += yOffset;
    this.reach(limb, this.goal, weight);
  }

  reach(limb: Limb, target: Vector3, weight: number): void {
    const [upper, lower, end] = limb;
    upper.getWorldPosition(this.origin);
    lower.getWorldPosition(this.joint);
    end.getWorldPosition(this.tip);
    end.getWorldQuaternion(this.tipWorld);
    const lengthA = this.origin.distanceTo(this.joint), lengthB = this.joint.distanceTo(this.tip);
    this.axis.copy(target).sub(this.origin);
    const requested = this.axis.length();
    if (requested < 1e-5 || lengthA < 1e-5 || lengthB < 1e-5) return;
    this.axis.divideScalar(requested);
    this.pole.copy(this.joint).sub(this.origin);
    this.pole.addScaledVector(this.axis, -this.pole.dot(this.axis));
    if (this.pole.lengthSq() < 1e-6) {
      this.pole.set(0, 0, 1).addScaledVector(this.axis, -this.axis.z);
    }
    this.pole.normalize();
    const distance = Math.min(lengthA + lengthB - .003, Math.max(Math.abs(lengthA - lengthB) + .003, requested));
    const along = (lengthA * lengthA + distance * distance - lengthB * lengthB) / (2 * distance);
    this.bend.copy(this.origin).addScaledVector(this.axis, along)
      .addScaledVector(this.pole, Math.sqrt(Math.max(0, lengthA * lengthA - along * along)));
    this.tip.copy(this.origin).addScaledVector(this.axis, distance);
    this.aim(upper, lower, this.bend, weight);
    this.aim(lower, end, this.tip, weight);
    this.apply(end, this.tipWorld, weight);
  }

  private aim(bone: Bone, child: Bone, target: Vector3, weight: number): void {
    bone.getWorldPosition(this.origin);
    child.getWorldPosition(this.current).sub(this.origin).normalize();
    this.desired.copy(target).sub(this.origin).normalize();
    this.change.setFromUnitVectors(this.current, this.desired);
    bone.getWorldQuaternion(this.world).premultiply(this.change);
    this.apply(bone, this.world, weight);
  }

  private apply(bone: Bone, world: Quaternion, weight: number): void {
    if (!this.touched.has(bone)) {
      this.originals.get(bone)!.copy(bone.quaternion);
      this.touched.add(bone);
    }
    bone.parent!.getWorldQuaternion(this.inverseParent).invert().multiply(world);
    bone.quaternion.slerp(this.inverseParent, weight);
    bone.updateWorldMatrix(false, true);
  }
}
