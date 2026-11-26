import type { PedestrianConfig } from '../../config';
import type { PedestrianWorld, Surroundings } from '../../model/surroundings';
import type { WalkPose, WalkwayGraph } from '../../model/walkwayGraph';

export interface Crossing {
  mayStart(edge: number, world: PedestrianWorld, surroundings: Surroundings): boolean;
}

export function createCrossing(graph: WalkwayGraph, cfg: PedestrianConfig): Crossing {
  const middle: WalkPose = { x: 0, y: 0, z: 0, yaw: 0 };

  function isClear(edge: number, s: Surroundings): boolean {
    const { clearRadius, approachSpeed, nearRadius } = cfg.crossing;
    graph.sample(edge, graph.edges[edge]!.length / 2, middle);
    for (let i = 0; i < s.count; i++) {
      const dx = middle.x - s.x[i]!;
      const dz = middle.z - s.z[i]!;
      const squared = dx * dx + dz * dz;
      if (squared < nearRadius * nearRadius) return false;
      if (squared > clearRadius * clearRadius) continue;
      if ((s.vx[i]! * dx + s.vz[i]! * dz) / Math.sqrt(squared) > approachSpeed) return false;
    }
    return true;
  }

  function isOccupied(edge: number, s: Surroundings): boolean {
    const { xs, zs } = graph.edges[edge]!;
    for (let i = 0; i < xs.length - 1; i++) {
      if (s.carAcross(xs[i]!, zs[i]!, xs[i + 1]!, zs[i + 1]!, cfg.crossing.carMargin)) return true;
    }
    return false;
  }

  return {
    mayStart(edge, world, surroundings) {
      const { crossing } = graph.edges[edge]!;
      if (!crossing) return true;
      if (isOccupied(edge, surroundings)) return false;
      if (crossing.junction >= 0) return world.signalState(crossing.junction, crossing.group) === 'red';
      return isClear(edge, surroundings);
    },
  };
}
