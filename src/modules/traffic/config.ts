import type { TrafficKind } from './model/trafficGraph';

export const MAX_TRAFFIC_CARS = 32;

export interface TrafficConfig {
  laneSpeed: Record<TrafficKind, number>;
  turn: {
    lateralAccel: number;
    horizon: number;
    window: number;
  };
  following: {
    timeHeadway: number;
    minGap: number;
    comfortDecel: number;
    maxAccel: number;
    accelExponent: number;
  };
  steering: {
    lookaheadBase: number;
    lookaheadPerSpeed: number;
    lookaheadMin: number;
    lookaheadMax: number;
  };
  pedals: {
    speedGain: number;
    referenceBand: number;
  };
  perception: {
    horizon: number;
    range: number;
    halfWidth: number;
    yellowDecel: number;
    reserveMargin: number;
    reservationTimeout: number;
    waitZone: number;
    headingRange: number;
    deadlockSeconds: number;
    deadlockGap: number;
    clearSpeed: number;
    leftYieldSeconds: number;
    waitPriority: number;
  };
  signals: {
    green: number;
    yellow: number;
    allRed: number;
  };
  ring: {
    spawnMin: number;
    spawnMax: number;
    hiddenBeyond: number;
    despawnHidden: number;
    despawnAlways: number;
    wreckHiddenBeyond: number;
    clearance: number;
  };
  recovery: {
    offLane: number;
    offHeading: number;
    seconds: number;
    standstillSeconds: number;
  };
}

export const defaultTrafficConfig: TrafficConfig = {
  laneSpeed: { major: 13.4, secondary: 12, local: 10 },
  turn: {
    lateralAccel: 2.5,
    horizon: 30,
    window: 8,
  },
  following: {
    timeHeadway: 1.5,
    minGap: 2.5,
    comfortDecel: 3,
    maxAccel: 2,
    accelExponent: 4,
  },
  steering: {
    lookaheadBase: 4,
    lookaheadPerSpeed: 0.6,
    lookaheadMin: 5,
    lookaheadMax: 15,
  },
  pedals: {
    speedGain: 0.5,
    referenceBand: 1.5,
  },
  perception: {
    horizon: 60,
    range: 40,
    halfWidth: 1.6,
    yellowDecel: 3,
    reserveMargin: 5,
    reservationTimeout: 20,
    waitZone: 5,
    headingRange: 10,
    deadlockSeconds: 1,
    deadlockGap: 1,
    clearSpeed: 3,
    leftYieldSeconds: 4,
    waitPriority: 3,
  },
  signals: {
    green: 15,
    yellow: 3,
    allRed: 2,
  },
  ring: {
    spawnMin: 80,
    spawnMax: 220,
    hiddenBeyond: 150,
    despawnHidden: 260,
    despawnAlways: 350,
    wreckHiddenBeyond: 60,
    clearance: 12,
  },
  recovery: {
    offLane: 3,
    offHeading: Math.PI / 4,
    seconds: 2,
    standstillSeconds: 60,
  },
};
