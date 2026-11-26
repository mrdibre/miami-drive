import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, SphereGeometry } from 'three/webgpu';
import { palette } from '../../../../shared/theme/palette';
import type { SignalState, Signals } from '../../model/types';
import type { LanePose, TrafficGraph } from '../../model/trafficGraph';

const HEAD_RADIUS = 0.35;
const HEAD_HEIGHT = 4;
const ROAD_EDGE_OFFSET = 3.5;
const STATES: readonly SignalState[] = ['green', 'yellow', 'red'];

export interface SignalView {
  mesh: InstancedMesh;
  update(): void;
}

export function createSignalView(graph: TrafficGraph, signals: Signals): SignalView {
  const stops: { junction: number; group: 0 | 1; x: number; z: number }[] = [];
  const pose: LanePose = { x: 0, z: 0, yaw: 0 };
  graph.segments.forEach((segment, index) => {
    if (segment.endJunction < 0 || !graph.junctions[segment.endJunction]!.signal) return;
    graph.sample(index, segment.length, pose);
    stops.push({
      junction: segment.endJunction,
      group: segment.group,
      x: pose.x + Math.cos(pose.yaw) * ROAD_EDGE_OFFSET,
      z: pose.z - Math.sin(pose.yaw) * ROAD_EDGE_OFFSET,
    });
  });

  const mesh = new InstancedMesh(new SphereGeometry(HEAD_RADIUS, 12, 8), new MeshBasicMaterial(), stops.length);
  mesh.frustumCulled = false;
  const tints = [new Color(palette.signalGreen), new Color(palette.signalYellow), new Color(palette.signalRed)];
  const shown = new Int8Array(stops.length).fill(-1);
  const matrix = new Matrix4();
  stops.forEach((stop, i) => mesh.setMatrixAt(i, matrix.makeTranslation(stop.x, HEAD_HEIGHT, stop.z)));

  function update(): void {
    let changed = false;
    for (let i = 0; i < stops.length; i++) {
      const stop = stops[i]!;
      const state = STATES.indexOf(signals.state(stop.junction, stop.group));
      if (shown[i] === state) continue;
      shown[i] = state;
      mesh.setColorAt(i, tints[state]!);
      changed = true;
    }
    if (changed && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  update();

  return { mesh, update };
}
