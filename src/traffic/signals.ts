import type { TrafficConfig } from './trafficConfig';
import type { TrafficGraph } from './trafficGraph';

export type SignalState = 'green' | 'yellow' | 'red';

export interface Signals {
  update(seconds: number): void;
  state(junction: number, group: 0 | 1): SignalState;
}

const HASH_SCALE = 2 ** 32;

function phaseFraction(junction: number): number {
  let h = Math.imul(junction ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / HASH_SCALE;
}

export function createSignals(graph: TrafficGraph, cfg: TrafficConfig): Signals {
  const offsets = graph.junctions.map((_, junction) => phaseFraction(junction));
  let elapsed = 0;

  return {
    update(seconds) {
      elapsed += seconds;
    },
    state(junction, group) {
      if (!graph.junctions[junction]!.signal) return 'green';
      const { green, yellow, allRed } = cfg.signals;
      const half = green + yellow + allRed;
      const cycle = 2 * half;
      const t = (((elapsed + offsets[junction]! * cycle - group * half) % cycle) + cycle) % cycle;
      if (t < green) return 'green';
      return t < green + yellow ? 'yellow' : 'red';
    },
  };
}
