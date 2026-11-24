import RAPIER from '@dimforge/rapier3d-compat';
import type { FootInput } from '../core/input';
import type { PlayerConfig } from './playerConfig';

type Vec3 = { x: number; y: number; z: number };

export interface Player {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  step(input: FootInput, cameraYaw: number, dt: number): void;
  placeAt(x: number, z: number, yaw: number, groundY?: number): void;
  setActive(active: boolean): void;
  readonly grounded: boolean;
  readonly swimming: boolean;
  readonly velocity: Readonly<Vec3>;
  readonly yaw: number;
}

const DEG_TO_RAD = Math.PI / 180;
const SWIM_ENTER_DEPTH = 0.2;
const SWIM_GROUND_PROBE = 0.1;
const PLACE_PROBE_HEIGHT = 50;
const PLACE_CLEARANCE = 0.05;
const PLACE_FALLBACK_HEIGHT = 1;
const WALL_MAX_NORMAL_Y = 0.5;
const LEDGE_PROBE_REACH = 0.15;
const LEDGE_PROBE_ABOVE = 0.1;
const LEDGE_PROBE_BELOW_WATER = 0.3;
const LEDGE_MIN_NORMAL_Y = 0.7;
const LEDGE_RISE_END = 0.6;
const LEDGE_SLIDE_START = 0.4;
const BLOCK_EPSILON = 1e-5;
const MIN_STEER_INPUT = 0.1;
const DOWN: Vec3 = { x: 0, y: -1, z: 0 };

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

const smoothstep = (from: number, to: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
};

const moveToward = (current: number, target: number, maxDelta: number) =>
  Math.abs(target - current) <= maxDelta ? target : current + Math.sign(target - current) * maxDelta;

export const standingHeight = (cfg: PlayerConfig) =>
  cfg.capsule.halfHeight + cfg.capsule.radius + cfg.controller.offset + PLACE_CLEARANCE;

function setYawRotation(out: RAPIER.Rotation, yaw: number): RAPIER.Rotation {
  out.x = 0;
  out.y = Math.sin(yaw / 2);
  out.z = 0;
  out.w = Math.cos(yaw / 2);
  return out;
}

