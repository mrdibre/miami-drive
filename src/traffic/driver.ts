import type { DriverInput } from '../core/input';
import { STANDSTILL_SPEED_MS } from '../vehicle/drivetrain';
import { maxSteerAngle } from '../vehicle/steering';
import type { Vehicle } from '../vehicle/vehicle';
import type { TrafficConfig } from './trafficConfig';
import type { LanePose, TrafficGraph } from './trafficGraph';

export interface DriverConstraint {
  gap: number;
  leaderSpeed: number;
}

export interface RouteCursor {
  segment: number;
  distance: number;
  next: number;
}

export interface Driver {
  readonly route: Readonly<RouteCursor>;
  place(segment: number, distance: number): void;
  limitSpeed(maxSpeed: number): void;
  step(dt: number, constraint: DriverConstraint | null, out: DriverInput): void;
  distanceToSegmentEnd(): number;
  lateralError(): number;
  headingError(): number;
  upcoming(visit: (segment: number, startAhead: number) => void): void;
}

const ROUTE_CAPACITY = 16;
const PROJECTION_BEHIND = 2;
const PROJECTION_AHEAD = 10;
const CURVE_SAMPLE_SPACING = 1;
const CURVE_SAMPLE_CAPACITY = 512;
const MIN_CURVATURE = 1e-4;
const EPSILON = 0.01;
const MIN_DESIRED_SPEED = 0.1;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const wrapAngle = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

