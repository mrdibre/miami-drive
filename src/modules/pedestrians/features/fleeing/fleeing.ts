import type { PedestrianConfig } from '../../config';
import type { Pedestrian } from '../../model/pedestrian';
import type { PedestrianWorld, Surroundings } from '../../model/surroundings';
import { isSidewalk, type WalkwayGraph } from '../../model/walkwayGraph';

export interface Fleeing {
  scan(surroundings: Surroundings): void;
  findThreat(p: Pedestrian, surroundings: Surroundings): number;
  nearestThreat(p: Pedestrian, threats: PedestrianWorld['threats']): PedestrianWorld['threats'][number] | null;
  faceAway(p: Pedestrian): void;
  awayEdge(p: Pedestrian, node: number): number;
}

function pieceDistanceSquared(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / lengthSquared, 0), 1);
  const ox = px - ax - dx * t;
  const oz = pz - az - dz * t;
  return ox * ox + oz * oz;
}

export function createFleeing(graph: WalkwayGraph, cfg: PedestrianConfig): Fleeing {
  let sidewalkCar = -1;
  let probeX = 0;
  let probeZ = 0;
  let nearest = Number.POSITIVE_INFINITY;
  const measureSidewalk = (index: number) => {
    const edge = graph.edges[index]!;
    if (!isSidewalk(edge)) return;
    for (let i = 0; i < edge.xs.length - 1; i++) {
      nearest = Math.min(nearest, pieceDistanceSquared(probeX, probeZ, edge.xs[i]!, edge.zs[i]!, edge.xs[i + 1]!, edge.zs[i + 1]!));
    }
  };

  let fleer: Pedestrian | null = null;
  let arrivedAt = -1;
  let best = -1;
  let bestDistance = -1;
  const rankEdge = (index: number) => {
    const edge = graph.edges[index]!;
    if (!isSidewalk(edge)) return;
    const end = edge.a === arrivedAt ? edge.xs.length - 1 : 0;
    const dx = edge.xs[end]! - fleer!.threatX;
    const dz = edge.zs[end]! - fleer!.threatZ;
    const distance = dx * dx + dz * dz;
    if (distance > bestDistance) {
      best = index;
      bestDistance = distance;
    }
  };

  return {
    scan(s) {
      sidewalkCar = -1;
      if (s.playerCar < 0) return;
      const margin = cfg.flee.sidewalkMargin;
      probeX = s.x[s.playerCar]!;
      probeZ = s.z[s.playerCar]!;
      nearest = Number.POSITIVE_INFINITY;
      graph.edgesNear(probeX, probeZ, margin, measureSidewalk);
      if (nearest < margin * margin) sidewalkCar = s.playerCar;
    },
    findThreat(p, s) {
      const { threatRange, closingSpeed, lineMargin, sidewalkRange } = cfg.flee;
      const lineWidth = s.carHalfWidth + p.radius + lineMargin;
      for (let i = 0; i < s.count; i++) {
        const dx = p.x - s.x[i]!;
        const dz = p.z - s.z[i]!;
        const squared = dx * dx + dz * dz;
        if (i === sidewalkCar && squared < sidewalkRange * sidewalkRange) return i;
        if (squared > threatRange * threatRange) continue;
        const vx = s.vx[i]!;
        const vz = s.vz[i]!;
        const speed = Math.hypot(vx, vz);
        if (speed < closingSpeed || (vx * dx + vz * dz) / Math.sqrt(squared) < closingSpeed) continue;
        if (Math.abs(vx * dz - vz * dx) / speed < lineWidth) return i;
      }
      return -1;
    },
    nearestThreat(p, threats) {
      let nearestThreat: PedestrianWorld['threats'][number] | null = null;
      let nearestSquared = cfg.flee.threatRadius * cfg.flee.threatRadius;
      for (const threat of threats) {
        const squared = (p.x - threat.x) ** 2 + (p.z - threat.z) ** 2;
        if (squared >= nearestSquared) continue;
        nearestThreat = threat;
        nearestSquared = squared;
      }
      return nearestThreat;
    },
    faceAway(p) {
      const edge = graph.edges[p.edge]!;
      const last = edge.xs.length - 1;
      const toB = Math.hypot(edge.xs[last]! - p.threatX, edge.zs[last]! - p.threatZ);
      const toA = Math.hypot(edge.xs[0]! - p.threatX, edge.zs[0]! - p.threatZ);
      p.forward = toB >= toA;
    },
    awayEdge(p, node) {
      fleer = p;
      arrivedAt = node;
      best = -1;
      bestDistance = -1;
      graph.edgesAt(node, rankEdge);
      return best;
    },
  };
}
