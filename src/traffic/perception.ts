import { STANDSTILL_SPEED_MS } from '../vehicle/drivetrain';
import type { DriverConstraint } from './driver';
import type { Signals } from './signals';
import type { Car, TrafficObstacles } from './traffic';
import type { TrafficConfig } from './trafficConfig';
import type { TrafficGraph, TrafficSegment } from './trafficGraph';

const ROUTE_SLOTS = 16;
const CORNERS = [-1, 1] as const;
const LEFT_TURN = Math.PI / 6;
const CONFLICT_MARGIN = 0.5;
const START_SHARED = 0.5;
const PRIORITY_TIE = 0.5;

const wrapAngle = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

function endTurn({ xs, zs }: TrafficSegment): number {
  const last = xs.length - 1;
  const startYaw = Math.atan2(-(xs[1]! - xs[0]!), -(zs[1]! - zs[0]!));
  const endYaw = Math.atan2(-(xs[last]! - xs[last - 1]!), -(zs[last]! - zs[last - 1]!));
  return wrapAngle(endYaw - startYaw);
}

function pointToPiece(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / lengthSquared, 0), 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

function piecesCross(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): boolean {
  const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) => (qx - px) * (rz - pz) - (qz - pz) * (rx - px);
  const c1 = side(ax, az, bx, bz, cx, cz);
  const c2 = side(ax, az, bx, bz, dx, dz);
  const c3 = side(cx, cz, dx, dz, ax, az);
  const c4 = side(cx, cz, dx, dz, bx, bz);
  return c1 * c2 < 0 && c3 * c4 < 0;
}

function pieceDistance(a: TrafficSegment, i: number, b: TrafficSegment, j: number): number {
  const [ax, az, bx, bz] = [a.xs[i]!, a.zs[i]!, a.xs[i + 1]!, a.zs[i + 1]!];
  const [cx, cz, dx, dz] = [b.xs[j]!, b.zs[j]!, b.xs[j + 1]!, b.zs[j + 1]!];
  if (piecesCross(ax, az, bx, bz, cx, cz, dx, dz)) return 0;
  return Math.min(
    pointToPiece(ax, az, cx, cz, dx, dz),
    pointToPiece(bx, bz, cx, cz, dx, dz),
    pointToPiece(cx, cz, ax, az, bx, bz),
    pointToPiece(dx, dz, ax, az, bx, bz),
  );
}

function closestApproach(a: TrafficSegment, b: TrafficSegment): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < a.xs.length - 1; i++) {
    for (let j = 0; j < b.xs.length - 1; j++) best = Math.min(best, pieceDistance(a, i, b, j));
  }
  return best;
}

// Connectors of one junction that pass within a car's width of each other, other than siblings leaving the same lane, which ordinary following already orders.
function findConflicts(segments: readonly TrafficSegment[], reach: number): number[][] {
  const byJunction = new Map<number, number[]>();
  segments.forEach((segment, index) => {
    if (segment.junction < 0) return;
    const members = byJunction.get(segment.junction) ?? [];
    members.push(index);
    byJunction.set(segment.junction, members);
  });
  const conflicts: number[][] = segments.map(() => []);
  for (const members of byJunction.values()) {
    for (const a of members) {
      for (const b of members) {
        const sa = segments[a]!;
        const sb = segments[b]!;
        if (a === b || Math.hypot(sa.xs[0]! - sb.xs[0]!, sa.zs[0]! - sb.zs[0]!) < START_SHARED) continue;
        if (closestApproach(sa, sb) < reach) conflicts[a]!.push(b);
      }
    }
  }
  return conflicts;
}

export interface Sense {
  readonly id: number;
  stuck: boolean;
  held: number;
  waitSeconds: number;
  yieldSeconds: number;
  lineSeconds: number;
  heldAtLine: boolean;
  constraint: DriverConstraint;
  x: number;
  z: number;
  forwardX: number;
  forwardZ: number;
  velocityX: number;
  velocityZ: number;
  speed: number;
  stillSeconds: number;
  leader: number;
  leaderGap: number;
  leaderSpeed: number;
  yieldsLeader: boolean;
  inConnector: number;
  approachLane: number;
  approachConnector: number;
  approachFront: number;
  segments: Int32Array;
  starts: Float64Array;
  count: number;
  collect(segment: number, startAhead: number): void;
}

export interface Sensed {
  car: Car;
  sense: Sense;
}

