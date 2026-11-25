import type { DriverConstraint } from './driver';
import type { Signals } from './signals';
import type { Car, TrafficObstacles } from './traffic';
import type { TrafficConfig } from './trafficConfig';
import type { TrafficGraph } from './trafficGraph';

const ROUTE_SLOTS = 16;
const BUMPERS = [-1, 1] as const;

export interface Sense {
  stuck: boolean;
  held: number;
  waitSeconds: number;
  constraint: DriverConstraint;
  x: number;
  z: number;
  forwardX: number;
  forwardZ: number;
  velocityX: number;
  velocityZ: number;
  speed: number;
  leader: number;
  leaderGap: number;
  leaderSpeed: number;
  yieldsLeader: boolean;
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
}

export function createPerception(graph: TrafficGraph, cfg: TrafficConfig, signals: Signals, halfLength: number): Perception {
  const { segments, junctions } = graph;
  const reservedBy: (Sense | null)[] = junctions.map(() => null);

  function createSense(): Sense {
    const sense: Sense = {
      stuck: false,
      held: -1,
      waitSeconds: 0,
      constraint: { gap: Number.POSITIVE_INFINITY, leaderSpeed: 0 },
      x: 0,
      z: 0,
      forwardX: 0,
      forwardZ: -1,
      velocityX: 0,
      velocityZ: 0,
      speed: 0,
      leader: -1,
      leaderGap: Number.POSITIVE_INFINITY,
      leaderSpeed: 0,
      yieldsLeader: false,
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

  function readPose(car: Car, sense: Sense): void {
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

  // Driving traffic stays on its lanes, so only the path test applies to it; the heading line would make a turning car brake for cars waiting in the opposite lane.
  function distanceAhead(sense: Sense, x: number, z: number, onLanes: boolean): number {
    if (!onLanes) {
      const dx = x - sense.x;
      const dz = z - sense.z;
      const forward = dx * sense.forwardX + dz * sense.forwardZ;
      const lateral = dz * sense.forwardX - dx * sense.forwardZ;
      if (forward > 0 && Math.abs(lateral) < cfg.perception.halfWidth) return forward;
    }
    return alongPath(sense, x, z);
  }

  function gapToCar(sense: Sense, other: Sense, onLanes: boolean): number {
    const centre = distanceAhead(sense, other.x, other.z, onLanes);
    if (centre >= 0) return centre - 2 * halfLength;
    let best = Number.POSITIVE_INFINITY;
    for (const end of BUMPERS) {
      const ahead = alongPath(sense, other.x + end * halfLength * other.forwardX, other.z + end * halfLength * other.forwardZ);
      if (ahead >= 0) best = Math.min(best, ahead - halfLength);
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

  function senseStopLines(sense: Sense, dt: number): void {
    const { yellowDecel, reserveMargin, reservationTimeout } = cfg.perception;
    const { minGap, comfortDecel } = cfg.following;
    const speed = Math.max(sense.speed, 0);
    let blocked = false;
    let firstEnd = true;
    for (let k = 0; k < sense.count; k++) {
      const segment = segments[sense.segments[k]!]!;
      const junction = segment.endJunction;
      if (junction < 0) continue;
      const front = sense.starts[k]! + segment.length - halfLength;
      const unsignalledFirst = firstEnd && !junctions[junction]!.signal;
      firstEnd = false;
      if (front < 0) continue;
      if (junctions[junction]!.signal) {
        const state = signals.state(junction, segment.group);
        if (state === 'red' || (state === 'yellow' && (speed * speed) / (2 * yellowDecel) <= front)) holdAt(sense, front + minGap);
      } else if (unsignalledFirst && sense.held !== junction) {
        const holder = reservedBy[junction];
        if (holder) {
          blocked = true;
          if (sense.waitSeconds < reservationTimeout) holdAt(sense, front + minGap);
        } else if (sense.held < 0 && front <= (speed * speed) / (2 * comfortDecel) + reserveMargin) {
          reservedBy[junction] = sense;
          sense.held = junction;
        }
      }
    }
    sense.waitSeconds = blocked ? sense.waitSeconds + dt : 0;
  }

  function yieldsInCycle(entries: readonly Sensed[], index: number): boolean {
    let lowest = index;
    let j = entries[index]!.sense.leader;
    for (let steps = 0; j >= 0 && j !== index && steps < entries.length; steps++) {
      lowest = Math.min(lowest, j);
      j = entries[j]!.sense.leader;
    }
    return j !== index || lowest !== index;
  }

  function perceive(entries: readonly Sensed[], player: TrafficObstacles['player'], dt: number): void {
    for (let i = 0; i < entries.length; i++) readPose(entries[i]!.car, entries[i]!.sense);
    for (let i = 0; i < entries.length; i++) {
      const { car, sense } = entries[i]!;
      if (car.role !== 'traffic' || sense.stuck || !car.driver) continue;
      sense.count = 0;
      car.driver.upcoming(sense.collect);
      releasePassed(sense);
      senseCars(entries, i);
      if (player) sensePlayer(sense, player);
      senseStopLines(sense, dt);
    }
    for (let i = 0; i < entries.length; i++) {
      const sense = entries[i]!.sense;
      if (sense.leader >= 0) sense.yieldsLeader = yieldsInCycle(entries, i);
    }
    for (let i = 0; i < entries.length; i++) {
      const sense = entries[i]!.sense;
      if (!sense.yieldsLeader || sense.leaderGap >= sense.constraint.gap) continue;
      sense.constraint.gap = sense.leaderGap;
      sense.constraint.leaderSpeed = sense.leaderSpeed;
    }
  }

  return { createSense, perceive, forget };
}
