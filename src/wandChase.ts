interface Point {
  x: number;
  y: number;
}

type ApproachPhase = 'watch' | 'run' | 'stalk' | 'crouch';

interface Pounce {
  from: Point;
  aim: Point;
  landing: Point;
  correction: Point;
  duration: number;
  elapsed: number;
}

interface Windup {
  aim: Point;
  elapsed: number;
  duration: number;
}

interface WandGroom {
  kind: 'groom';
  side: -1 | 1;
  elapsed: number;
  duration: number;
}

export interface WandPose {
  heading: number;
  aimHeading: number;
  focus: boolean;
  stride: number;
  run: number;
  stalk: number;
  stalkPace: number;
  pounce: number;
  crouch: number;
  waitingForPounce: boolean;
  recovery: number;
  groom: WandGroom | null;
  lookY: number;
}

export const WAND_POUNCE_CONTACT = 0.57;
const STEER_UNTIL = 0.32;
const MAX_CORRECTION_LENGTHS = 0.32;
const CATCH_START = 0.40;
const CATCH_END = 0.85;
const CATCH_RADIUS_LENGTHS = 0.5;
const WATCH_TIME = 0.28;
const CROUCH_BLEND_TIME = 0.24;
const MIN_WINDUP_TIME = 0.5;
const MAX_WINDUP_TIME = 3;
const RECOVERY_TIME = 0.26;
const MISS_GROOM_CHANCE = 0.5;
const MIN_GROOM_TIME = 3;
const MAX_GROOM_TIME = 5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function ease(value: number): number {
  return value * value * (3 - 2 * value);
}

export class WandChase {
  readonly position: Point;
  readonly size: number;
  readonly bodyLength: number;
  readonly pose: WandPose = {
    heading: 0, aimHeading: 0, focus: false, stride: 0, run: 0, stalk: 0, stalkPace: 0,
    pounce: -1, crouch: 0, waitingForPounce: false, recovery: 0, groom: null, lookY: 0,
  };
  target: Point | null = null;
  private readonly velocity: Point = { x: 0, y: 0 };
  private phase: ApproachPhase = 'watch';
  private watchedFor = 0;
  private windup: Windup | null = null;
  private pounce: Pounce | null = null;
  private lastCatch: Point | null = null;
  private recovery = 0;

  constructor(start: Point, size: number) {
    this.position = { x: start.x, y: start.y };
    this.size = size;
    // The projected nose-to-rump length is a little over half the game canvas height.
    this.bodyLength = size * 0.56;
  }

  private keepInside(point: Point, width: number, height: number, reach = 0): void {
    // The camera looks down at the cat, so its projected paws have less
    // reach toward the top corners. Give them room until the cat lands.
    const padX = Math.min(this.size * (0.33 - 0.13 * reach), width / 2);
    const padTop = Math.min(this.size * (0.36 - 0.20 * reach), height / 2);
    const padBottom = Math.min(this.size * (0.36 - 0.04 * reach), height / 2);
    point.x = clamp(point.x, padX, width - padX);
    point.y = clamp(point.y, padTop, height - padBottom);
  }

  private watch(): void {
    this.phase = 'watch';
    this.watchedFor = 0;
    this.windup = null;
  }

  private launch(target: Point, distance: number, width: number, height: number): void {
    // Leave the body behind the wand at contact so the front paws reach it first.
    const travel = Math.max(0, distance - this.bodyLength * 0.18) / Math.max(1, distance);
    const landing = {
      x: this.position.x + (target.x - this.position.x) * travel,
      y: this.position.y + (target.y - this.position.y) * travel,
    };
    this.keepInside(landing, width, height, 1);
    const lengths = Math.hypot(landing.x - this.position.x, landing.y - this.position.y) / this.bodyLength;
    this.pounce = {
      from: { ...this.position },
      aim: { ...target },
      landing,
      correction: { x: 0, y: 0 },
      duration: 0.40 + 0.066 * lengths,
      elapsed: 0,
    };
    this.velocity.x = 0;
    this.velocity.y = 0;
    this.windup = null;
    this.pose.pounce = 0;
  }

