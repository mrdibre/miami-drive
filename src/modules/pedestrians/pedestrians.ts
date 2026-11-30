import type RAPIER from '@dimforge/rapier3d-compat';
import type { Camera, Scene } from 'three/webgpu';
import { defaultCarConfig } from '../vehicle';
import { MAX_PEDESTRIANS, type PedestrianConfig } from './config';
import { createGroundProbe } from './model/groundProbe';
import {
  captureSnapshot,
  createPedestrian,
  isOnPath,
  moveBody,
  resetBehaviour,
  teleportBody,
  type Pedestrian,
  type PedestrianPose,
} from './model/pedestrian';
import { createSurroundings, type PedestrianWorld } from './model/surroundings';
import { isSidewalk, type WalkwayGraph, type WalkwaySpot } from './model/walkwayGraph';
import { createCrossing } from './features/crossing/crossing';
import { createFleeing } from './features/fleeing/fleeing';
import { createKnockdown } from './features/knockdown/knockdown';
import { createRejoining } from './features/rejoining/rejoining';
import { createSpawning } from './features/spawning/spawning';
import type { CrowdModels } from './features/view/crowdModels';
import { createPedestrianView } from './features/view/pedestrianView';
import { createWalking, type Route } from './features/walking/walking';

const THREAT_SHIFT = 5;
const CARJACK_THREAT_DISTANCE = 2;

export interface Pedestrians {
  readonly people: readonly PedestrianPose[];
  readonly activeCount: number;
  readonly deadCount: number;
  setTarget(count: number): void;
  step(dt: number, world: PedestrianWorld): void;
  syncViews(alpha: number, dt: number): void;
  updateRing(focus: { x: number; z: number }, camera: Camera): void;
  spawnFleeing(x: number, z: number, awayX: number, awayZ: number): void;
  blast(x: number, z: number, radius: number, speed: number): void;
}

