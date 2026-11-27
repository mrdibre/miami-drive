import { Matrix4, type BufferGeometry } from 'three/webgpu';
import { propsConfig } from './config';
import { PartBuilder, revolve, type Finish, type ProfilePoint } from './partBuilder';

const BARREL_RADIUS = 0.1;

const LOWER_BODY: ProfilePoint[] = [
  { r: 0.085, y: -0.15 },
  { r: 0.085, y: 0, hard: true },
  { r: 0.15, y: 0, hard: true },
  { r: 0.15, y: 0.03, hard: true },
  { r: 0.13, y: 0.045, hard: true },
  { r: 0.106, y: 0.05, hard: true },
  { r: 0.098, y: 0.5 },
];

const BONNET: ProfilePoint[] = [
  { r: 0.09, y: 0.5 },
  { r: 0.125, y: 0.5, hard: true },
  { r: 0.125, y: 0.54, hard: true },
  { r: 0.113, y: 0.552, hard: true },
  { r: 0.108, y: 0.6 },
  { r: 0.09, y: 0.645 },
  { r: 0.062, y: 0.678 },
  { r: 0.04, y: 0.69, hard: true },
  { r: 0, y: 0.694 },
];

const OPERATING_NUT: ProfilePoint[] = [
  { r: 0.028, y: 0.68 },
  { r: 0.028, y: 0.735, hard: true },
  { r: 0.018, y: 0.745, hard: true },
  { r: 0, y: 0.745 },
];

const NOZZLE_BOSS: ProfilePoint[] = [
  { r: 0.06, y: -0.04 },
  { r: 0.06, y: 0.035, hard: true },
  { r: 0.072, y: 0.035, hard: true },
  { r: 0.072, y: 0.05 },
];

const NOZZLE_CAP: ProfilePoint[] = [
  { r: 0.068, y: 0.05 },
  { r: 0.068, y: 0.095, hard: true },
  { r: 0.058, y: 0.105, hard: true },
  { r: 0, y: 0.105 },
];

const CAP_NUT: ProfilePoint[] = [
  { r: 0.026, y: 0.1 },
  { r: 0.026, y: 0.128, hard: true },
  { r: 0, y: 0.128 },
];

function scaled(profile: readonly ProfilePoint[], scale: number): ProfilePoint[] {
  return profile.map((point) => ({ ...point, r: point.r * scale, y: BARREL_RADIUS + point.y * scale }));
}

export function createHydrantGeometry(): BufferGeometry {
  const cfg = propsConfig.hydrant;
  const { finish } = propsConfig;
  const paint: Finish = { color: cfg.bodyColor, roughness: finish.paintRoughness, metalness: 0, grain: 0 };
  const metal: Finish = { color: cfg.metalColor, roughness: finish.metalRoughness, metalness: 1, grain: 0 };
  const builder = new PartBuilder()
    .add(revolve(LOWER_BODY, cfg.bodyRadialSegments), paint)
    .add(revolve(BONNET, cfg.bodyRadialSegments), metal)
    .add(revolve(OPERATING_NUT, cfg.nutSides), metal);
  const nozzles = [
    { yaw: 0, height: cfg.pumperHeight, scale: 1 },
    { yaw: Math.PI / 2, height: cfg.hoseHeight, scale: cfg.hoseScale },
    { yaw: -Math.PI / 2, height: cfg.hoseHeight, scale: cfg.hoseScale },
  ];
  for (const nozzle of nozzles) {
    const matrix = new Matrix4()
      .makeTranslation(0, nozzle.height, 0)
      .multiply(new Matrix4().makeRotationY(nozzle.yaw))
      .multiply(new Matrix4().makeRotationX(Math.PI / 2));
    builder
      .add(revolve(scaled(NOZZLE_BOSS, nozzle.scale), cfg.nozzleRadialSegments), paint, matrix)
      .add(revolve(scaled(NOZZLE_CAP, nozzle.scale), cfg.nozzleRadialSegments), metal, matrix)
      .add(revolve(scaled(CAP_NUT, nozzle.scale), cfg.nutSides), metal, matrix);
  }
  return builder.build();
}
