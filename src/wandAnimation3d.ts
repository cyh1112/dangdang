import { Vector3 } from 'three';
import { approach, clamp, mix, smoothstep } from './keyboard3d';
import { WAND_POUNCE_CONTACT, type WandPose } from './wandChase';

// The body height and paw positions are in the cat's ground plane. The head
// counter-rotates independently, so a forward-leaning body does not look down.
const POUNCE = [
  { time: 0, height: 0.44, pitch: 1.46, length: 0.93, frontZ: 0.46, frontY: 0.10, hindZ: -0.44, hindY: 0.10 },
  { time: 0.19, height: 0.75, pitch: 1.11, length: 1.13, frontZ: 0.89, frontY: 0.42, hindZ: -0.96, hindY: 0.11 },
  { time: 0.40, height: 1.00, pitch: 1.24, length: 1.18, frontZ: 1.06, frontY: 0.63, hindZ: -0.91, hindY: 0.40 },
  { time: WAND_POUNCE_CONTACT, height: 0.93, pitch: 1.44, length: 1.16, frontZ: 1.16, frontY: 0.46, hindZ: -0.78, hindY: 0.37 },
  { time: 0.76, height: 0.67, pitch: 1.57, length: 1.04, frontZ: 0.81, frontY: 0.10, hindZ: -0.60, hindY: 0.26 },
  { time: 0.91, height: 0.56, pitch: 1.46, length: 0.94, frontZ: 0.58, frontY: 0.10, hindZ: -0.51, hindY: 0.10 },
  { time: 1, height: 0.66, pitch: 1.32, length: 1.02, frontZ: 0.52, frontY: 0.10, hindZ: -0.50, hindY: 0.10 },
];

export class WandAnimation3D {
  readonly forward = new Vector3(0, 0, 1);
  readonly right = new Vector3(1, 0, 0);
  readonly origin = new Vector3();
  private readonly limbAxis = new Vector3();
  private readonly bendAxis = new Vector3();
  private pose: WandPose;
  private tailPhase = 0;
  private tailSwayBlend = 0;
  blend = 0;
  heading = 0;
  pitch = 0;
  height = 0;
  length = 1;
  private readonly waitingTail = new Vector3();
  private foreZ = 0.52;
  private foreY = 0.10;
  private hindZ = -0.50;
  private hindY = 0.10;

  constructor(pose: WandPose) {
    this.pose = pose;
  }

  update(pose: WandPose, dt: number): void {
    this.pose = pose;
    this.tailSwayBlend += ((pose.waitingForPounce ? 1 : 0) - this.tailSwayBlend) * approach(8, dt);
    this.tailPhase = this.tailSwayBlend > 0.004 ? (this.tailPhase + dt * 4.15) % (Math.PI * 2) : 0;
    const airborne = pose.pounce >= 0;
    const standing = airborne || pose.recovery > 0 ||
      (!pose.groom && (pose.run > 0.035 || pose.stalk > 0.045 || pose.crouch > 0));
    // Settle onto the haunches in time to lift a paw for the first lick.
    this.blend += ((standing ? 1 : 0) - this.blend) * approach(standing || pose.groom ? 17 : 8, dt);
    if (this.blend < 0.004 && !standing) this.blend = 0;
    const turn = (pose.focus || standing ? pose.heading : 0) - this.heading;
    this.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * approach(standing ? 16 : 11, dt);
    this.forward.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    this.right.set(this.forward.z, 0, -this.forward.x);

    if (airborne) {
      const after = POUNCE.findIndex((key) => key.time >= pose.pounce);
      const next = POUNCE[Math.max(1, after)];
      const prev = POUNCE[Math.max(0, after - 1)];
      const u = smoothstep(prev.time, next.time, pose.pounce);
      this.height = mix(prev.height, next.height, u);
      this.pitch = mix(prev.pitch, next.pitch, u);
      this.length = mix(prev.length, next.length, u);
      this.foreZ = mix(prev.frontZ, next.frontZ, u);
      this.foreY = mix(prev.frontY, next.frontY, u);
      this.hindZ = mix(prev.hindZ, next.hindZ, u);
      this.hindY = mix(prev.hindY, next.hindY, u);
      return;
    }

    const suspension = Math.cos((pose.stride - 0.75) * Math.PI * 4);
    const gallopHeight = 0.66 + (0.13 + suspension * 0.05) * pose.run;
    const stalkHeight = 0.51 + suspension * pose.stalkPace * 0.016;
    this.height = mix(gallopHeight, stalkHeight, pose.stalk) - pose.crouch * 0.07;
    this.pitch = mix(1.32, 1.42, pose.stalk)
      + Math.sin(pose.stride * Math.PI * 2) * pose.run * (1 - pose.stalk) * 0.10
      + pose.crouch * 0.04;
    this.length = 1.02 + (0.05 + suspension * 0.09) * pose.run * (1 - pose.stalk) - pose.crouch * 0.09;
  }

