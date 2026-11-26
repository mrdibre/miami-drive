import type RAPIER from '@dimforge/rapier3d-compat';
import GUI from 'lil-gui';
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
  type WebGPURenderer,
} from 'three/webgpu';
import type { GameClock } from '../shared/time/gameClock';
import { isEditableTarget } from '../shared/input/input';
import { defaultPlayerConfig, type PlayerConfig } from '../player/playerConfig';
import { palette } from '../shared/theme/palette';
import { defaultCarConfig, wheelGeometry } from '../vehicle/carConfig';
import type { Telemetry } from '../vehicle/telemetry';
import type { Vehicle } from '../vehicle/vehicle';
import type { PostProcessing } from '../render/postProcessing';
import { QUALITY_PRESETS, type QualityLevel } from '../render/quality';
import { MAX_TRAFFIC_CARS, type Traffic } from '../traffic/traffic';
import { defaultTrafficConfig, type TrafficConfig } from '../traffic/trafficConfig';
import type { TrafficGraph } from '../traffic/trafficGraph';
import { defaultBreakablesConfig, type BreakablesConfig } from '../world/breakablesConfig';
import type { Sky } from '../world/sky';

interface DebugPanelDeps {
  vehicle: Vehicle;
  drivenVehicle(): Vehicle;
  playerConfig: PlayerConfig;
  launchCarAtPlayer(): void;
  clock: GameClock;
  telemetry: Telemetry;
  renderer: WebGPURenderer;
  world: RAPIER.World;
  scene: Scene;
  sky: Sky;
  post: PostProcessing;
  water: { setReflections(enabled: boolean): void } | null;
  trafficGraph: TrafficGraph | null;
  traffic: Traffic | null;
  trafficConfig: TrafficConfig;
  breakablesConfig: BreakablesConfig;
  quality: QualityLevel;
  setQuality(level: QualityLevel): void;
}

type Tree = Record<string, unknown>;

const MIN_FACTOR = 0.25;
const MAX_FACTOR = 3;
const FRAME_SMOOTHING = 0.05;
const TOGGLE_CODE = 'Backquote';
const SHADOW_MAP_SIZES = [1024, 2048, 4096] as const;
const TRAFFIC_LINE_Y = 0.3;
const STOP_DOT_RADIUS = 0.6;
const STOP_DOT_HEIGHT = 0.2;
const QUALITY_OPTIONS = Object.fromEntries(
  Object.entries(QUALITY_PRESETS).map(([level, preset]) => [preset.label, level]),
) as Record<string, QualityLevel>;

// Colliders and meshes are built once from these values; physics reads them per step, so a live edit would desync the two.
const CAR_SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set([
  'chassis.halfExtents',
  'wheels.wheelbase',
  'wheels.track',
  'wheels.radius',
  'wheels.mountHeight',
]);
const PLAYER_SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set(['capsule']);
const NO_SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set();

const isTree = (value: unknown): value is Tree => typeof value === 'object' && value !== null && !Array.isArray(value);

function sliderRange(fallback: number) {
  const a = fallback * MIN_FACTOR;
  const b = fallback * MAX_FACTOR;
  if (fallback === 0) return { min: 0, max: 1, step: 0.01 };
  const step = 10 ** (Math.floor(Math.log10(Math.abs(fallback))) - 2);
  return { min: Math.min(a, b), max: Math.max(a, b), step };
}

function addFields(folder: GUI, target: Tree | unknown[], defaults: Tree | unknown[], path: string, sourceOnly: ReadonlySet<string>): void {
  const record = target as Record<string, unknown>;
  const fallbackRecord = defaults as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const value = record[key];
    const fallback = fallbackRecord[key];
    const childPath = path ? `${path}.${key}` : key;
    if (sourceOnly.has(childPath)) continue;
    if (typeof value === 'number' && typeof fallback === 'number') {
      const { min, max, step } = sliderRange(fallback);
      folder.add(record, key, min, max, step).name(key);
    } else if (typeof value === 'boolean') {
      folder.add(record, key).name(key);
    } else if (Array.isArray(value) && Array.isArray(fallback)) {
      addFields(folder.addFolder(key), value, fallback, childPath, sourceOnly);
    } else if (isTree(value) && isTree(fallback)) {
      addFields(folder.addFolder(key), value, fallback, childPath, sourceOnly);
    }
  }
}

function addSourceOnlyNote(folder: GUI, config: Tree, sourceOnly: ReadonlySet<string>, file: string): void {
  const note = folder.addFolder(`Edit in ${file}`).close();
  const show = (label: string, value: unknown) => {
    note.add({ value: JSON.stringify(value) }, 'value').name(label).disable();
  };
  for (const path of sourceOnly) {
    show(path, path.split('.').reduce<unknown>((node, part) => (node as Tree)[part], config));
  }
}

