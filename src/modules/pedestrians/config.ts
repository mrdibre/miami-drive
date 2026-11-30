import type { ImpactCurve } from '../../shared/health/health';

export const MAX_PEDESTRIANS = 40;

export interface PedestrianConfig {
  capsule: {
    radius: number;
    halfHeight: number;
  };
  walkSpeed: [number, number];
  turnRate: number;
  ground: {
    probeSpacing: number;
    climbRate: number;
  };
  ring: {
    spawnMin: number;
    spawnMax: number;
    despawnHidden: number;
    despawnAlways: number;
  };
  crossing: {
    clearRadius: number;
    approachSpeed: number;
    nearRadius: number;
    carMargin: number;
    maxWait: number;
  };
  flee: {
    seconds: number;
    speed: number;
    spread: number;
    threatRange: number;
    threatRadius: number;
    closingSpeed: number;
    lineMargin: number;
    sidewalkRange: number;
    sidewalkMargin: number;
  };
  blocked: {
    gap: number;
    turnBackSeconds: number;
  };
  knockdown: {
    minRelativeSpeed: number;
    carVelocityScale: number;
    sideSpeed: number;
    liftSpeed: number;
    gravity: number;
    downSeconds: number;
    riseSeconds: number;
    returnRadius: number;
  };
  carjack: {
    returnRadius: number;
  };
  health: {
    max: number;
    curve: ImpactCurve;
    lethalRadius: number;
    harmRadius: number;
  };
}

export const defaultPedestrianConfig: PedestrianConfig = {
  capsule: {
    radius: 0.3,
    halfHeight: 0.55,
  },
  walkSpeed: [1.2, 1.6],
  turnRate: 8,
  ground: {
    probeSpacing: 0.25,
    climbRate: 0.8,
  },
  ring: {
    spawnMin: 40,
    spawnMax: 120,
    despawnHidden: 150,
    despawnAlways: 220,
  },
  crossing: {
    clearRadius: 25,
    approachSpeed: 1,
    nearRadius: 6,
    carMargin: 0.5,
    maxWait: 40,
  },
  flee: {
    seconds: 4,
    speed: 4.5,
    spread: 12,
    threatRange: 15,
    threatRadius: 15,
    closingSpeed: 8,
    lineMargin: 0.3,
    sidewalkRange: 10,
    sidewalkMargin: 1,
  },
  blocked: {
    gap: 0.8,
    turnBackSeconds: 3,
  },
  knockdown: {
    minRelativeSpeed: 2.5,
    carVelocityScale: 1.1,
    sideSpeed: 2,
    liftSpeed: 3,
    gravity: 9.81,
    downSeconds: 3,
    riseSeconds: 3,
    returnRadius: 15,
  },
  carjack: {
    returnRadius: 15,
  },
  health: {
    max: 100,
    curve: { minSpeed: 2.5, lethalSpeed: 15.5, exponent: 0.8 },
    lethalRadius: 3,
    harmRadius: 7,
  },
};
