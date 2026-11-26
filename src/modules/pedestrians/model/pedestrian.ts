import RAPIER from '@dimforge/rapier3d-compat';
import { PEDESTRIAN_COLLISION_GROUPS } from '../../../shared/physics/collisionGroups';
import type { PedestrianConfig } from '../config';

const IDLE_Y = -100;

export interface PedestrianPose {
  x: number;
  z: number;
  radius: number;
  active: boolean;
}

export interface Pedestrian extends PedestrianPose {
  readonly body: RAPIER.RigidBody;
  readonly tint: number;
  y: number;
  groundY: number;
  sinceProbe: number;
  yaw: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevYaw: number;
  edge: number;
  distance: number;
  forward: boolean;
  speed: number;
}

const centre = { x: 0, y: 0, z: 0 };

export const centreHeight = (cfg: PedestrianConfig) => cfg.capsule.halfHeight + cfg.capsule.radius;

export function createPedestrian(world: RAPIER.World, cfg: PedestrianConfig, tint: number): Pedestrian {
  const { radius, halfHeight } = cfg.capsule;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, IDLE_Y, 0));
  world.createCollider(RAPIER.ColliderDesc.capsule(halfHeight, radius).setCollisionGroups(PEDESTRIAN_COLLISION_GROUPS), body);
  body.setEnabled(false);
  return {
    body,
    tint,
    x: 0,
    y: IDLE_Y,
    groundY: IDLE_Y,
    sinceProbe: 0,
    z: 0,
    radius,
    active: false,
    yaw: 0,
    prevX: 0,
    prevY: IDLE_Y,
    prevZ: 0,
    prevYaw: 0,
    edge: 0,
    distance: 0,
    forward: true,
    speed: 0,
  };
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
