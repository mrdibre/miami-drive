import RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_WORLD, queryGroups } from '../../../../shared/physics/collisionGroups';
import type { PedestrianConfig } from '../../config';
import { moveBody, teleportBody, type Pedestrian } from '../../model/pedestrian';
import type { WalkPose, WalkwayGraph } from '../../model/walkwayGraph';

const MAX_NODES_PER_STEP = 8;
const PROBE_ABOVE = 0.5;
const PROBE_REACH = 1;
const GROUND_GROUPS = queryGroups(GROUP_WORLD);

export type Route = (p: Pedestrian, node: number, from: number) => number;

export interface Walking {
  place(p: Pedestrian, edge: number, distance: number): void;
  step(p: Pedestrian, dt: number, speed: number, route: Route): void;
  randomEdge(node: number, from: number, accept: (edge: number) => boolean): number;
}

const moveToward = (current: number, target: number, maxDelta: number) =>
  Math.abs(target - current) <= maxDelta ? target : current + Math.sign(target - current) * maxDelta;

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createWalking(world: RAPIER.World, graph: WalkwayGraph, cfg: PedestrianConfig): Walking {
  const pose: WalkPose = { x: 0, y: 0, z: 0, yaw: 0 };
  const probe = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  let arrivedBy = -1;
  let accepts: (edge: number) => boolean = () => true;
  let optionCount = 0;
  let pick = 0;
  let picked = -1;
  const countOption = (edge: number) => {
    if (edge !== arrivedBy && accepts(edge)) optionCount++;
  };
  const takeOption = (edge: number) => {
    if (edge === arrivedBy || !accepts(edge)) return;
    if (pick-- === 0) picked = edge;
  };

  function randomEdge(node: number, from: number, accept: (edge: number) => boolean): number {
    arrivedBy = from;
    accepts = accept;
    optionCount = 0;
    graph.edgesAt(node, countOption);
    if (optionCount === 0) return from;
    pick = Math.floor(Math.random() * optionCount);
    picked = from;
    graph.edgesAt(node, takeOption);
    return picked;
  }

  function enter(p: Pedestrian, edge: number, node: number): void {
    const next = graph.edges[edge]!;
    p.edge = edge;
    p.forward = next.a === node;
    p.distance = p.forward ? 0 : next.length;
  }

  function groundHeight(x: number, pathY: number, z: number): number {
    probe.origin.x = x;
    probe.origin.y = pathY + PROBE_ABOVE;
    probe.origin.z = z;
    const hit = world.castRay(probe, PROBE_REACH, false, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, GROUND_GROUPS);
    return hit ? probe.origin.y - hit.timeOfImpact : pathY;
  }

  function resolvePose(p: Pedestrian): number {
    graph.sample(p.edge, p.distance, pose);
    p.x = pose.x;
    p.z = pose.z;
    const heading = p.forward ? pose.yaw : wrapAngle(pose.yaw + Math.PI);
    p.headingX = -Math.sin(heading);
    p.headingZ = -Math.cos(heading);
    return heading;
  }

  return {
    randomEdge,
    place(p, edge, distance) {
      const [slowest, fastest] = cfg.walkSpeed;
      p.edge = edge;
      p.distance = distance;
      p.forward = Math.random() < 0.5;
      p.speed = slowest + Math.random() * (fastest - slowest);
      p.yaw = resolvePose(p);
      p.groundY = groundHeight(p.x, pose.y, p.z);
      p.y = p.groundY;
      p.sinceProbe = 0;
      teleportBody(p, cfg);
    },
    step(p, dt, speed, route) {
      let remaining = speed * dt;
      p.sinceProbe += remaining;
      for (let hops = 0; hops < MAX_NODES_PER_STEP; hops++) {
        const edge = graph.edges[p.edge]!;
        const toEnd = p.forward ? edge.length - p.distance : p.distance;
        if (remaining <= toEnd) {
          p.distance += p.forward ? remaining : -remaining;
          break;
        }
        remaining -= toEnd;
        const node = p.forward ? edge.b : edge.a;
        const next = route(p, node, p.edge);
        if (next < 0) {
          p.distance = p.forward ? edge.length : 0;
          break;
        }
        enter(p, next, node);
      }
      const heading = resolvePose(p);
      if (p.sinceProbe >= cfg.ground.probeSpacing) {
        p.sinceProbe = 0;
        p.groundY = groundHeight(p.x, pose.y, p.z);
      }
      p.y = moveToward(p.y, p.groundY, cfg.ground.climbRate * dt);
      const turn = wrapAngle(heading - p.yaw);
      const maxTurn = cfg.turnRate * dt;
      p.yaw = wrapAngle(p.yaw + Math.max(-maxTurn, Math.min(maxTurn, turn)));
      moveBody(p, cfg);
    },
  };
}