function createColliderWireframe(scene: Scene, world: RAPIER.World) {
  const material = new LineBasicMaterial({ color: palette.mint });
  let lines: LineSegments | null = null;

  const remove = () => {
    if (!lines) return;
    scene.remove(lines);
    lines.geometry.dispose();
    lines = null;
  };

  const refresh = () => {
    const { vertices } = world.debugRender();
    const current = lines?.geometry.getAttribute('position');
    if (lines && current && current.array.length === vertices.length) {
      (current.array as Float32Array).set(vertices);
      current.needsUpdate = true;
      return;
    }
    remove();
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
    lines = new LineSegments(geometry, material);
    lines.frustumCulled = false;
    scene.add(lines);
  };

  return { refresh, remove };
}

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

const smooth = (current: number, sample: number) =>
  current === 0 ? sample : current + (sample - current) * FRAME_SMOOTHING;

const formatOrDash = (value: number | null, digits: number, unit: string) =>
  value === null ? '-' : `${value.toFixed(digits)} ${unit}`;

export function createDebugPanel({ vehicle, drivenVehicle, playerConfig, launchCarAtPlayer, clock, telemetry, renderer, world, scene, sky, post, water, trafficGraph, traffic, trafficConfig, breakablesConfig, quality, setQuality }: DebugPanelDeps): {
  update(frameMs: number, gpuMs: number | null): void;
} {
  const gui = new GUI({ title: 'Debug (`)' }).hide();

  const time = gui.addFolder('Time');
  const hourProxy = {
    get hour() {
      return clock.hour;
    },
    set hour(value: number) {
      clock.setHour(value);
    },
  };
  time.add(hourProxy, 'hour', 0, 24, 0.01).name('Hour').listen();
  time.add(clock, 'timeScale', 0, 100, 0.1).name('Time scale');
  time.add(clock, 'dayOfYear', 1, 365, 1).name('Day of year').listen();
  const sunReadout = { elevation: '' };
  time.add(sunReadout, 'elevation').name('Sun elevation').disable().listen();

  const car = gui.addFolder('Car');
  const defaults = structuredClone(defaultCarConfig) as unknown as Tree;
  const { assists, ...tuning } = vehicle.cfg as unknown as Tree;
  const { assists: assistDefaults, ...tuningDefaults } = defaults;
  addFields(car, tuning, tuningDefaults, '', CAR_SOURCE_ONLY_PATHS);
  addSourceOnlyNote(car, vehicle.cfg as unknown as Tree, CAR_SOURCE_ONLY_PATHS, 'carConfig.ts');
  const { chassis } = vehicle.cfg;
  car.onChange(({ object }) => {
    if (object !== chassis && object !== chassis.inertia) return;
    vehicle.applyMassProperties();
    traffic?.applyMassProperties();
  });

  const assistsFolder = gui.addFolder('Assists');
  addFields(assistsFolder, assists as Tree, assistDefaults as Tree, 'assists', CAR_SOURCE_ONLY_PATHS);

  const playerFolder = gui.addFolder('Player').close();
  const playerTree = playerConfig as unknown as Tree;
  addFields(playerFolder, playerTree, structuredClone(defaultPlayerConfig) as unknown as Tree, '', PLAYER_SOURCE_ONLY_PATHS);
  addSourceOnlyNote(playerFolder, playerTree, PLAYER_SOURCE_ONLY_PATHS, 'playerConfig.ts');
  playerFolder.add({ launch: launchCarAtPlayer }, 'launch').name('Lançar carro no jogador');

  const breakablesFolder = gui.addFolder('Breakables').close();
  addFields(breakablesFolder, breakablesConfig as unknown as Tree, structuredClone(defaultBreakablesConfig) as unknown as Tree, '', NO_SOURCE_ONLY_PATHS);

  const telemetryFolder = gui.addFolder('Telemetry');
  const readout = { zeroTo100: '-', brake100To0: '-', peakLateralG: '0.00 g', rpm: '0', grounded: '-' };
  telemetryFolder.add(readout, 'zeroTo100').name('0-100 km/h').disable().listen();
  telemetryFolder.add(readout, 'brake100To0').name('100-0 km/h').disable().listen();
  telemetryFolder.add(readout, 'peakLateralG').name('Peak lateral').disable().listen();
  telemetryFolder.add(readout, 'rpm').name('Engine rpm').disable().listen();
  telemetryFolder.add(readout, 'grounded').name('Grounded wheels').disable().listen();
  telemetryFolder.add({ reset: () => telemetry.resetPeaks() }, 'reset').name('Reset');

  const renderFolder = gui.addFolder('Render');
  const stats = { fps: '0', frameMs: '0.0 ms', gpuMs: '-', drawCalls: '0' };
  renderFolder.add(stats, 'fps').name('FPS').disable().listen();
  renderFolder.add(stats, 'frameMs').name('Frame time').disable().listen();
  renderFolder.add(stats, 'gpuMs').name('GPU time').disable().listen();
  renderFolder.add(stats, 'drawCalls').name('Draw calls').disable().listen();
  const options = { quality, colliders: false, shadows: true, shadowMapSize: 2048, bloom: true, waterReflections: true };
  const trafficOptions = { lanes: false, cars: QUALITY_PRESETS[quality].trafficCars, active: '0', recyclable: '0' };
  const trafficFolder = trafficGraph ? gui.addFolder('Traffic') : null;
  const syncPreset = (level: QualityLevel) => {
    const preset = QUALITY_PRESETS[level];
    trafficOptions.cars = preset.trafficCars;
    for (const controller of trafficFolder?.controllers ?? []) controller.updateDisplay();
    options.shadowMapSize = preset.shadowMapSize;
    options.bloom = preset.bloom;
    options.waterReflections = preset.reflectionScale !== null;
  };
  syncPreset(quality);
  renderFolder
    .add(options, 'quality', QUALITY_OPTIONS)
    .name('Qualidade')
    .onChange((level: QualityLevel) => {
      setQuality(level);
      syncPreset(level);
      for (const controller of renderFolder.controllers) controller.updateDisplay();
    });
  renderFolder.add(options, 'shadows').name('Shadows').onChange((on: boolean) => sky.setShadows(on));
  renderFolder.add(options, 'bloom').name('Bloom').onChange((on: boolean) => post.setBloom(on));
  renderFolder
    .add(options, 'shadowMapSize', SHADOW_MAP_SIZES)
    .name('Shadow map')
    .onChange((size: (typeof SHADOW_MAP_SIZES)[number]) => sky.setShadowMapSize(size));
  if (water) {
    renderFolder.add(options, 'waterReflections').name('Water reflections').onChange((on: boolean) => water.setReflections(on));
  }
  const wireframe = createColliderWireframe(scene, world);
  renderFolder.add(options, 'colliders').name('Collider wireframe').onChange((on: boolean) => {
    if (!on) wireframe.remove();
  });

  if (trafficFolder && trafficGraph) {
    let overlay: Group | null = null;
    trafficFolder.add(trafficOptions, 'lanes').name('Traffic lanes').onChange((on: boolean) => {
      if (on && !overlay) {
        overlay = createTrafficOverlay(trafficGraph);
        scene.add(overlay);
      }
      if (overlay) overlay.visible = on;
    });
  }
  if (trafficFolder && traffic) {
    trafficFolder.add(trafficOptions, 'cars', 0, MAX_TRAFFIC_CARS, 1).name('Cars').onChange((count: number) => traffic.setTarget(count));
    trafficFolder.add(trafficOptions, 'active').name('Active').disable().listen();
    trafficFolder.add(trafficOptions, 'recyclable').name('Stuck or blocked').disable().listen();
    addFields(trafficFolder, trafficConfig as unknown as Tree, structuredClone(defaultTrafficConfig) as unknown as Tree, '', NO_SOURCE_ONLY_PATHS);
  }

  let visible = false;
  window.addEventListener('keydown', (event) => {
    if (event.code !== TOGGLE_CODE || event.repeat || isEditableTarget(event.target)) return;
    visible = !visible;
    gui.show(visible);
  });

  let smoothedFrameMs = 0;
  let smoothedGpuMs = 0;
  const wheelIds = wheelGeometry(vehicle.cfg.wheels).map((g) => g.id);

  return {
    update(frameMs, gpuMs) {
      smoothedFrameMs = smooth(smoothedFrameMs, frameMs);
      if (gpuMs !== null) smoothedGpuMs = smooth(smoothedGpuMs, gpuMs);
      stats.gpuMs = gpuMs === null ? '-' : `${smoothedGpuMs.toFixed(1)} ms`;
      stats.fps = smoothedFrameMs > 0 ? (1000 / smoothedFrameMs).toFixed(0) : '0';
      stats.frameMs = `${smoothedFrameMs.toFixed(1)} ms`;
      stats.drawCalls = String(renderer.info.render.drawCalls);
      sunReadout.elevation = `${sky.sunElevationDeg.toFixed(1)}°`;

      const { zeroTo100s, brake100To0m, peakLateralG } = telemetry.readout();
      readout.zeroTo100 = formatOrDash(zeroTo100s, 2, 's');
      readout.brake100To0 = formatOrDash(brake100To0m, 1, 'm');
      readout.peakLateralG = `${peakLateralG.toFixed(2)} g`;
      const driven = drivenVehicle();
      readout.rpm = driven.drivetrain.rpm.toFixed(0);
      readout.grounded = wheelIds.filter((_, i) => driven.wheels[i].grounded).join(' ') || '-';

      if (traffic) {
        trafficOptions.active = String(traffic.trafficCount);
        trafficOptions.recyclable = String(traffic.recyclableCount);
      }
      if (options.colliders) wireframe.refresh();
    },
  };
}
