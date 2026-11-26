import RAPIER from '@dimforge/rapier3d-compat';
import { GROUP_WORLD, queryGroups } from '../../../../shared/physics/collisionGroups';
import type { PedestrianConfig } from '../../config';
import { moveBody, teleportBody, type Pedestrian } from '../../model/pedestrian';
import type { WalkPose, WalkwayEdge, WalkwayGraph } from '../../model/walkwayGraph';

const MAX_NODES_PER_STEP = 8;
const PROBE_ABOVE = 0.5;
const PROBE_REACH = 1;
const GROUND_GROUPS = queryGroups(GROUP_WORLD);

export interface Walking {
  place(p: Pedestrian, edge: number, distance: number): void;
  step(p: Pedestrian, dt: number): void;
}

const moveToward = (current: number, target: number, maxDelta: number) =>
  Math.abs(target - current) <= maxDelta ? target : current + Math.sign(target - current) * maxDelta;

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

const isWalkable = (edge: WalkwayEdge) => edge.crossing === null;

export function createWalking(world: RAPIER.World, graph: WalkwayGraph, cfg: PedestrianConfig): Walking {
  const pose: WalkPose = { x: 0, y: 0, z: 0, yaw: 0 };
  const probe = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  let arrivedBy = -1;
  let optionCount = 0;
  let pick = 0;
  let picked = -1;
  const countOption = (edge: number) => {
    if (edge !== arrivedBy && isWalkable(graph.edges[edge]!)) optionCount++;
  };
  const takeOption = (edge: number) => {
    if (edge === arrivedBy || !isWalkable(graph.edges[edge]!)) return;
    if (pick-- === 0) picked = edge;
  };

  function nextEdge(node: number, from: number): number {
    arrivedBy = from;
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
    return p.forward ? pose.yaw : wrapAngle(pose.yaw + Math.PI);
  }

  return {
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
    step(p, dt) {
      let remaining = p.speed * dt;
      p.sinceProbe += remaining;
      for (let hops = 0; hops < MAX_NODES_PER_STEP; hops++) {
        const edge = graph.edges[p.edge]!;
        const toEnd = p.forward ? edge.length - p.distance : p.distance;
        if (remaining < toEnd) {
          p.distance += p.forward ? remaining : -remaining;
          break;
        }
        remaining -= toEnd;
        const node = p.forward ? edge.b : edge.a;
        enter(p, nextEdge(node, p.edge), node);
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
