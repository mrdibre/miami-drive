import type RAPIER from '@dimforge/rapier3d-compat';
import type { CarConfig } from '../config';
import { add, rotate, scale, type Vec3 } from '../../../shared/physics/vec3';

export interface Buoyancy {
  step(dt: number): void;
  reset(): void;
}

const GRAVITY = 9.81;
const CABIN_HEIGHT = 0.5;
const INSET = 0.75;
const FLOODING_FRACTION = 0.35;

function samplePoints(halfExtents: Vec3): { points: Vec3[]; slabHeight: number; spread: Vec3; centerY: number } {
  const halfHeight = halfExtents.y + CABIN_HEIGHT / 2;
  const centerY = CABIN_HEIGHT / 2;
  const spread = { x: halfExtents.x * INSET, y: halfHeight * INSET, z: halfExtents.z * INSET };
  const points: Vec3[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        points.push({ x: sx * spread.x, y: centerY + sy * spread.y, z: sz * spread.z });
      }
    }
  }
  return { points, slabHeight: halfHeight, spread, centerY };
}

function lowestSampleOffset(q: RAPIER.Rotation, spread: Vec3, centerY: number): number {
  const upX = 2 * (q.x * q.y + q.w * q.z);
  const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
  const upZ = 2 * (q.y * q.z - q.w * q.x);
  return centerY * upY - Math.abs(upX) * spread.x - Math.abs(upY) * spread.y - Math.abs(upZ) * spread.z;
}

export function createBuoyancy(body: RAPIER.RigidBody, cfg: CarConfig, waterLevel: number): Buoyancy {
  const { points, slabHeight, spread, centerY } = samplePoints(cfg.chassis.halfExtents);
  const share = 1 / points.length;
  const worldPoints: Vec3[] = points.map(() => ({ x: 0, y: 0, z: 0 }));
  const submerged = new Float64Array(points.length);
  let floodSeconds = 0;

  function floodFactor(): number {
    const { floatSeconds, sinkSeconds, floodedBuoyancy } = cfg.water;
    const sinking = Math.min(1, Math.max(0, floodSeconds - floatSeconds) / sinkSeconds);
    return 1 - (1 - floodedBuoyancy) * sinking;
  }

  function step(dt: number): void {
    const position = body.translation();
    const rotation = body.rotation();
    if (position.y + lowestSampleOffset(rotation, spread, centerY) > waterLevel + slabHeight / 2) {
      floodSeconds = 0;
      return;
    }
    let submergedFraction = 0;
    points.forEach((p, i) => {
      worldPoints[i] = add(position, rotate(rotation, p));
      submerged[i] = Math.min(1, Math.max(0, (waterLevel - worldPoints[i].y) / slabHeight + 0.5));
      submergedFraction += submerged[i] * share;
    });
    if (submergedFraction === 0) {
      floodSeconds = 0;
      return;
    }
    if (submergedFraction > FLOODING_FRACTION) floodSeconds += dt;

    const { buoyancyRatio, linearDrag, angularDrag } = cfg.water;
    const lift = buoyancyRatio * body.mass() * GRAVITY * share * floodFactor();
    worldPoints.forEach((point, i) => {
      const s = submerged[i];
      if (s === 0) return;
      const drag = scale(body.velocityAtPoint(point), -linearDrag * share * s);
      body.addForceAtPoint(add(drag, { x: 0, y: lift * s, z: 0 }), point, true);
    });
    body.addTorque(scale(body.angvel(), -angularDrag * submergedFraction), true);
  }

  return {
    step,
    reset() {
      floodSeconds = 0;
    },
  };
}
