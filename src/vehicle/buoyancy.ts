import type RAPIER from '@dimforge/rapier3d-compat';
import type { CarConfig } from './carConfig';
import { add, rotate, scale, type Vec3 } from './vec3';

export interface Buoyancy {
  step(dt: number): void;
  reset(): void;
  readonly submergedFraction: number;
}

const GRAVITY = 9.81;
const CABIN_HEIGHT = 0.5;
const INSET = 0.75;
const FLOODING_FRACTION = 0.35;

function samplePoints(halfExtents: Vec3): { points: Vec3[]; slabHeight: number } {
  const halfHeight = halfExtents.y + CABIN_HEIGHT / 2;
  const centerY = CABIN_HEIGHT / 2;
  const points: Vec3[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        points.push({ x: sx * halfExtents.x * INSET, y: centerY + sy * halfHeight * INSET, z: sz * halfExtents.z * INSET });
      }
    }
  }
  return { points, slabHeight: halfHeight };
}

export function createBuoyancy(body: RAPIER.RigidBody, cfg: CarConfig, waterLevel: number): Buoyancy {
  const { points, slabHeight } = samplePoints(cfg.chassis.halfExtents);
  const share = 1 / points.length;
  let floodSeconds = 0;
  let submergedFraction = 0;

  function floodFactor(): number {
    const { floatSeconds, sinkSeconds, floodedBuoyancy } = cfg.water;
    const sinking = Math.min(1, Math.max(0, floodSeconds - floatSeconds) / sinkSeconds);
    return 1 - (1 - floodedBuoyancy) * sinking;
  }

  function step(dt: number): void {
    const position = body.translation();
    const rotation = body.rotation();
    const worldPoints = points.map((p) => add(position, rotate(rotation, p)));
    const submerged = worldPoints.map((p) => Math.min(1, Math.max(0, (waterLevel - p.y) / slabHeight + 0.5)));
    submergedFraction = submerged.reduce((sum, s) => sum + s, 0) * share;
    if (submergedFraction === 0) return;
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
      submergedFraction = 0;
    },
    get submergedFraction() {
      return submergedFraction;
    },
  };
}
