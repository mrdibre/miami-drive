import type GUI from 'lil-gui';
import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  MeshBasicMaterial,
  type Scene,
} from 'three/webgpu';
import { addConfigFields } from '../../../../shared/debug/configFields';
import { palette } from '../../../../shared/theme/palette';
import { defaultTrafficConfig, MAX_TRAFFIC_CARS } from '../../config';
import type { TrafficGraph } from '../../model/trafficGraph';

const TRAFFIC_LINE_Y = 0.3;
const STOP_DOT_RADIUS = 0.6;
const STOP_DOT_HEIGHT = 0.2;

function createTrafficOverlay(graph: TrafficGraph): Group {
  const positions: number[] = [];
  const colors: number[] = [];
  const lane = new Color(palette.cream);
  const connector = new Color(palette.violet);
  const stops: { x: number; z: number }[][] = [[], []];
  for (const segment of graph.segments) {
    const tint = segment.junction < 0 ? lane : connector;
    for (let i = 0; i < segment.xs.length - 1; i++) {
      positions.push(segment.xs[i]!, TRAFFIC_LINE_Y, segment.zs[i]!, segment.xs[i + 1]!, TRAFFIC_LINE_Y, segment.zs[i + 1]!);
      colors.push(tint.r, tint.g, tint.b, tint.r, tint.g, tint.b);
    }
    if (segment.endJunction >= 0 && graph.junctions[segment.endJunction]!.signal) {
      const last = segment.xs.length - 1;
      stops[segment.group]!.push({ x: segment.xs[last]!, z: segment.zs[last]! });
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const lines = new LineSegments(geometry, new LineBasicMaterial({ vertexColors: true }));
  lines.frustumCulled = false;
  const overlay = new Group();
  overlay.add(lines);
  const dot = new CylinderGeometry(STOP_DOT_RADIUS, STOP_DOT_RADIUS, STOP_DOT_HEIGHT);
  const matrix = new Matrix4();
  [palette.signalGreen, palette.signalRed].forEach((tint, group) => {
    const points = stops[group]!;
    if (points.length === 0) return;
    const dots = new InstancedMesh(dot, new MeshBasicMaterial({ color: tint }), points.length);
    points.forEach((p, i) => dots.setMatrixAt(i, matrix.makeTranslation(p.x, TRAFFIC_LINE_Y, p.z)));
    dots.frustumCulled = false;
    overlay.add(dots);
  });
  return overlay;
}

export function addDebugControls(
  gui: GUI,
  { scene, graph, traffic, cars }: { scene: Scene; graph: TrafficGraph | null; traffic: { setTarget(count: number): void; readonly trafficCount: number; readonly recyclableCount: number } | null; cars: number },
): { showCars(count: number): void; update(): void } | null {
  if (!graph) return null;
  const folder = gui.addFolder('Traffic');
  const options = { lanes: false, cars, active: '0', recyclable: '0' };

  let overlay: Group | null = null;
  folder.add(options, 'lanes').name('Traffic lanes').onChange((on: boolean) => {
    if (on && !overlay) {
      overlay = createTrafficOverlay(graph);
      scene.add(overlay);
    }
    if (overlay) overlay.visible = on;
  });
  if (traffic) {
    folder.add(options, 'cars', 0, MAX_TRAFFIC_CARS, 1).name('Cars').onChange((count: number) => traffic.setTarget(count));
    folder.add(options, 'active').name('Active').disable().listen();
    folder.add(options, 'recyclable').name('Stuck or blocked').disable().listen();
    addConfigFields(folder, defaultTrafficConfig, structuredClone(defaultTrafficConfig));
  }

  return {
    showCars(count) {
      options.cars = count;
      for (const controller of folder.controllers) controller.updateDisplay();
    },
    update() {
      if (!traffic) return;
      options.active = String(traffic.trafficCount);
      options.recyclable = String(traffic.recyclableCount);
    },
  };
}
