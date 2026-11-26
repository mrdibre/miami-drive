import type RAPIER from '@dimforge/rapier3d-compat';
import type { Camera, Scene } from 'three/webgpu';
import { defaultCarConfig } from '../vehicle';
import { MAX_PEDESTRIANS, type PedestrianConfig } from './config';
import { captureSnapshot, createPedestrian, resetBehaviour, type Pedestrian, type PedestrianPose } from './model/pedestrian';
import { createSurroundings, type PedestrianWorld } from './model/surroundings';
import { isSidewalk, type WalkwayGraph } from './model/walkwayGraph';
import { createCrossing } from './features/crossing/crossing';
import { createFleeing } from './features/fleeing/fleeing';
import { createSpawning } from './features/spawning/spawning';
import { createPedestrianView } from './features/view/pedestrianView';
import { createWalking, type Route } from './features/walking/walking';

const THREAT_SHIFT = 5;

export interface Pedestrians {
  readonly people: readonly PedestrianPose[];
  readonly activeCount: number;
  setTarget(count: number): void;
  step(dt: number, world: PedestrianWorld): void;
  syncViews(alpha: number): void;
  updateRing(focus: { x: number; z: number }, camera: Camera): void;
}

export function createPedestrians(world: RAPIER.World, scene: Scene, graph: WalkwayGraph, cfg: PedestrianConfig): Pedestrians {
  const people = Array.from({ length: MAX_PEDESTRIANS }, (_, i) => createPedestrian(world, cfg, i));
  const walking = createWalking(world, graph, cfg);
  const crossing = createCrossing(graph, cfg);
  const fleeing = createFleeing(graph, cfg);
  const surroundings = createSurroundings(defaultCarConfig.chassis.halfExtents);
  const spawning = createSpawning(graph, cfg, people, (p, edge, distance) => {
    resetBehaviour(p);
    walking.place(p, edge, distance);
  });
  const view = createPedestrianView(cfg, people);
  scene.add(view.mesh);
  const alarmed = new Uint8Array(MAX_PEDESTRIANS);
  let target = 0;
  let current: PedestrianWorld;

  const anyEdge = () => true;
  const sidewalkEdge = (edge: number) => isSidewalk(graph.edges[edge]!);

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

  function spreadAlarm(source: Pedestrian): void {
    const { spread } = cfg.flee;
    for (const p of people) {
      if (!p.active || p === source) continue;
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
    setTarget(count) {
      target = Math.min(Math.max(Math.round(count), 0), MAX_PEDESTRIANS);
    },
    step(dt, world) {
      current = world;
      surroundings.read(world);
      fleeing.scan(surroundings);
      for (let i = 0; i < people.length; i++) {
        const p = people[i]!;
        alarmed[i] = 0;
        if (!p.active) continue;
        captureSnapshot(p);
        const threat = fleeing.findThreat(p, surroundings);
        if (threat < 0) continue;
        startFleeing(p, surroundings.x[threat]!, surroundings.z[threat]!);
        alarmed[i] = 1;
      }
      for (let i = 0; i < people.length; i++) if (alarmed[i]) spreadAlarm(people[i]!);
      for (const p of people) if (p.active) move(p, dt);
    },
    syncViews(alpha) {
      view.sync(alpha);
    },
    updateRing(focus, camera) {
      spawning.updateRing(focus, camera, target);
    },
  };
}