export interface Perception {
  createSense(): Sense;
  perceive(entries: readonly Sensed[], player: TrafficObstacles['player'], dt: number): void;
  forget(sense: Sense): void;
  reset(sense: Sense): void;
  gapAhead(entries: readonly Sensed[], index: number): number;
}

export function createPerception(graph: TrafficGraph, cfg: TrafficConfig, signals: Signals, halfExtents: { x: number; z: number }): Perception {
  const halfLength = halfExtents.z;
  const carHalfWidth = halfExtents.x;
  const { segments, junctions } = graph;
  const reservedBy: (Sense | null)[] = junctions.map(() => null);
  const turnsLeft = segments.map((segment) => segment.junction >= 0 && endTurn(segment) > LEFT_TURN);
  const conflicts = findConflicts(segments, 2 * carHalfWidth + CONFLICT_MARGIN);

  let nextId = 0;

  function createSense(): Sense {
    const sense: Sense = {
      id: nextId++,
      stuck: false,
      held: -1,
      waitSeconds: 0,
      yieldSeconds: 0,
      lineSeconds: 0,
      heldAtLine: false,
      constraint: { gap: Number.POSITIVE_INFINITY, leaderSpeed: 0 },
      x: 0,
      z: 0,
      forwardX: 0,
      forwardZ: -1,
      velocityX: 0,
      velocityZ: 0,
      speed: 0,
      stillSeconds: 0,
      leader: -1,
      leaderGap: Number.POSITIVE_INFINITY,
      leaderSpeed: 0,
      yieldsLeader: false,
      inConnector: -1,
      approachLane: -1,
      approachConnector: -1,
      approachFront: Number.POSITIVE_INFINITY,
      segments: new Int32Array(ROUTE_SLOTS),
      starts: new Float64Array(ROUTE_SLOTS),
      count: 0,
      collect(segment, startAhead) {
        if (sense.count === ROUTE_SLOTS) return;
        sense.segments[sense.count] = segment;
        sense.starts[sense.count] = startAhead;
        sense.count++;
      },
    };
    return sense;
  }

  function forget(sense: Sense): void {
    if (sense.held >= 0 && reservedBy[sense.held] === sense) reservedBy[sense.held] = null;
    sense.held = -1;
    sense.waitSeconds = 0;
  }

  function reset(sense: Sense): void {
    forget(sense);
    sense.stuck = false;
    sense.stillSeconds = 0;
    sense.yieldSeconds = 0;
    sense.lineSeconds = 0;
    sense.heldAtLine = false;
  }

  function readPose(car: Car, sense: Sense, dt: number): void {
    const t = car.vehicle.body.translation();
    const q = car.vehicle.body.rotation();
    const v = car.vehicle.body.linvel();
    const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
    sense.x = t.x;
    sense.z = t.z;
    sense.forwardX = -Math.sin(yaw);
    sense.forwardZ = -Math.cos(yaw);
    sense.velocityX = v.x;
    sense.velocityZ = v.z;
    sense.speed = v.x * sense.forwardX + v.z * sense.forwardZ;
    sense.stillSeconds = Math.abs(sense.speed) < STANDSTILL_SPEED_MS ? sense.stillSeconds + dt : 0;
    sense.leader = -1;
    sense.leaderGap = Number.POSITIVE_INFINITY;
    sense.leaderSpeed = 0;
    sense.yieldsLeader = true;
    sense.constraint.gap = Number.POSITIVE_INFINITY;
    sense.constraint.leaderSpeed = 0;
  }

  function alongPath(sense: Sense, x: number, z: number): number {
    const { range, halfWidth } = cfg.perception;
    const limit = halfWidth * halfWidth;
    let best = -1;
    for (let k = 0; k < sense.count; k++) {
      const start = sense.starts[k]!;
      if (start > range) break;
      const { xs, zs, distances } = segments[sense.segments[k]!]!;
      for (let piece = 0; piece < xs.length - 1; piece++) {
        const from = start + distances[piece]!;
        if (from > range) break;
        const to = start + distances[piece + 1]!;
        if (to < 0) continue;
        const ax = xs[piece]!;
        const az = zs[piece]!;
        const dx = xs[piece + 1]! - ax;
        const dz = zs[piece + 1]! - az;
        const lengthSquared = dx * dx + dz * dz;
        if (lengthSquared === 0) continue;
        const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / lengthSquared, 0), 1);
        const ox = x - ax - dx * t;
        const oz = z - az - dz * t;
        if (ox * ox + oz * oz > limit) continue;
        const along = from + (to - from) * t;
        if (along > 0 && (best < 0 || along < best)) best = along;
      }
      if (best >= 0) return best;
    }
    return best;
  }

  // Driving traffic stays on its lanes, so only the path test applies to it. For anything else the heading line is kept short: a turning car's heading sweeps across other lanes and kerbs.
  function distanceAhead(sense: Sense, x: number, z: number, onLanes: boolean): number {
    if (!onLanes) {
      const dx = x - sense.x;
      const dz = z - sense.z;
      const forward = dx * sense.forwardX + dz * sense.forwardZ;
      const lateral = dz * sense.forwardX - dx * sense.forwardZ;
      if (forward > 0 && forward < cfg.perception.headingRange && Math.abs(lateral) < cfg.perception.halfWidth) return forward;
    }
    return alongPath(sense, x, z);
  }

  function gapToCar(sense: Sense, other: Sense, onLanes: boolean): number {
    const centre = distanceAhead(sense, other.x, other.z, onLanes);
    if (centre >= 0) return centre - 2 * halfLength;
    let best = Number.POSITIVE_INFINITY;
    for (const end of CORNERS) {
      for (const side of CORNERS) {
        const x = other.x + end * halfLength * other.forwardX - side * carHalfWidth * other.forwardZ;
        const z = other.z + end * halfLength * other.forwardZ + side * carHalfWidth * other.forwardX;
        const ahead = alongPath(sense, x, z);
        if (ahead > halfLength) best = Math.min(best, ahead - halfLength);
      }
    }
    return best;
  }

  function senseCars(entries: readonly Sensed[], index: number): void {
    const sense = entries[index]!.sense;
    const reach = cfg.perception.range + 2 * halfLength;
    for (let j = 0; j < entries.length; j++) {
      if (j === index) continue;
      const { car, sense: other } = entries[j]!;
      const dx = other.x - sense.x;
      const dz = other.z - sense.z;
      if (dx * dx + dz * dz > reach * reach) continue;
      const gap = gapToCar(sense, other, car.role === 'traffic' && !other.stuck);
      if (gap === Number.POSITIVE_INFINITY || gap > cfg.perception.range || gap >= sense.leaderGap) continue;
      sense.leader = j;
      sense.leaderGap = gap;
      sense.leaderSpeed = Math.max(0, other.velocityX * sense.forwardX + other.velocityZ * sense.forwardZ);
    }
  }

  function sensePlayer(sense: Sense, player: NonNullable<TrafficObstacles['player']>): void {
    const dx = player.x - sense.x;
    const dz = player.z - sense.z;
    const reach = cfg.perception.range + halfLength + player.radius;
    if (dx * dx + dz * dz > reach * reach) return;
    const ahead = distanceAhead(sense, player.x, player.z, false);
    if (ahead < 0) return;
    const gap = ahead - halfLength - player.radius;
    if (gap <= cfg.perception.range) holdAt(sense, gap);
  }

  function holdAt(sense: Sense, gap: number): void {
    if (gap >= sense.constraint.gap) return;
    sense.constraint.gap = gap;
    sense.constraint.leaderSpeed = 0;
  }

  function releasePassed(sense: Sense): void {
    if (sense.held < 0) return;
    for (let k = 0; k < sense.count; k++) {
      const segment = segments[sense.segments[k]!]!;
      if (segment.junction === sense.held || segment.endJunction === sense.held) return;
    }
    forget(sense);
  }

  // Entering a junction whose exit is queued would leave the car standing across it, in the way of the other approaches.
  // Both this and mustYield, once patient after a long wait at the line, ignore cars that stand still too, since those may be waiting on this car.
  function exitBlocked(entries: readonly Sensed[], sense: Sense, k: number, front: number, patient: boolean): boolean {
    const { clearSpeed, deadlockSeconds } = cfg.perception;
    if (sense.leader < 0 || sense.leaderGap <= front || sense.leaderSpeed >= clearSpeed) return false;
    if (patient && entries[sense.leader]!.sense.stillSeconds >= deadlockSeconds) return false;
    const across = k + 1 < sense.count ? segments[sense.segments[k + 1]!]!.length : 0;
    return sense.leaderGap < front + across + 2 * halfLength + cfg.following.minGap;
  }

  function noteApproach(sense: Sense, dt: number): void {
    sense.inConnector = sense.count > 0 && segments[sense.segments[0]!]!.junction >= 0 ? sense.segments[0]! : -1;
    sense.approachLane = -1;
    sense.approachConnector = -1;
    sense.approachFront = Number.POSITIVE_INFINITY;
    for (let k = 0; k < sense.count; k++) {
      const segment = segments[sense.segments[k]!]!;
      if (segment.endJunction < 0) continue;
      sense.approachLane = sense.segments[k]!;
      const front = sense.starts[k]! + segment.length - halfLength;
      sense.approachFront = sense.heldAtLine ? Math.max(front, 0) : front;
      if (k + 1 < sense.count) sense.approachConnector = sense.segments[k + 1]!;
      break;
    }
    const atLine = sense.approachFront >= 0 && sense.approachFront <= cfg.perception.waitZone;
    sense.lineSeconds = atLine ? sense.lineSeconds + dt : 0;
  }

  function isCommitting(sense: Sense): boolean {
    const speed = Math.max(sense.speed, 0);
    return sense.approachFront <= (speed * speed) / (2 * cfg.following.comfortDecel) + cfg.perception.reserveMargin;
  }

  function mayGo(sense: Sense): boolean {
    const lane = segments[sense.approachLane]!;
    return signals.state(lane.endJunction, lane.group) === 'green';
  }

  const waitedLonger = (a: Sense, b: Sense) => a.lineSeconds > b.lineSeconds + cfg.perception.waitPriority;

  // Of two first-in-line cars about to enter crossing connectors, the one that has been at its line clearly longer goes first, so a queue on one side cannot starve the other.
  // Otherwise a left turner gives way to the other, and then the car nearer its line goes first, ties to the older car.
  function outranks(other: Sense, sense: Sense, connector: number): boolean {
    if (waitedLonger(other, sense)) return true;
    if (waitedLonger(sense, other)) return false;
    const otherLeft = turnsLeft[other.approachConnector]!;
    if (turnsLeft[connector] !== otherLeft) return otherLeft === false;
    const lead = sense.approachFront - other.approachFront;
    return lead > PRIORITY_TIE || (lead >= -PRIORITY_TIE && other.id < sense.id);
  }

  // A car keeps out of a junction while a crossing path is occupied or claimed by a car with priority; turning left it also lets the first oncoming car go when it would arrive within a few seconds, unless this car has waited longer and that one can still stop.
  function mustYield(entries: readonly Sensed[], sense: Sense, patient: boolean): boolean {
    const connector = sense.approachConnector;
    if (connector < 0) return false;
    const crossing = conflicts[connector]!;
    if (crossing.length === 0) return false;
    const { leftYieldSeconds, deadlockSeconds } = cfg.perception;
    for (let j = 0; j < entries.length; j++) {
      const other = entries[j]!.sense;
      if (other === sense || other.stuck || (patient && other.stillSeconds >= deadlockSeconds)) continue;
      if (other.inConnector >= 0 && crossing.includes(other.inConnector)) return true;
      if (other.approachConnector < 0 || !crossing.includes(other.approachConnector)) continue;
      if (other.approachFront < 0) return true;
      const leading = other.leaderGap >= other.approachFront;
      if (leading && isCommitting(other) && mayGo(other) && outranks(other, sense, connector)) return true;
      const outwaited = waitedLonger(sense, other) && !isCommitting(other);
      const oncoming = turnsLeft[connector] && !turnsLeft[other.approachConnector] && !outwaited;
      if (oncoming && leading && other.speed > STANDSTILL_SPEED_MS && other.approachFront < other.speed * leftYieldSeconds) return true;
    }
    return false;
  }

  function holdsAtLine(entries: readonly Sensed[], sense: Sense, k: number, front: number, committing: boolean, patient: boolean): boolean {
    return (committing && mustYield(entries, sense, patient)) || exitBlocked(entries, sense, k, front, patient);
  }

  function senseStopLines(entries: readonly Sensed[], sense: Sense, dt: number): void {
    const { yellowDecel, reserveMargin, reservationTimeout, waitZone } = cfg.perception;
    const { minGap, comfortDecel } = cfg.following;
    const speed = Math.max(sense.speed, 0);
    let blocked = false;
    let yielding = false;
    let heldFirst = false;
    let firstEnd = true;
    for (let k = 0; k < sense.count; k++) {
      const segment = segments[sense.segments[k]!]!;
      const junction = segment.endJunction;
      if (junction < 0) continue;
      const front = sense.starts[k]! + segment.length - halfLength;
      const first = firstEnd;
      const unsignalledFirst = first && !junctions[junction]!.signal;
      firstEnd = false;
      // A held car that creeps a few centimetres over its line has not been let go, so the line still holds it until a step passes without a hold.
      if (front < 0 && !(first && sense.heldAtLine)) continue;
      const committing = front <= (speed * speed) / (2 * comfortDecel) + reserveMargin;
      // The wait keeps counting while the hold would apply without patience, so the override stays on until the car is past the line.
      const wouldHold = first && holdsAtLine(entries, sense, k, front, committing, false);
      if (wouldHold) yielding = sense.leaderGap >= front && front <= waitZone;
      const patient = yielding && sense.yieldSeconds >= reservationTimeout;
      if (wouldHold && (!patient || holdsAtLine(entries, sense, k, front, committing, true))) {
        if (sense.held === junction) forget(sense);
        holdAt(sense, front + minGap);
        heldFirst = first;
      } else if (junctions[junction]!.signal) {
        const state = signals.state(junction, segment.group);
        if (state === 'red' || (state === 'yellow' && (speed * speed) / (2 * yellowDecel) <= Math.max(front, 0))) {
          holdAt(sense, front + minGap);
          heldFirst ||= first;
        }
      } else if (unsignalledFirst && sense.held !== junction) {
        const firstInLine = sense.leaderGap >= front;
        if (reservedBy[junction]) {
          blocked = firstInLine && front <= waitZone;
          if (sense.waitSeconds < reservationTimeout) {
            holdAt(sense, front + minGap);
            heldFirst = true;
          }
        } else if (firstInLine && sense.held < 0 && committing) {
          reservedBy[junction] = sense;
          sense.held = junction;
        }
      }
    }
    sense.waitSeconds = blocked ? sense.waitSeconds + dt : 0;
    sense.yieldSeconds = yielding ? sense.yieldSeconds + dt : 0;
    sense.heldAtLine = heldFirst;
  }

  // A cycle of cars each waiting on the next never clears by itself; once all of them have stood still for a moment, the one with the most room stops waiting.
  function yieldsInCycle(entries: readonly Sensed[], index: number): boolean {
    const { deadlockSeconds } = cfg.perception;
    const own = entries[index]!.sense;
    let roomiest = index;
    let settled = own.stillSeconds >= deadlockSeconds;
    let j = own.leader;
    for (let steps = 0; j >= 0 && j !== index && steps < entries.length; steps++) {
      const member = entries[j]!.sense;
      const roomier = entries[roomiest]!.sense.leaderGap;
      if (member.leaderGap > roomier || (member.leaderGap === roomier && j < roomiest)) roomiest = j;
      settled &&= member.stillSeconds >= deadlockSeconds;
      j = member.leader;
    }
    return j !== index || roomiest !== index || !settled;
  }

  function gapAhead(entries: readonly Sensed[], index: number): number {
    const { car, sense } = entries[index]!;
    readPose(car, sense, 0);
    sense.count = 0;
    car.driver?.upcoming(sense.collect);
    senseCars(entries, index);
    return sense.leaderGap;
  }

  function perceive(entries: readonly Sensed[], player: TrafficObstacles['player'], dt: number): void {
    for (let i = 0; i < entries.length; i++) readPose(entries[i]!.car, entries[i]!.sense, dt);
    for (let i = 0; i < entries.length; i++) {
      const { car, sense } = entries[i]!;
      sense.count = 0;
      if (car.role === 'traffic' && !sense.stuck && car.driver) {
        car.driver.upcoming(sense.collect);
        releasePassed(sense);
      }
      noteApproach(sense, dt);
    }
    for (let i = 0; i < entries.length; i++) {
      const { car, sense } = entries[i]!;
      if (car.role !== 'traffic' || sense.stuck || !car.driver) continue;
      senseCars(entries, i);
      if (player) sensePlayer(sense, player);
    }
    for (let i = 0; i < entries.length; i++) {
      const { car, sense } = entries[i]!;
      if (car.role === 'traffic' && !sense.stuck && car.driver) senseStopLines(entries, sense, dt);
    }
    for (let i = 0; i < entries.length; i++) {
      const sense = entries[i]!.sense;
      if (sense.leader >= 0) sense.yieldsLeader = yieldsInCycle(entries, i);
    }
    for (let i = 0; i < entries.length; i++) {
      const sense = entries[i]!.sense;
      if ((!sense.yieldsLeader && sense.leaderGap >= cfg.perception.deadlockGap) || sense.leaderGap >= sense.constraint.gap) continue;
      sense.constraint.gap = sense.leaderGap;
      sense.constraint.leaderSpeed = sense.leaderSpeed;
    }
  }

  return { createSense, perceive, forget, reset, gapAhead };
}