  private stepPounce(attack: Pounce, dt: number, target: Point | null): void {
    const steeringTime = Math.min(dt, attack.duration * STEER_UNTIL - attack.elapsed);
    if (target && steeringTime > 0) {
      // Correct relative to the original aim, so many small moves cannot steer
      // the cat indefinitely or reverse a short hop.
      const dx = target.x - attack.aim.x;
      const dy = target.y - attack.aim.y;
      const vx = attack.aim.x - attack.from.x;
      const vy = attack.aim.y - attack.from.y;
      const distance = Math.hypot(vx, vy);
      const limit = Math.min(this.bodyLength * MAX_CORRECTION_LENGTHS, distance * 0.20);
      const scale = Math.min(1, limit / Math.max(1, Math.hypot(dx, dy)));
      const blend = 1 - Math.exp(-steeringTime * 14);
      const correction = attack.correction;
      correction.x += (dx * scale - correction.x) * blend;
      correction.y += (dy * scale - correction.y) * blend;
      if (distance > 5) {
        this.pose.heading = Math.atan2(vx + correction.x, vy + correction.y);
      }
    }
    attack.elapsed = Math.min(attack.duration, attack.elapsed + dt);
    const progress = attack.elapsed / attack.duration;
    const travel = progress < WAND_POUNCE_CONTACT
      ? 0.94 * ease(progress / WAND_POUNCE_CONTACT)
      : 0.94 + 0.06 * ease((progress - WAND_POUNCE_CONTACT) / (1 - WAND_POUNCE_CONTACT));

    this.position.x = attack.from.x + (attack.landing.x + attack.correction.x - attack.from.x) * travel;
    this.position.y = attack.from.y + (attack.landing.y + attack.correction.y - attack.from.y) * travel;
    this.pose.pounce = progress;
    if (progress === 1) {
      this.pounce = null;
      this.recovery = RECOVERY_TIME;
      // The catch window has closed. Roll once at landing, before the next
      // pointer sample can release the latch for a successful catch.
      if (!this.lastCatch && Math.random() < MISS_GROOM_CHANCE) {
        this.pose.groom = {
          kind: 'groom',
          elapsed: 0,
          duration: MIN_GROOM_TIME + Math.random() * (MAX_GROOM_TIME - MIN_GROOM_TIME),
          side: Math.random() < 0.5 ? -1 : 1,
        };
      }
      this.watch();
    }
  }

  get canCatch(): boolean {
    return this.target !== null && !this.lastCatch &&
      this.pose.pounce >= CATCH_START && this.pose.pounce <= CATCH_END;
  }

  checkCatch(frontPaws: readonly Point[]): Point | null {
    const target = this.target;
    if (!target || !this.canCatch) return null;
    const radius = this.bodyLength * CATCH_RADIUS_LENGTHS;
    if (!frontPaws.some(paw => Math.hypot(paw.x - target.x, paw.y - target.y) <= radius)) return null;
    this.lastCatch = { ...target };
    return this.lastCatch;
  }

  private approachSpeed(target: Point, distance: number, dt: number, runSpeed: number, stalkSpeed: number): number {
    const lengths = distance / this.bodyLength;
    const turned = distance < 5 || Math.cos(this.pose.aimHeading - this.pose.heading) > 0.92;
    if (this.phase === 'watch') {
      this.watchedFor += dt;
      if (this.watchedFor < WATCH_TIME) return 0;
      this.phase = lengths > 6.65 ? 'run' : 'stalk';
    }

    // Separate thresholds keep small wand movements from toggling the gait at the edge.
    if (this.phase === 'run' && lengths <= 5.85) this.phase = 'stalk';
    else if (this.phase !== 'run' && lengths > 6.65) this.phase = 'run';
    if (this.phase === 'run') {
      this.windup = null;
      return runSpeed;
    }

    if (lengths > 4.04 || !turned) {
      this.phase = 'stalk';
      this.windup = null;
      if (lengths <= 4.04) return 0;
      return Math.min(stalkSpeed, (lengths - 3.78) * this.bodyLength * 4.2);
    }

    this.phase = 'crouch';
    if (!this.windup || Math.hypot(target.x - this.windup.aim.x, target.y - this.windup.aim.y) > this.bodyLength * 0.42) {
      this.windup = {
        aim: { ...target },
        elapsed: 0,
        duration: MIN_WINDUP_TIME + Math.random() * (MAX_WINDUP_TIME - MIN_WINDUP_TIME),
      };
    }
    if (Math.hypot(this.velocity.x, this.velocity.y) <= stalkSpeed * 0.36) this.windup.elapsed += dt;
    return 0;
  }

