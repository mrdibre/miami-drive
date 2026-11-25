import type { TrafficKind } from './trafficGraph';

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
  };
  signals: {
    green: number;
    yellow: number;
    allRed: number;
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
  },
  signals: {
    green: 15,
    yellow: 3,
    allRed: 2,
  },
};
