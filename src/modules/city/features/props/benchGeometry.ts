import { Matrix4, Vector3, type BufferGeometry } from 'three/webgpu';
import { propsConfig } from './config';
import { chamferedBox } from '../../model/meshParts';
import { box, PartBuilder, type Finish } from './partBuilder';

const FOOT_DEPTH = 0.15;
const SEAT_FRONT = 0.2;
const FRAME_INSET = 0.12;
const MIDDLE_FRAME_MIN_LENGTH = 1.5;
const FRAME_BAR = 0.045;
const FRONT_LEG_Z = 0.15;
const REAR_LEG_Z = -0.22;
const RAIL_HEIGHT = 0.05;
const RAIL_DEPTH = 0.49;
const RAIL_Z = -0.025;
const BACK_BASE_Z = -0.21;
const BACK_LIFT = 0.06;
const BACK_UPRIGHT_LENGTH = 0.45;
const ARM_HEIGHT = 0.66;
const ARM_DEPTH = 0.5;
const ARM_WIDTH = 0.06;
const ARM_THICKNESS = 0.035;
const ARM_Z = -0.06;

const at = (x: number, y: number, z: number, tilt = 0) =>
  new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationX(tilt));

export function createBenchGeometry(): BufferGeometry {
  const cfg = propsConfig.bench;
  const { finish } = propsConfig;
  const wood: Finish = { color: cfg.woodColor, roughness: finish.woodRoughness, metalness: 0, grain: 1 };
  const metal: Finish = { color: cfg.frameColor, roughness: finish.metalRoughness, metalness: 1, grain: 0 };
  const builder = new PartBuilder();
  const tilt = (-cfg.backTiltDeg * Math.PI) / 180;
  const up = new Vector3(0, Math.cos(tilt), Math.sin(tilt));
  const facing = new Vector3(0, -Math.sin(tilt), Math.cos(tilt));
  const seatUnderside = cfg.seatHeight - cfg.slatThickness;

  for (let i = 0; i < cfg.seatSlats; i++) {
    const z = SEAT_FRONT - cfg.seatSlatDepth / 2 - i * (cfg.seatSlatDepth + cfg.slatGap);
    const slat = chamferedBox(cfg.length, cfg.slatThickness, cfg.seatSlatDepth, cfg.bevel);
    builder.add(slat, wood, at(0, cfg.seatHeight - cfg.slatThickness / 2, z));
  }

  const backBase = new Vector3(0, cfg.seatHeight + BACK_LIFT, BACK_BASE_Z);
  for (let j = 0; j < cfg.backSlats; j++) {
    const along = cfg.backSlatHeight / 2 + j * (cfg.backSlatHeight + cfg.slatGap * 2);
    const centre = backBase.clone().addScaledVector(up, along);
    const slat = chamferedBox(cfg.length, cfg.backSlatHeight, cfg.slatThickness, cfg.bevel);
    builder.add(slat, wood, at(0, centre.y, centre.z, tilt));
  }

  const half = cfg.length / 2 - FRAME_INSET;
  const frames = cfg.length > MIDDLE_FRAME_MIN_LENGTH ? [-half, 0, half] : [-half, half];
  const uprightBase = new Vector3(0, seatUnderside, BACK_BASE_Z).addScaledVector(facing, -(cfg.slatThickness / 2 + FRAME_BAR / 2));
  const upright = uprightBase.clone().addScaledVector(up, BACK_UPRIGHT_LENGTH / 2);
  for (const x of frames) {
    const end = x !== 0;
    const frontTop = end ? ARM_HEIGHT : seatUnderside;
    builder
      .add(box(FRAME_BAR, frontTop + FOOT_DEPTH, FRAME_BAR), metal, at(x, (frontTop - FOOT_DEPTH) / 2, FRONT_LEG_Z))
      .add(box(FRAME_BAR, seatUnderside + FOOT_DEPTH, FRAME_BAR), metal, at(x, (seatUnderside - FOOT_DEPTH) / 2, REAR_LEG_Z))
      .add(box(FRAME_BAR, RAIL_HEIGHT, RAIL_DEPTH), metal, at(x, seatUnderside - RAIL_HEIGHT / 2, RAIL_Z))
      .add(box(FRAME_BAR, BACK_UPRIGHT_LENGTH, FRAME_BAR), metal, at(x, upright.y, upright.z, tilt));
    if (end) builder.add(chamferedBox(ARM_WIDTH, ARM_THICKNESS, ARM_DEPTH, cfg.bevel), metal, at(x, ARM_HEIGHT + ARM_THICKNESS / 2, ARM_Z));
  }
  return builder.build();
}