  step(dt: number, width: number, height: number): void {
    const recoveryLeft = this.recovery;
    this.recovery = Math.max(0, recoveryLeft - dt);
    const groom = this.pose.groom;
    if (groom) {
      groom.elapsed += Math.max(0, dt - recoveryLeft);
      if (groom.elapsed >= groom.duration) this.pose.groom = null;
    }
    // Keep recording the live wand while seated, then pursue its latest position.
    const target = this.pose.groom ? null : this.target;
    const dx = target ? target.x - this.position.x : 0;
    const dy = target ? target.y - this.position.y : 0;
    const distance = Math.hypot(dx, dy);
    const runSpeed = clamp(this.bodyLength * 6.1, 330, 870);
    const stalkSpeed = clamp(this.bodyLength * 1.20, 58, 192);
    this.pose.focus = target !== null;
    this.pose.lookY = clamp(-dy / this.bodyLength, -1, 1);
    if (target && distance > 5) this.pose.aimHeading = Math.atan2(dx, dy);

    if (this.pounce) {
      this.stepPounce(this.pounce, dt, target);
      const landingProgress = (this.pose.pounce - WAND_POUNCE_CONTACT) / (1 - WAND_POUNCE_CONTACT);
      this.keepInside(this.position, width, height, 1 - ease(clamp(landingProgress, 0, 1)));
    } else {
      this.pose.pounce = -1;
      if (this.lastCatch &&
          (!target || Math.hypot(target.x - this.lastCatch.x, target.y - this.lastCatch.y) > this.bodyLength * 0.34)) {
        this.lastCatch = null;
      }

      if (!target) this.watch();
      const tracking = target && !this.lastCatch && this.recovery === 0;
      const speed = tracking ? this.approachSpeed(target, distance, dt, runSpeed, stalkSpeed) : 0;
      const acceleration = 1 - Math.exp(-dt * (this.phase === 'run' ? 6.8 : 10));
      const direction = speed / Math.max(1, distance);
      this.velocity.x += (dx * direction - this.velocity.x) * acceleration;
      this.velocity.y += (dy * direction - this.velocity.y) * acceleration;
      this.position.x += this.velocity.x * dt;
      this.position.y += this.velocity.y * dt;
      this.keepInside(this.position, width, height);

      if (target && distance > 5) {
        const moving = Math.hypot(this.velocity.x, this.velocity.y);
        const heading = this.phase === 'run' && moving > stalkSpeed
          ? Math.atan2(this.velocity.x, this.velocity.y)
          : this.pose.aimHeading;
        const turn = heading - this.pose.heading;
        this.pose.heading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-dt * 12));
      }
      if (tracking && this.windup && this.windup.elapsed >= this.windup.duration) {
        const aimDistance = Math.hypot(target.x - this.position.x, target.y - this.position.y);
        this.launch(target, aimDistance, width, height);
      }
    }

    const speed = Math.hypot(this.velocity.x, this.velocity.y);
    const stalking = this.phase === 'stalk' || this.phase === 'crouch' || this.pounce !== null;
    this.pose.stalk += ((stalking ? 1 : 0) - this.pose.stalk) * (1 - Math.exp(-dt * 8));
    this.pose.stalkPace = clamp(speed / stalkSpeed, 0, 1);
    this.pose.run = clamp(speed / runSpeed, 0, 1);
    const strideLength = this.bodyLength * (1 - this.pose.stalk * 0.42);
    this.pose.stride = (this.pose.stride + dt * speed / strideLength) % 1;
    this.pose.waitingForPounce = (this.windup?.elapsed ?? 0) > 0;
    this.pose.crouch = this.windup ? clamp(this.windup.elapsed / CROUCH_BLEND_TIME, 0, 1) : 0;
    this.pose.recovery = this.recovery / RECOVERY_TIME;
  }
}
