import RAPIER from '@dimforge/rapier3d-compat';
import { PEDESTRIAN_COLLISION_GROUPS } from '../../../shared/physics/collisionGroups';
import type { PedestrianConfig } from '../config';

const IDLE_Y = -100;

export interface PedestrianPose {
  x: number;
  z: number;
  radius: number;
  active: boolean;
  obstructsTraffic: boolean;
}

export type PedestrianState = 'walking' | 'fleeing' | 'airborne' | 'lying' | 'returning' | 'bolting' | 'stranded' | 'dead';

export interface Pedestrian extends PedestrianPose {
  readonly body: RAPIER.RigidBody;
  look: number;
  y: number;
  groundY: number;
  sinceProbe: number;
  yaw: number;
  riseSeconds: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevYaw: number;
  edge: number;
  distance: number;
  forward: boolean;
  speed: number;
  headingX: number;
  headingZ: number;
  state: PedestrianState;
  health: number;
  waitEdge: number;
  waitSeconds: number;
  blockedSeconds: number;
  fleeSeconds: number;
  threatX: number;
  threatZ: number;
  vx: number;
  vy: number;
  vz: number;
  stateSeconds: number;
  knockedBy: RAPIER.RigidBody | null;
  targetEdge: number;
  targetDistance: number;
  targetX: number;
  targetZ: number;
}

const centre = { x: 0, y: 0, z: 0 };

export const centreHeight = (cfg: PedestrianConfig) => cfg.capsule.halfHeight + cfg.capsule.radius;

export function createPedestrian(world: RAPIER.World, cfg: PedestrianConfig): Pedestrian {
  const { radius, halfHeight } = cfg.capsule;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, IDLE_Y, 0));
  world.createCollider(RAPIER.ColliderDesc.capsule(halfHeight, radius).setCollisionGroups(PEDESTRIAN_COLLISION_GROUPS), body);
  body.setEnabled(false);
  return {
    body,
    look: 0,
    x: 0,
    y: IDLE_Y,
    groundY: IDLE_Y,
    sinceProbe: 0,
    z: 0,
    radius,
    active: false,
    obstructsTraffic: true,
    yaw: 0,
    riseSeconds: cfg.knockdown.riseSeconds,
    prevX: 0,
    prevY: IDLE_Y,
    prevZ: 0,
    prevYaw: 0,
    edge: 0,
    distance: 0,
    forward: true,
    speed: 0,
    headingX: 0,
    headingZ: -1,
    state: 'walking',
    health: cfg.health.max,
    waitEdge: -1,
    waitSeconds: 0,
    blockedSeconds: 0,
    fleeSeconds: 0,
    threatX: 0,
    threatZ: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    stateSeconds: 0,
    knockedBy: null,
    targetEdge: -1,
    targetDistance: 0,
    targetX: 0,
    targetZ: 0,
  };
}

export function resetBehaviour(p: Pedestrian, cfg: PedestrianConfig): void {
  const [slowest, fastest] = cfg.walkSpeed;
  p.speed = slowest + Math.random() * (fastest - slowest);
  p.state = 'walking';
  p.health = cfg.health.max;
  p.waitEdge = -1;
  p.waitSeconds = 0;
  p.blockedSeconds = 0;
  p.fleeSeconds = 0;
  p.riseSeconds = cfg.knockdown.riseSeconds;
  p.look = Math.random();
  p.stateSeconds = 0;
  p.knockedBy = null;
  p.obstructsTraffic = true;
}

export function captureSnapshot(p: Pedestrian): void {
  p.prevX = p.x;
  p.prevY = p.y;
  p.prevZ = p.z;
  p.prevYaw = p.yaw;
}

export function moveBody(p: Pedestrian, cfg: PedestrianConfig): void {
  centre.x = p.x;
  centre.y = p.y + centreHeight(cfg);
  centre.z = p.z;
  p.body.setNextKinematicTranslation(centre);
}

export function teleportBody(p: Pedestrian, cfg: PedestrianConfig): void {
  centre.x = p.x;
  centre.y = p.y + centreHeight(cfg);
  centre.z = p.z;
  p.body.setTranslation(centre, true);
  p.body.setNextKinematicTranslation(centre);
  captureSnapshot(p);
}

export const isOnPath = (p: Pedestrian) => p.state === 'walking' || p.state === 'fleeing';