export function createPlayer(
  world: RAPIER.World,
  cfg: PlayerConfig,
  spawn: { x: number; y: number; z: number; yaw: number },
  waterLevel: number | null,
): Player {
  const { radius, halfHeight } = cfg.capsule;
  const centreHeight = halfHeight + radius;
  const rotation: RAPIER.Rotation = setYawRotation({ x: 0, y: 0, z: 0, w: 1 }, spawn.yaw);
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z).setRotation(rotation),
  );
  const collider = world.createCollider(RAPIER.ColliderDesc.capsule(halfHeight, radius), body);
  const shape = new RAPIER.Capsule(halfHeight, radius);
  const controller = world.createCharacterController(cfg.controller.offset);

  const velocity: Vec3 = { x: 0, y: 0, z: 0 };
  const desired: Vec3 = { x: 0, y: 0, z: 0 };
  const moved: Vec3 = { x: 0, y: 0, z: 0 };
  const next: Vec3 = { x: 0, y: 0, z: 0 };
  const probe = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, DOWN);
  const collision = new RAPIER.CharacterCollision();
  const identity: RAPIER.Rotation = { x: 0, y: 0, z: 0, w: 1 };
  const climbFrom: Vec3 = { x: 0, y: 0, z: 0 };
  const climbTo: Vec3 = { x: 0, y: 0, z: 0 };
  let climbing = false;
  let climbSeconds = 0;
  let yaw = spawn.yaw;
  let grounded = false;
  let swimming = false;
  let sinceGrounded = Number.POSITIVE_INFINITY;
  let sinceJumpPressed = Number.POSITIVE_INFINITY;
  let jumpHeld = false;

  function applyControllerConfig(): void {
    const c = cfg.controller;
    controller.setOffset(c.offset);
    controller.enableAutostep(c.autostepMaxHeight, c.autostepMinWidth, false);
    controller.setMaxSlopeClimbAngle(c.maxSlopeClimbDeg * DEG_TO_RAD);
    controller.setMinSlopeSlideAngle(c.minSlopeSlideDeg * DEG_TO_RAD);
    controller.enableSnapToGround(c.snapToGround);
  }

  function castDown(x: number, y: number, z: number, maxToi: number) {
    probe.origin.x = x;
    probe.origin.y = y;
    probe.origin.z = z;
    return world.castRayAndGetNormal(probe, maxToi, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, collider);
  }

  function updateSwimming(position: Vec3): void {
    if (waterLevel === null) {
      swimming = false;
      return;
    }
    const hasGround = castDown(position.x, position.y, position.z, centreHeight + SWIM_GROUND_PROBE) !== null;
    swimming = !hasGround && position.y < (swimming ? waterLevel : waterLevel - SWIM_ENTER_DEPTH);
  }

  let overlapFound = false;
  const markOverlap = () => {
    overlapFound = true;
    return false;
  };

  function isFree(position: Vec3): boolean {
    overlapFound = false;
    world.intersectionsWithShape(position, identity, shape, markOverlap, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, collider);
    return !overlapFound;
  }

  function tryLedgeClimb(from: Vec3, dirX: number, dirZ: number): void {
    if (waterLevel === null) return;
    const { ledgeClimbMax } = cfg.swim;
    const reach = radius + LEDGE_PROBE_REACH;
    const x = from.x + dirX * reach;
    const z = from.z + dirZ * reach;
    const top = waterLevel + ledgeClimbMax + LEDGE_PROBE_ABOVE;
    const hit = castDown(x, top, z, ledgeClimbMax + LEDGE_PROBE_ABOVE + LEDGE_PROBE_BELOW_WATER);
    if (!hit || hit.timeOfImpact < LEDGE_PROBE_ABOVE || hit.normal.y < LEDGE_MIN_NORMAL_Y) return;
    climbTo.x = x;
    climbTo.y = top - hit.timeOfImpact + standingHeight(cfg);
    climbTo.z = z;
    if (!isFree(climbTo)) return;
    climbFrom.x = from.x;
    climbFrom.y = from.y;
    climbFrom.z = from.z;
    climbing = true;
    climbSeconds = 0;
    velocity.x = 0;
    velocity.y = 0;
    velocity.z = 0;
  }

  function advanceClimb(dt: number): void {
    climbSeconds += dt;
    const t = Math.min(1, climbSeconds / cfg.swim.climbSeconds);
    const rise = smoothstep(0, LEDGE_RISE_END, t);
    const slide = smoothstep(LEDGE_SLIDE_START, 1, t);
    next.x = climbFrom.x + (climbTo.x - climbFrom.x) * slide;
    next.y = climbFrom.y + (climbTo.y - climbFrom.y) * rise;
    next.z = climbFrom.z + (climbTo.z - climbFrom.z) * slide;
    body.setNextKinematicTranslation(next);
    if (t >= 1) {
      climbing = false;
      swimming = false;
    }
  }

  function isOnSlidingSlope(centre: Vec3): boolean {
    const hit = castDown(centre.x, centre.y, centre.z, centreHeight + cfg.controller.snapToGround);
    return hit !== null && hit.normal.y < Math.cos(cfg.controller.minSlopeSlideDeg * DEG_TO_RAD);
  }

  function cancelBlockedVelocity(feetY: number): void {
    for (let i = 0; i < controller.numComputedCollisions(); i++) {
      if (!controller.computedCollision(i, collision)) continue;
      const n = collision.normal1;
      if (n.y < -WALL_MAX_NORMAL_Y && velocity.y > 0) velocity.y = 0;
      if (Math.abs(n.y) >= WALL_MAX_NORMAL_Y) continue;
      if (grounded && collision.witness1.y < feetY + cfg.controller.autostepMaxHeight) continue;
      const length = Math.hypot(n.x, n.z);
      const nx = n.x / length;
      const nz = n.z / length;
      const pushedOut = (moved.x - desired.x) * nx + (moved.z - desired.z) * nz;
      const into = velocity.x * nx + velocity.z * nz;
      if (pushedOut > BLOCK_EPSILON && into < 0) {
        velocity.x -= into * nx;
        velocity.z -= into * nz;
      }
    }
    if (grounded && velocity.y < 0) velocity.y = 0;
  }

  function step(input: FootInput, cameraYaw: number, dt: number): void {
    applyControllerConfig();
    if (climbing) {
      advanceClimb(dt);
      return;
    }
    const position = body.translation();

    if (input.jump && !jumpHeld) sinceJumpPressed = 0;
    else sinceJumpPressed += dt;
    jumpHeld = input.jump;
    sinceGrounded = grounded ? 0 : sinceGrounded + dt;
    updateSwimming(position);

    const magnitude = Math.hypot(input.moveX, input.moveZ);
    const scale = magnitude > 1 ? 1 / magnitude : 1;
    const inputLength = magnitude * scale;
    const right = input.moveX * scale;
    const forward = -input.moveZ * scale;
    const sin = Math.sin(cameraYaw);
    const cos = Math.cos(cameraYaw);
    const dirX = -sin * forward + cos * right;
    const dirZ = -cos * forward - sin * right;
    const speed = swimming ? cfg.swim.speed : input.run ? cfg.speed.run : cfg.speed.walk;
    const accel = (swimming || grounded ? cfg.acceleration.ground : cfg.acceleration.air) * dt;
    velocity.x = moveToward(velocity.x, dirX * speed, accel);
    velocity.z = moveToward(velocity.z, dirZ * speed, accel);

    if (swimming && waterLevel !== null) {
      const { surfaceDepth, springStiffness, springDamping } = cfg.swim;
      velocity.y += (springStiffness * (waterLevel - surfaceDepth - position.y) - springDamping * velocity.y) * dt;
      sinceJumpPressed = Number.POSITIVE_INFINITY;
    } else if (sinceJumpPressed <= cfg.jump.buffer && sinceGrounded <= cfg.jump.coyoteTime) {
      velocity.y = cfg.jump.speed;
      sinceJumpPressed = Number.POSITIVE_INFINITY;
      sinceGrounded = Number.POSITIVE_INFINITY;
    } else {
      velocity.y = Math.max(velocity.y - cfg.gravity * dt, -cfg.maxFallSpeed);
    }

    desired.x = velocity.x * dt;
    desired.y = velocity.y * dt;
    desired.z = velocity.z * dt;
    controller.computeColliderMovement(collider, desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    controller.computedMovement(moved);

    next.x = position.x + moved.x;
    next.y = position.y + moved.y;
    next.z = position.z + moved.z;
    grounded = controller.computedGrounded() && !isOnSlidingSlope(next);
    cancelBlockedVelocity(position.y - centreHeight);

    if (inputLength > MIN_STEER_INPUT) {
      const turn = wrapAngle(Math.atan2(-dirX, -dirZ) - yaw);
      const maxTurn = cfg.turnRate * dt;
      yaw = wrapAngle(yaw + Math.max(-maxTurn, Math.min(maxTurn, turn)));
    }

    body.setNextKinematicTranslation(next);
    body.setNextKinematicRotation(setYawRotation(rotation, yaw));

    if (swimming && inputLength > MIN_STEER_INPUT) tryLedgeClimb(next, dirX / inputLength, dirZ / inputLength);
  }

  function probeGroundY(x: number, z: number): number | null {
    const probeY = body.translation().y + PLACE_PROBE_HEIGHT;
    const hit = castDown(x, probeY, z, Number.POSITIVE_INFINITY);
    return hit ? probeY - hit.timeOfImpact : null;
  }

  function placeAt(x: number, z: number, newYaw: number, groundY = probeGroundY(x, z)): void {
    next.x = x;
    next.y = groundY === null ? PLACE_FALLBACK_HEIGHT : groundY + standingHeight(cfg);
    next.z = z;
    yaw = newYaw;
    setYawRotation(rotation, yaw);
    body.setTranslation(next, true);
    body.setRotation(rotation, true);
    body.setNextKinematicTranslation(next);
    body.setNextKinematicRotation(rotation);
    world.propagateModifiedBodyPositionsToColliders();
    velocity.x = 0;
    velocity.y = 0;
    velocity.z = 0;
    climbing = false;
    grounded = false;
    swimming = false;
    sinceGrounded = Number.POSITIVE_INFINITY;
    sinceJumpPressed = Number.POSITIVE_INFINITY;
  }

  function setActive(active: boolean): void {
    collider.setEnabled(active);
    velocity.x = 0;
    velocity.y = 0;
    velocity.z = 0;
    climbing = false;
  }

  return {
    body,
    collider,
    step,
    placeAt,
    setActive,
    get grounded() {
      return grounded;
    },
    get swimming() {
      return swimming;
    },
    velocity,
    get yaw() {
      return yaw;
    },
  };
}
