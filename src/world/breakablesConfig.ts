export interface BreakablesConfig {
  lamps: {
    breakSpeed: number;
    mass: number;
    tipSpeedFactor: number;
    tipOutwardDeg: number;
    friction: number;
    angularDamping: number;
    restoreDistance: number;
  };
}

export const defaultBreakablesConfig: BreakablesConfig = {
  lamps: {
    breakSpeed: 4,
    mass: 120,
    tipSpeedFactor: 2.5,
    tipOutwardDeg: 50,
    friction: 0.6,
    angularDamping: 2,
    restoreDistance: 300,
  },
};