  // Sample in order from the anchored root to the tip of the Catmull-Rom curve.
  tailPoint(base: Vector3, index: number, segments: number, out: Vector3): Vector3 {
    if (index === 0) {
      this.waitingTail.copy(base);
      return out.copy(base);
    }
    const w = index / segments;
    const { stride, stalk } = this.pose;
    out.copy(base)
      .addScaledVector(this.forward, -1.33 * w)
      .addScaledVector(this.right, 0.10 * w * Math.sin((stride - w * 0.3) * Math.PI * 2));
    out.y += mix(0.30, 0.10, stalk) * w + 0.12 * Math.sin(w * Math.PI);
    if (this.tailSwayBlend <= 0.004) return out;

    // Each segment follows the one before it. Bend the outer half back into
    // a hook once per sweep cycle without stretching the tail or moving its root.
    const u = (index - 0.5) / segments;
    const phase = this.tailPhase - u * 0.85;
    const yaw = (0.25 + 0.88 * u) * Math.sin(phase + 1.32);
    const curl = (0.5 + 0.5 * Math.sin(phase)) ** 2;
    const pitch = 0.26 - 0.46 * u + 0.20 * Math.sin(phase + 1.1)
      + 2.80 * curl * smoothstep(0.34, 0.96, u);
    const length = 1.36 / segments;
    const reach = length * Math.cos(pitch);
    this.waitingTail.addScaledVector(this.forward, -reach * Math.cos(yaw))
      .addScaledVector(this.right, reach * Math.sin(yaw));
    this.waitingTail.y += length * Math.sin(pitch);
    return out.lerp(this.waitingTail, this.tailSwayBlend);
  }

  paw(front: boolean, side: number, out: Vector3): Vector3 {
    const { stride, run, stalk, stalkPace, pounce } = this.pose;
    let along = front ? 0.52 : -0.50;
    let lift = 0.10;
    if (pounce >= 0) {
      along = front ? this.foreZ + side * 0.06 : this.hindZ - side * 0.07;
      lift = front ? this.foreY : this.hindY;
    } else {
      // A stalk places one foot at a time with a long support phase, while
      // the gallop uses staggered pairs and spends more time off the ground.
      const gallopOffset = front ? (side < 0 ? 0.54 : 0.43) : (side < 0 ? 0.03 : 0.14);
      const stalkOffset = front ? (side < 0 ? 0.25 : 0.75) : (side < 0 ? 0 : 0.50);
      const offset = mix(gallopOffset, stalkOffset, stalk);
      const cycle = (stride + 1 - offset) % 1;
      const support = mix(0.40, 0.74, stalk);
      const swing = clamp((cycle - support) / (1 - support), 0, 1);
      const sweep = cycle < support ? 0.5 - cycle / support : smoothstep(0, 1, swing) - 0.5;
      along += sweep * mix((front ? 0.89 : 0.82) * run, 0.60 * stalkPace, stalk);
      lift += Math.sin(swing * Math.PI) * mix((front ? 0.28 : 0.34) * run, 0.087 * stalkPace, stalk);
    }
    return out.copy(this.origin)
      .addScaledVector(this.forward, along)
      .addScaledVector(this.right, side * (front ? 0.27 : 0.31))
      .setY(lift);
  }

  joint(start: Vector3, foot: Vector3, front: boolean, out: Vector3): Vector3 {
    this.limbAxis.subVectors(foot, start).normalize();
    this.bendAxis.copy(this.forward).addScaledVector(this.limbAxis, -this.forward.dot(this.limbAxis));
    return out.copy(start).lerp(foot, front ? 0.47 : 0.43)
      .addScaledVector(this.bendAxis, front ? -0.19 : 0.28);
  }
}
