import RAPIER from '@dimforge/rapier3d-compat';
import {
  BoxGeometry,
  CylinderGeometry,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Material,
} from 'three/webgpu';
import { color } from 'three/tsl';
import { GROUP_CAR, GROUP_WORLD, queryGroups, WORLD_COLLISION_GROUPS } from '../../../../shared/physics/collisionGroups';
import { nightFactor } from '../../../../shared/time/timeUniforms';
import { palette } from '../../../../shared/theme/palette';
import type { CarBody } from '../../model/carBody';
import type { BreakablesConfig } from './config';

export const LAMP_HEIGHT = 5;
const HALF_HEIGHT = LAMP_HEIGHT / 2;
const RADIUS = 0.12;
const STANDING_FRICTION = 1;
const HEAD_DAY_GLOW = 0.05;
const HEAD_NIGHT_GLOW = 1;
const FALLEN_CAPACITY = 24;
const FALLEN_SIDES = 8;
const GRID_CELL = 16;
// The break has to land before the step in which the car reaches the post, or the static collider has already stopped it.
const LOOKAHEAD_STEPS = 2;
const FALLEN_POLE_LIMIT_Y = -3;
const NO_LAMP = -1;
const HIDDEN = new Matrix4().makeScale(0, 0, 0);
const CAR_QUERY_GROUPS = queryGroups(GROUP_CAR);
const GROUND_QUERY_GROUPS = queryGroups(GROUP_WORLD);
const GROUND_PROBE = 1;

export interface LampPosts {
  group: Group;
  readonly standing: Uint8Array;
  breakOnImpact(cars: readonly CarBody[], dt: number): void;
  sync(): void;
  restoreHidden(focusX: number, focusZ: number, camera: Camera): void;
}

type LampChange = (x: number, z: number, standing: boolean) => void;

const matte = (hex: string) => new MeshStandardNodeMaterial({ color: hex, roughness: 0.8 });

function createLitHeadMaterial(): MeshStandardNodeMaterial {
  const material = matte(palette.cream);
  material.emissiveNode = color(palette.lampLight).mul(nightFactor.mul(HEAD_NIGHT_GLOW).add(HEAD_DAY_GLOW));
  return material;
}

function instanced(geometry: BufferGeometry, material: Material, count: number): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, count);
  mesh.castShadow = true;
  return mesh;
}

// A true cylinder lying on the city trimesh never comes to rest; a prism of the same size settles and sleeps.
function fallenPoleShape(): RAPIER.ColliderDesc {
  const points = new Float32Array(FALLEN_SIDES * 2 * 3);
  for (let side = 0; side < FALLEN_SIDES; side++) {
    const angle = ((side + 0.5) * 2 * Math.PI) / FALLEN_SIDES;
    for (const [end, y] of [[0, -HALF_HEIGHT], [1, HALF_HEIGHT]] as const) {
      points.set([Math.cos(angle) * RADIUS, y, Math.sin(angle) * RADIUS], (end * FALLEN_SIDES + side) * 3);
    }
  }
  const shape = RAPIER.ColliderDesc.convexHull(points);
  if (!shape) throw new Error('Fallen lamp post hull is degenerate');
  return shape;
}

function createGrid(positions: Float32Array) {
  const count = positions.length / 2;
  let minX = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, positions[i * 2]!);
    maxX = Math.max(maxX, positions[i * 2]!);
    minZ = Math.min(minZ, positions[i * 2 + 1]!);
    maxZ = Math.max(maxZ, positions[i * 2 + 1]!);
  }
  const columns = count === 0 ? 0 : Math.floor((maxX - minX) / GRID_CELL) + 1;
  const rows = count === 0 ? 0 : Math.floor((maxZ - minZ) / GRID_CELL) + 1;
  const cellOf = (i: number) =>
    Math.floor((positions[i * 2 + 1]! - minZ) / GRID_CELL) * columns + Math.floor((positions[i * 2]! - minX) / GRID_CELL);
  const start = new Int32Array(columns * rows + 1);
  for (let i = 0; i < count; i++) start[cellOf(i) + 1]!++;
  for (let c = 0; c < columns * rows; c++) start[c + 1]! += start[c]!;
  const fill = start.slice(0, columns * rows);
  const items = new Int32Array(count);
  for (let i = 0; i < count; i++) items[fill[cellOf(i)]!++] = i;
  return { minX, minZ, columns, rows, start, items };
}