export function createDriver(vehicle: Vehicle, graph: TrafficGraph, cfg: TrafficConfig): Driver {
  const { segments } = graph;
  const route: RouteCursor = { segment: -1, distance: 0, next: -1 };
  const queue = new Int32Array(ROUTE_CAPACITY);
  let count = 0;
  let previous = -1;
  let odometer = 0;
  const pose: LanePose = { x: 0, z: 0, yaw: 0 };
  const sampleYaw = new Float64Array(CURVE_SAMPLE_CAPACITY);
  const sampleSpeed = new Float64Array(CURVE_SAMPLE_CAPACITY);
  const turnSum = new Float64Array(CURVE_SAMPLE_CAPACITY);
  let yaw = 0;
  let laneYaw = 0;
  let lateral = 0;
  let speedReference = 0;

  const lengthOf = (slot: number) => segments[queue[slot]!]!.length;

  function pickNext(segment: number): number {
    const next = segments[segment]!.next;
    if (next.length === 0) throw new Error(`Traffic segment ${segment} has no next segment`);
    return next[Math.floor(Math.random() * next.length)]!;
  }

  function syncCursor(): void {
    route.segment = queue[0]!;
    route.next = count > 1 ? queue[1]! : -1;
  }

  function fillRoute(): void {
    const needed = Math.max(
      cfg.turn.horizon + cfg.turn.window + cfg.steering.lookaheadMax + PROJECTION_AHEAD,
      cfg.perception.horizon,
    );
    let ahead = -route.distance;
    for (let slot = 0; slot < count; slot++) ahead += lengthOf(slot);
    while (count < ROUTE_CAPACITY && ahead < needed) {
      queue[count] = pickNext(queue[count - 1]!);
      ahead += lengthOf(count);
      count++;
    }
    syncCursor();
  }

  function sampleAhead(ahead: number, out: LanePose): number {
    let s = route.distance + ahead;
    if (s < 0 && previous >= 0) {
      graph.sample(previous, segments[previous]!.length + s, out);
      return previous;
    }
    let slot = 0;
    while (slot < count - 1 && s > lengthOf(slot)) {
      s -= lengthOf(slot);
      slot++;
    }
    graph.sample(queue[slot]!, s, out);
    return queue[slot]!;
  }

  function project(x: number, z: number): void {
    let bestSquared = Number.POSITIVE_INFINITY;
    let bestSlot = 0;
    let bestDistance = route.distance;
    let segmentStart = -route.distance;
    for (let slot = 0; slot < count && segmentStart < PROJECTION_AHEAD; slot++) {
      const segment = segments[queue[slot]!]!;
      const from = -segmentStart - PROJECTION_BEHIND;
      const to = -segmentStart + PROJECTION_AHEAD;
      const { xs, zs, distances } = segment;
      for (let piece = 0; piece < xs.length - 1; piece++) {
        if (distances[piece + 1]! < from) continue;
        if (distances[piece]! > to) break;
        const ax = xs[piece]!;
        const az = zs[piece]!;
        const dx = xs[piece + 1]! - ax;
        const dz = zs[piece + 1]! - az;
        const lengthSquared = dx * dx + dz * dz;
        if (lengthSquared === 0) continue;
        const t = clamp(((x - ax) * dx + (z - az) * dz) / lengthSquared, 0, 1);
        const ox = x - (ax + dx * t);
        const oz = z - (az + dz * t);
        const squared = ox * ox + oz * oz;
        if (squared >= bestSquared) continue;
        const length = Math.sqrt(lengthSquared);
        bestSquared = squared;
        bestSlot = slot;
        bestDistance = distances[piece]! + t * length;
        laneYaw = Math.atan2(-dx, -dz);
        lateral = ((x - ax) * -dz + (z - az) * dx) / length;
      }
      segmentStart += segment.length;
    }
    odometer += bestDistance - route.distance;
    if (bestSlot > 0) {
      for (let slot = 0; slot < bestSlot; slot++) odometer += lengthOf(slot);
      previous = queue[bestSlot - 1]!;
      queue.copyWithin(0, bestSlot, count);
      count -= bestSlot;
    }
    route.distance = bestDistance;
    fillRoute();
  }

  function targetSpeed(): number {
    const { lateralAccel, horizon, window } = cfg.turn;
    const windowSamples = Math.max(1, Math.round(window / CURVE_SAMPLE_SPACING));
    const last = Math.min(2 * windowSamples + Math.floor(horizon / CURVE_SAMPLE_SPACING), CURVE_SAMPLE_CAPACITY - 1);
    // Samples sit on a grid fixed to the route rather than to the car, so the distance to a bend shrinks smoothly instead of in steps.
    const phase = ((odometer % CURVE_SAMPLE_SPACING) + CURVE_SAMPLE_SPACING) % CURVE_SAMPLE_SPACING;
    const gridOffset = -windowSamples * CURVE_SAMPLE_SPACING - phase;
    for (let i = 0; i <= last; i++) {
      const segment = sampleAhead(gridOffset + i * CURVE_SAMPLE_SPACING, pose);
      sampleYaw[i] = pose.yaw;
      sampleSpeed[i] = cfg.laneSpeed[segments[segment]!.kind];
      turnSum[i] = i === 0 ? 0 : turnSum[i - 1]! + Math.abs(wrapAngle(sampleYaw[i]! - sampleYaw[i - 1]!));
    }
    const brakeRoom = 2 * cfg.following.comfortDecel;
    let target = Number.POSITIVE_INFINITY;
    for (let i = 0; i + windowSamples <= last; i++) {
      const curvature = Math.max((turnSum[i + windowSamples]! - turnSum[i]!) / (windowSamples * CURVE_SAMPLE_SPACING), MIN_CURVATURE);
      const ahead = Math.max(gridOffset + i * CURVE_SAMPLE_SPACING, 0);
      const limit = Math.min(Math.sqrt(lateralAccel / curvature), sampleSpeed[Math.max(i, windowSamples)]!);
      target = Math.min(target, Math.sqrt(limit * limit + brakeRoom * ahead));
    }
    return target;
  }

  function readYaw(): void {
    const q = vehicle.body.rotation();
    yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
  }

  function idmAccel(speed: number, desired: number, constraint: DriverConstraint | null): number {
    const { timeHeadway, minGap, comfortDecel, maxAccel, accelExponent } = cfg.following;
    const free = 1 - Math.pow(speed / Math.max(desired, MIN_DESIRED_SPEED), accelExponent);
    if (!constraint) return maxAccel * free;
    const closing = speed - constraint.leaderSpeed;
    const desiredGap = minGap + Math.max(0, speed * timeHeadway + (speed * closing) / (2 * Math.sqrt(maxAccel * comfortDecel)));
    const ratio = desiredGap / Math.max(constraint.gap, EPSILON);
    return maxAccel * (free - ratio * ratio);
  }

  function steerToward(x: number, z: number, forwardSpeed: number, speed: number): number {
    const { lookaheadBase, lookaheadPerSpeed, lookaheadMin, lookaheadMax } = cfg.steering;
    const lookahead = clamp(lookaheadBase + lookaheadPerSpeed * Math.max(forwardSpeed, 0), lookaheadMin, lookaheadMax);
    const wheelbase = vehicle.cfg.wheels.wheelbase;
    sampleAhead(lookahead - wheelbase / 2, pose);
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const rearX = x + (sin * wheelbase) / 2;
    const rearZ = z + (cos * wheelbase) / 2;
    const dx = pose.x - rearX;
    const dz = pose.z - rearZ;
    const distance = Math.max(Math.hypot(dx, dz), EPSILON);
    const sinAlpha = (dx * cos - dz * sin) / distance;
    const angle = Math.atan((2 * wheelbase * sinAlpha) / distance);
    return clamp(angle / maxSteerAngle(speed, vehicle.cfg.steering), -1, 1);
  }

  function place(segment: number, distance: number): void {
    queue[0] = segment;
    count = 1;
    previous = -1;
    odometer = 0;
    route.distance = distance;
    fillRoute();
    graph.sample(segment, distance, pose);
    const { x, z, yaw: spawnYaw } = pose;
    vehicle.placeAt(x, z, spawnYaw);
    yaw = spawnYaw;
    laneYaw = spawnYaw;
    lateral = 0;
    launch(targetSpeed());
  }

  function launch(speed: number): void {
    vehicle.body.setLinvel({ x: -Math.sin(yaw) * speed, y: 0, z: -Math.cos(yaw) * speed }, true);
    for (const wheel of vehicle.wheels) wheel.omega = speed / vehicle.cfg.wheels.radius;
    speedReference = speed;
  }

  function step(dt: number, constraint: DriverConstraint | null, out: DriverInput): void {
    const position = vehicle.body.translation();
    const velocity = vehicle.body.linvel();
    readYaw();
    const forwardSpeed = -velocity.x * Math.sin(yaw) - velocity.z * Math.cos(yaw);
    project(position.x, position.z);

    out.steer = steerToward(position.x, position.z, forwardSpeed, Math.hypot(velocity.x, velocity.y, velocity.z));
    out.analogSteer = true;
    out.interact = false;
    out.reset = false;

    const speed = Math.max(forwardSpeed, 0);
    const accel = idmAccel(speed, targetSpeed(), constraint);
    const { maxAccel, comfortDecel } = cfg.following;
    const { speedGain, referenceBand } = cfg.pedals;
    speedReference = clamp(speedReference + accel * dt, Math.max(speed - referenceBand, 0), speed + referenceBand);
    const effort = accel / (accel >= 0 ? maxAccel : comfortDecel) + speedGain * (speedReference - speed);
    // resolvePedals turns brake at a standstill into reverse, so a stop is held with the handbrake instead.
    const holding = effort < 0 && Math.abs(forwardSpeed) < STANDSTILL_SPEED_MS;
    if (holding) speedReference = speed;
    out.throttle = clamp(effort, 0, 1);
    out.brake = holding ? 0 : clamp(-effort, 0, 1);
    out.handbrake = holding;
  }

  return {
    route,
    place,
    limitSpeed(maxSpeed) {
      if (maxSpeed < speedReference) launch(Math.max(maxSpeed, 0));
    },
    step,
    distanceToSegmentEnd: () => segments[route.segment]!.length - route.distance,
    lateralError: () => lateral,
    headingError: () => wrapAngle(yaw - laneYaw),
    upcoming(visit) {
      let startAhead = -route.distance;
      for (let slot = 0; slot < count && startAhead < cfg.perception.horizon; slot++) {
        visit(queue[slot]!, startAhead);
        startAhead += lengthOf(slot);
      }
    },
  };
}
