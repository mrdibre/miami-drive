import type { TireConfig } from './model/tire';

export type WheelId = 'FL' | 'FR' | 'RL' | 'RR';

export interface WheelGeometry {
  id: WheelId;
  x: number;
  z: number;
  steered: boolean;
  driven: boolean;
}

export interface CarConfig {
  chassis: {
    mass: number;
    halfExtents: { x: number; y: number; z: number };
    centerOfMassHeight: number;
    inertia: { x: number; y: number; z: number };
  };
  wheels: {
    wheelbase: number;
    track: number;
    radius: number;
    inertia: number;
    mountHeight: number;
  };
  suspension: {
    restLength: number;
    travel: number;
    stiffness: { front: number; rear: number };
    damping: { front: number; rear: number };
    antiRoll: { front: number; rear: number };
  };
  tire: TireConfig;
  steering: {
    maxAngleDeg: number;
    speedFalloff: number;
    rateIn: number;
    rateOut: number;
  };
  engine: {
    idleRpm: number;
    redlineRpm: number;
    torqueCurve: ReadonlyArray<readonly [rpm: number, torqueNm: number]>;
    engineBrakeNm: number;
    clutchEngageRpm: number;
  };
  gearbox: {
    ratios: readonly number[];
    reverse: number;
    final: number;
    efficiency: number;
    upshiftRpm: number;
    downshiftRpm: number;
    standstillShiftDelay: number;
  };
  differential: {
    lockCoeff: number;
  };
  brakes: {
    maxTorque: { front: number; rear: number };
    handbrakeTorque: number;
  };
  resistance: {
    rollingCoeff: number;
    dragArea: number;
    airDensity: number;
  };
  assists: {
    abs: boolean;
    tc: boolean;
    esc: boolean;
    absSlip: number;
    absRelease: number;
    tcSlip: number;
    understeerGradient: number;
    escThreshold: number;
    escGain: number;
    escMaxTorque: number;
  };
  water: {
    buoyancyRatio: number;
    floatSeconds: number;
    sinkSeconds: number;
    floodedBuoyancy: number;
    linearDrag: number;
    angularDrag: number;
  };
  damage: {
    minPower: number;
    misfireBelow: number;
    misfireSeconds: number;
    misfireGap: { min: number; max: number };
  };
}

const mass = 1400;
const halfExtents = { x: 0.95, y: 0.4, z: 2.35 };

function boxInertia(m: number, h: { x: number; y: number; z: number }) {
  const w = 2 * h.x;
  const hh = 2 * h.y;
  const l = 2 * h.z;
  return {
    x: (m / 12) * (hh * hh + l * l),
    y: (m / 12) * (w * w + l * l),
    z: (m / 12) * (w * w + hh * hh),
  };
}

export const defaultCarConfig: CarConfig = {
  chassis: {
    mass,
    halfExtents,
    centerOfMassHeight: 0.45,
    inertia: boxInertia(mass, halfExtents),
  },
  wheels: {
    wheelbase: 2.6,
    track: 1.6,
    radius: 0.34,
    inertia: 1.2,
    mountHeight: 0,
  },
  suspension: {
    restLength: 0.35,
    travel: 0.2,
    stiffness: { front: 45000, rear: 50000 },
    damping: { front: 4500, rear: 4800 },
    antiRoll: { front: 12000, rear: 8000 },
  },
  tire: {
    mu: 1.15,
    nominalLoad: 3500,
    loadSensitivity: 0.1,
    longitudinal: { B: 15, C: 1.5, E: 0.3 },
    lateral: { B: 16, C: 1.4, E: -0.5 },
    lowSpeed: 3,
  },
  steering: {
    maxAngleDeg: 32,
    speedFalloff: 16,
    rateIn: 2.5,
    rateOut: 4,
  },
  engine: {
    idleRpm: 900,
    redlineRpm: 7000,
    torqueCurve: [
      [900, 220],
      [2000, 320],
      [4500, 400],
      [6000, 370],
      [7000, 320],
    ],
    engineBrakeNm: 180,
    clutchEngageRpm: 2000,
  },
  gearbox: {
    ratios: [3.6, 2.2, 1.5, 1.15, 0.92, 0.75],
    reverse: 3.3,
    final: 3.7,
    efficiency: 0.85,
    upshiftRpm: 6500,
    downshiftRpm: 2500,
    standstillShiftDelay: 0.4,
  },
  differential: {
    lockCoeff: 80,
  },
  brakes: {
    maxTorque: { front: 3000, rear: 2000 },
    handbrakeTorque: 2500,
  },
  resistance: {
    rollingCoeff: 0.015,
    dragArea: 0.65,
    airDensity: 1.2,
  },
  assists: {
    abs: true,
    tc: true,
    esc: true,
    absSlip: 0.12,
    absRelease: 0.3,
    tcSlip: 0.05,
    understeerGradient: 0.0025,
    escThreshold: 0.15,
    escGain: 4000,
    escMaxTorque: 1500,
  },
  water: {
    buoyancyRatio: 2,
    floatSeconds: 3,
    sinkSeconds: 8,
    floodedBuoyancy: 0.25,
    linearDrag: 8000,
    angularDrag: 4000,
  },
  damage: {
    minPower: 0.4,
    misfireBelow: 0.3,
    misfireSeconds: 0.15,
    misfireGap: { min: 1, max: 3 },
  },
};

export function wheelGeometry(cfg: CarConfig['wheels']): readonly [WheelGeometry, WheelGeometry, WheelGeometry, WheelGeometry] {
  const halfBase = cfg.wheelbase / 2;
  const halfTrack = cfg.track / 2;
  return [
    { id: 'FL', x: -halfTrack, z: -halfBase, steered: true, driven: false },
    { id: 'FR', x: halfTrack, z: -halfBase, steered: true, driven: false },
    { id: 'RL', x: -halfTrack, z: halfBase, steered: false, driven: true },
    { id: 'RR', x: halfTrack, z: halfBase, steered: false, driven: true },
  ];
}