export function createPedestrians(
  world: RAPIER.World,
  scene: Scene,
  graph: WalkwayGraph,
  cfg: PedestrianConfig,
  models: CrowdModels,
): Pedestrians {
  const people = Array.from({ length: MAX_PEDESTRIANS }, () => createPedestrian(world, cfg));
  const walking = createWalking(world, graph, cfg);
  const crossing = createCrossing(graph, cfg);
  const fleeing = createFleeing(graph, cfg);
  const knockdown = createKnockdown(world, cfg);
  const rejoining = createRejoining(world, graph, cfg);
  const groundHeight = createGroundProbe(world);
  const surroundings = createSurroundings(defaultCarConfig.chassis.halfExtents);
  const spawning = createSpawning(graph, cfg, people, (p, edge, distance) => {
    resetBehaviour(p, cfg);
    walking.place(p, edge, distance);
  });
  const view = createPedestrianView(cfg, people, models);
  scene.add(view.group);
  const alarmed = new Uint8Array(MAX_PEDESTRIANS);
  const corpses: Pedestrian[] = [];
  let target = 0;
  let current: PedestrianWorld;

  const anyEdge = () => true;
  const nearestSpot: WalkwaySpot = { edge: -1, distance: 0, x: 0, y: 0, z: 0 };
  const sidewalkEdge = (edge: number) => isSidewalk(graph.edges[edge]!);
  const isBesideSidewalk = (p: Pedestrian) => graph.nearest(p.x, p.z, cfg.flee.sidewalkMargin, sidewalkEdge, nearestSpot);

  function enterOrWait(p: Pedestrian, edge: number): number {
    if (isSidewalk(graph.edges[edge]!)) return edge;
    if (p.waitEdge !== edge) {
      p.waitEdge = edge;
      p.waitSeconds = 0;
    }
    if (!crossing.mayStart(edge, current, surroundings)) return -1;
    p.waitEdge = -1;
    return edge;
  }

  const walkRoute: Route = (p, node, from) => {
    if (p.waitEdge < 0) return enterOrWait(p, walking.randomEdge(node, from, anyEdge));
    if (p.waitSeconds < cfg.crossing.maxWait) return enterOrWait(p, p.waitEdge);
    p.waitEdge = -1;
    return enterOrWait(p, walking.randomEdge(node, from, sidewalkEdge));
  };

  const fleeRoute: Route = (p, node) => fleeing.awayEdge(p, node);

  function startFleeing(p: Pedestrian, threatX: number, threatZ: number): void {
    const shifted = Math.hypot(threatX - p.threatX, threatZ - p.threatZ) > THREAT_SHIFT;
    const turns = p.state !== 'fleeing' || shifted;
    p.state = 'fleeing';
    p.fleeSeconds = cfg.flee.seconds;
    p.waitEdge = -1;
    p.blockedSeconds = 0;
    if (!turns) return;
    p.threatX = threatX;
    p.threatZ = threatZ;
    fleeing.faceAway(p);
  }

  function headBack(p: Pedestrian, radius: number, awayX: number, awayZ: number): void {
    if (rejoining.aim(p, radius, awayX, awayZ)) p.state = 'returning';
    else if (rejoining.bolt(p, awayX, awayZ)) p.state = 'bolting';
    else p.state = 'stranded';
  }

  const headAwayFromThreat = (p: Pedestrian) => headBack(p, cfg.knockdown.returnRadius, p.x - p.threatX, p.z - p.threatZ);

  function stand(p: Pedestrian, dt: number): boolean {
    if (!rejoining.rise(p, dt)) return false;
    if (!p.body.isEnabled()) {
      p.body.setEnabled(true);
      teleportBody(p, cfg);
    }
    return true;
  }

  function rejoin(p: Pedestrian): void {
    walking.join(p, p.targetEdge, p.targetDistance);
    p.state = 'walking';
    startFleeing(p, p.threatX, p.threatZ);
  }

  function advance(p: Pedestrian, dt: number): void {
    switch (p.state) {
      case 'walking':
      case 'fleeing':
        move(p, dt);
        return;
      case 'airborne':
      case 'lying':
      case 'dead':
        if (knockdown.fall(p, dt)) headAwayFromThreat(p);
        return;
      case 'returning':
        if (stand(p, dt) && rejoining.walkTo(p, dt, cfg.flee.speed)) rejoin(p);
        return;
      case 'bolting':
        if (stand(p, dt) && rejoining.run(p, dt, cfg.flee.speed, cfg.flee.seconds)) p.state = 'stranded';
        return;
      case 'stranded':
        stand(p, dt);
    }
  }

  function collide(p: Pedestrian, dt: number): void {
    if (p.state === 'airborne' || !knockdown.pushedAside(p, current.cars, surroundings, dt)) return;
    p.y = groundHeight(p.x, p.y, p.z);
    if (isOnPath(p)) headAwayFromThreat(p);
    if (p.body.isEnabled()) moveBody(p, cfg);
  }

  function spreadAlarm(source: Pedestrian): void {
    const { spread } = cfg.flee;
    for (const p of people) {
      if (!p.active || p === source || !isOnPath(p)) continue;
      const dx = p.x - source.x;
      const dz = p.z - source.z;
      if (dx * dx + dz * dz < spread * spread) startFleeing(p, source.threatX, source.threatZ);
    }
  }

  function isPlayerAhead(p: Pedestrian): boolean {
    const { player } = current;
    if (player.driving) return false;
    const dx = player.x - p.x;
    const dz = player.z - p.z;
    const ahead = dx * p.headingX + dz * p.headingZ;
    return ahead > 0 && ahead < cfg.blocked.gap + 2 * p.radius && Math.abs(dz * p.headingX - dx * p.headingZ) < 2 * p.radius;
  }

  function isCarAhead(p: Pedestrian): boolean {
    const ahead = p.radius + cfg.blocked.gap / 2;
    return surroundings.carAt(p.x + p.headingX * ahead, p.z + p.headingZ * ahead, p.radius);
  }

  const isBlocked = (p: Pedestrian) => isPlayerAhead(p) || isCarAhead(p);

  function move(p: Pedestrian, dt: number): void {
    if (p.state === 'fleeing') {
      p.fleeSeconds -= dt;
      if (p.fleeSeconds <= 0) p.state = 'walking';
    }
    let speed = p.state === 'fleeing' ? cfg.flee.speed : p.speed;
    if (p.waitEdge < 0 && isBlocked(p)) {
      speed = 0;
      p.blockedSeconds += dt;
      if (p.blockedSeconds > cfg.blocked.turnBackSeconds) {
        p.forward = !p.forward;
        p.blockedSeconds = 0;
      }
    } else {
      p.blockedSeconds = 0;
    }
    if (p.waitEdge >= 0) p.waitSeconds += dt;
    walking.step(p, dt, speed, p.state === 'fleeing' ? fleeRoute : walkRoute);
  }

  return {
    people,
    get activeCount() {
      return spawning.activeCount;
    },
    get deadCount() {
      return corpses.length;
    },
    setTarget(count) {
      target = Math.min(Math.max(Math.round(count), 0), MAX_PEDESTRIANS);
    },
    step(dt, world) {
      current = world;
      surroundings.read(world);
      fleeing.scan(surroundings);
      corpses.length = 0;
      for (const p of people) if (p.active && p.state === 'dead') corpses.push(p);
      for (let i = 0; i < people.length; i++) {
        const p = people[i]!;
        alarmed[i] = 0;
        if (!p.active) continue;
        captureSnapshot(p);
        if (!isOnPath(p)) continue;
        const threat = fleeing.findThreat(p, surroundings);
        if (threat >= 0) {
          startFleeing(p, surroundings.x[threat]!, surroundings.z[threat]!);
        } else {
          const danger = fleeing.nearestThreat(p, world.threats) ?? fleeing.nearestThreat(p, corpses);
          if (!danger) continue;
          startFleeing(p, danger.x, danger.z);
        }
        alarmed[i] = 1;
      }
      for (let i = 0; i < people.length; i++) if (alarmed[i]) spreadAlarm(people[i]!);
      for (const p of people) if (p.active) advance(p, dt);
      for (const p of people) {
        if (!p.active) continue;
        collide(p, dt);
        p.obstructsTraffic = p.state === 'dead' ? !isBesideSidewalk(p) : p.state !== 'stranded';
      }
    },
    syncViews(alpha, dt) {
      view.sync(alpha, dt);
    },
    updateRing(focus, camera) {
      spawning.updateRing(focus, camera, target);
    },
    blast(x, z, radius, speed) {
      for (const p of people) if (p.active) knockdown.blast(p, x, z, radius, speed);
    },
    spawnFleeing(x, z, awayX, awayZ) {
      const length = Math.hypot(awayX, awayZ) || 1;
      const ux = awayX / length;
      const uz = awayZ / length;
      if (!graph.nearest(x, z, cfg.carjack.returnRadius, anyEdge, nearestSpot)) return;
      const p = spawning.claim(x, z, target);
      if (!p) return;
      resetBehaviour(p, cfg);
      p.x = x;
      p.z = z;
      p.y = groundHeight(x, nearestSpot.y, z);
      p.yaw = Math.atan2(-ux, -uz);
      p.threatX = x - ux * CARJACK_THREAT_DISTANCE;
      p.threatZ = z - uz * CARJACK_THREAT_DISTANCE;
      headBack(p, cfg.carjack.returnRadius, ux, uz);
      teleportBody(p, cfg);
    },
  };
}
