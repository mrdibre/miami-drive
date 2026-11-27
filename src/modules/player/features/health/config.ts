import type { HealthConfig, ImpactCurve } from '../../../../shared/health/health';

export interface PlayerHealthConfig {
  health: HealthConfig;
  carHit: ImpactCurve;
  blast: {
    lethalRadius: number;
    harmRadius: number;
  };
  crash: ImpactCurve;
}

export const defaultPlayerHealthConfig: PlayerHealthConfig = {
  health: {
    max: 100,
    regenDelay: 8,
    regenRate: 5,
  },
  carHit: {
    minSpeed: 2.5,
    lethalSpeed: 16.7,
    exponent: 0.8,
  },
  blast: {
    lethalRadius: 3,
    harmRadius: 7,
  },
  crash: {
    minSpeed: 10,
    lethalSpeed: 40,
    exponent: 1,
  },
};