export function createLampPosts(
  world: RAPIER.World,
  lamps: readonly Float32Array[],
  carHalfExtents: { x: number; y: number; z: number },
  cfg: BreakablesConfig['lamps'],
  onChange: LampChange,
  onBreak: (body: RAPIER.RigidBody) => void,
): LampPosts {
  const positions = Float32Array.from(lamps.flatMap((list) => [...list]));
  const count = positions.length / 2;
  const standing = new Uint8Array(count).fill(1);
  const colliders: (RAPIER.Collider | null)[] = [];
  const createStanding = (lamp: number) =>
    world.createCollider(
      RAPIER.ColliderDesc.cylinder(HALF_HEIGHT, RADIUS)
        .setTranslation(positions[lamp * 2]!, HALF_HEIGHT, positions[lamp * 2 + 1]!)
        .setFriction(STANDING_FRICTION)
        .setCollisionGroups(WORLD_COLLISION_GROUPS),
    );
  for (let lamp = 0; lamp < count; lamp++) colliders.push(createStanding(lamp));

  const poleGeometry = new CylinderGeometry(0.08, 0.1, LAMP_HEIGHT, 8);
  const headGeometry = new BoxGeometry(0.6, 0.15, 0.3);
  const poleMaterial = matte(palette.glass);
  const group = new Group();
  const poles = instanced(poleGeometry, poleMaterial, count);
  const heads = instanced(headGeometry, createLitHeadMaterial(), count);
  const fallenPoles = instanced(poleGeometry, poleMaterial, FALLEN_CAPACITY);
  const fallenHeads = instanced(headGeometry, matte(palette.cream), FALLEN_CAPACITY);
  fallenPoles.frustumCulled = false;
  fallenHeads.frustumCulled = false;
  group.add(poles, heads, fallenPoles, fallenHeads);

  const matrix = new Matrix4();
  const showStanding = (lamp: number) => {
    const x = positions[lamp * 2]!;
    const z = positions[lamp * 2 + 1]!;
    poles.setMatrixAt(lamp, matrix.makeTranslation(x, HALF_HEIGHT, z));
    heads.setMatrixAt(lamp, matrix.makeTranslation(x, LAMP_HEIGHT, z));
    poles.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };
  const hideStanding = (lamp: number) => {
    poles.setMatrixAt(lamp, HIDDEN);
    heads.setMatrixAt(lamp, HIDDEN);
    poles.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };
  for (let lamp = 0; lamp < count; lamp++) showStanding(lamp);

  const slotLamp = new Int32Array(FALLEN_CAPACITY).fill(NO_LAMP);
  const slotOrder = new Float64Array(FALLEN_CAPACITY);
  const slotBodies: RAPIER.RigidBody[] = [];
  const slotColliders: RAPIER.Collider[] = [];
  for (let slot = 0; slot < FALLEN_CAPACITY; slot++) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true));
    body.setEnabled(false);
    slotBodies.push(body);
    slotColliders.push(
      world.createCollider(fallenPoleShape().setCollisionGroups(WORLD_COLLISION_GROUPS), body),
    );
    fallenPoles.setMatrixAt(slot, HIDDEN);
    fallenHeads.setMatrixAt(slot, HIDDEN);
  }
  let breaks = 0;
  let fallenDirty = false;

  const broken = new Int32Array(count);
  let brokenCount = 0;
  const grid = createGrid(positions);
  const reach = Math.hypot(carHalfExtents.x, carHalfExtents.z) + RADIUS;

  const releaseSlot = (slot: number) => {
    slotLamp[slot] = NO_LAMP;
    slotBodies[slot]!.setEnabled(false);
    fallenPoles.setMatrixAt(slot, HIDDEN);
    fallenHeads.setMatrixAt(slot, HIDDEN);
    fallenDirty = true;
  };

  const takeSlot = () => {
    let oldest = 0;
    for (let slot = 0; slot < FALLEN_CAPACITY; slot++) {
      if (slotLamp[slot] === NO_LAMP) return slot;
      if (slotOrder[slot]! < slotOrder[oldest]!) oldest = slot;
    }
    releaseSlot(oldest);
    return oldest;
  };

  const vector = { x: 0, y: 0, z: 0 };
  const upright = { x: 0, y: 0, z: 0, w: 1 };
  const down = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  // The posts stand on raised sidewalks with their foot at road level; a dynamic pole started there would be wedged in the curb.
  const groundUnder = (x: number, z: number) => {
    down.origin.x = x;
    down.origin.y = GROUND_PROBE;
    down.origin.z = z;
    const hit = world.castRay(down, 2 * GROUND_PROBE, true, undefined, GROUND_QUERY_GROUPS);
    return hit ? GROUND_PROBE - hit.timeOfImpact : 0;
  };
  const knockDown = (lamp: number, pushX: number, pushZ: number, awayX: number, awayZ: number, closing: number) => {
    world.removeCollider(colliders[lamp]!, false);
    colliders[lamp] = null;
    const x = positions[lamp * 2]!;
    const z = positions[lamp * 2 + 1]!;
    standing[lamp] = 0;
    broken[brokenCount++] = lamp;
    hideStanding(lamp);
    const slot = takeSlot();
    slotLamp[slot] = lamp;
    slotOrder[slot] = breaks++;
    const body = slotBodies[slot]!;
    slotColliders[slot]!.setMass(cfg.mass);
    slotColliders[slot]!.setFriction(cfg.friction);
    body.setAngularDamping(cfg.angularDamping);
    const push = Math.hypot(pushX, pushZ);
    const forwardX = pushX / push;
    const forwardZ = pushZ / push;
    const side = Math.sign(awayX * -forwardZ + awayZ * forwardX) || 1;
    // Falling straight ahead puts the pole under the car, or leaning on the next wall as a ramp, so it tips out of the car's path.
    const angle = (cfg.tipOutwardDeg * Math.PI) / 180;
    const dirX = Math.cos(angle) * forwardX - Math.sin(angle) * side * forwardZ;
    const dirZ = Math.cos(angle) * forwardZ + Math.sin(angle) * side * forwardX;
    // Tipping about the base keeps the foot still while the top falls away from the car instead of onto its roof.
    const topSpeed = cfg.tipSpeedFactor * closing;
    vector.x = x;
    vector.y = groundUnder(x, z) + HALF_HEIGHT;
    vector.z = z;
    body.setTranslation(vector, false);
    body.setRotation(upright, false);
    vector.x = (dirX * topSpeed) / 2;
    vector.y = 0;
    vector.z = (dirZ * topSpeed) / 2;
    body.setLinvel(vector, false);
    vector.x = (dirZ * topSpeed) / LAMP_HEIGHT;
    vector.z = (-dirX * topSpeed) / LAMP_HEIGHT;
    body.setAngvel(vector, false);
    body.setEnabled(true);
    body.wakeUp();
    onChange(x, z, false);
  };

  const testCar = (body: RAPIER.RigidBody, dt: number) => {
    const v = body.linvel();
    const { breakSpeed } = cfg;
    if (v.x * v.x + v.z * v.z < breakSpeed * breakSpeed) return;
    const p = body.translation();
    if (p.y + carHalfExtents.y < 0 || p.y - carHalfExtents.y > LAMP_HEIGHT) return;
    const q = body.rotation();
    const spin = body.angvel().y;
    let rightX = 1 - 2 * (q.y * q.y + q.z * q.z);
    let rightZ = 2 * (q.x * q.z - q.w * q.y);
    const rightLength = Math.hypot(rightX, rightZ);
    rightX /= rightLength;
    rightZ /= rightLength;
    const backX = -rightZ;
    const backZ = rightX;
    const lookahead = Math.hypot(v.x, v.z) * dt * LOOKAHEAD_STEPS;
    const limit = reach + lookahead;
    const column = Math.floor((p.x - grid.minX) / GRID_CELL);
    const row = Math.floor((p.z - grid.minZ) / GRID_CELL);
    for (let r = Math.max(0, row - 1); r <= Math.min(grid.rows - 1, row + 1); r++) {
      for (let c = Math.max(0, column - 1); c <= Math.min(grid.columns - 1, column + 1); c++) {
        const cell = r * grid.columns + c;
        for (let k = grid.start[cell]!; k < grid.start[cell + 1]!; k++) {
          const lamp = grid.items[k]!;
          if (!standing[lamp]) continue;
          const dx = positions[lamp * 2]! - p.x;
          const dz = positions[lamp * 2 + 1]! - p.z;
          if (dx * dx + dz * dz > limit * limit) continue;
          const localX = dx * rightX + dz * rightZ;
          const localZ = dx * backX + dz * backZ;
          const nearX = Math.max(-carHalfExtents.x, Math.min(carHalfExtents.x, localX));
          const nearZ = Math.max(-carHalfExtents.z, Math.min(carHalfExtents.z, localZ));
          const offsetX = nearX * rightX + nearZ * backX;
          const offsetZ = nearX * rightZ + nearZ * backZ;
          const pointVx = v.x + spin * offsetZ;
          const pointVz = v.z - spin * offsetX;
          const gapX = dx - offsetX;
          const gapZ = dz - offsetZ;
          const gap = Math.hypot(gapX, gapZ);
          const pointSpeed = Math.hypot(pointVx, pointVz);
          const closing = gap > 1e-6 ? (pointVx * gapX + pointVz * gapZ) / gap : pointSpeed;
          if (closing < breakSpeed || gap - RADIUS > closing * dt * LOOKAHEAD_STEPS) continue;
          knockDown(lamp, pointVx, pointVz, dx, dz, closing);
          onBreak(body);
        }
      }
    }
  };

  const frustum = new Frustum();
  const viewProjection = new Matrix4();
  const sphere = new Sphere(new Vector3(), LAMP_HEIGHT);
  const isVisible = (x: number, z: number) => {
    sphere.center.set(x, HALF_HEIGHT, z);
    return frustum.intersectsSphere(sphere);
  };
  const footprint = new RAPIER.Cylinder(HALF_HEIGHT, RADIUS);
  let occupied = false;
  const markOccupied = () => {
    occupied = true;
    return false;
  };
  const isOccupied = (lamp: number) => {
    occupied = false;
    vector.x = positions[lamp * 2]!;
    vector.y = HALF_HEIGHT;
    vector.z = positions[lamp * 2 + 1]!;
    world.intersectionsWithShape(vector, upright, footprint, markOccupied, undefined, CAR_QUERY_GROUPS);
    return occupied;
  };
  const position = new Vector3();
  const rotation = new Quaternion();
  const unit = new Vector3(1, 1, 1);
  const headOffset = new Matrix4().makeTranslation(0, HALF_HEIGHT, 0);

  return {
    group,
    standing,
    breakOnImpact(cars, dt) {
      for (let i = 0; i < cars.length; i++) {
        const { body } = cars[i]!.vehicle;
        if (body.isEnabled()) testCar(body, dt);
      }
    },
    sync() {
      for (let slot = 0; slot < FALLEN_CAPACITY; slot++) {
        if (slotLamp[slot] === NO_LAMP) continue;
        const body = slotBodies[slot]!;
        const t = body.translation();
        if (t.y < FALLEN_POLE_LIMIT_Y) {
          releaseSlot(slot);
          continue;
        }
        const r = body.rotation();
        matrix.compose(position.set(t.x, t.y, t.z), rotation.set(r.x, r.y, r.z, r.w), unit);
        fallenPoles.setMatrixAt(slot, matrix);
        fallenHeads.setMatrixAt(slot, matrix.multiply(headOffset));
        fallenDirty = true;
      }
      if (!fallenDirty) return;
      fallenPoles.instanceMatrix.needsUpdate = true;
      fallenHeads.instanceMatrix.needsUpdate = true;
      fallenDirty = false;
    },
    restoreHidden(focusX, focusZ, camera) {
      if (brokenCount === 0) return;
      camera.updateMatrixWorld();
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem);
      for (let i = brokenCount - 1; i >= 0; i--) {
        const lamp = broken[i]!;
        const x = positions[lamp * 2]!;
        const z = positions[lamp * 2 + 1]!;
        if (Math.hypot(x - focusX, z - focusZ) <= cfg.restoreDistance || isVisible(x, z)) continue;
        const slot = slotLamp.indexOf(lamp);
        if (slot >= 0) {
          const t = slotBodies[slot]!.translation();
          if (Math.hypot(t.x - focusX, t.z - focusZ) <= cfg.restoreDistance || isVisible(t.x, t.z)) continue;
        }
        if (isOccupied(lamp)) continue;
        if (slot >= 0) releaseSlot(slot);
        colliders[lamp] = createStanding(lamp);
        standing[lamp] = 1;
        showStanding(lamp);
        broken[i] = broken[--brokenCount]!;
        onChange(x, z, true);
      }
    },
  };
}
