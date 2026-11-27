export interface DamageConfig {
  minDeltaV: number;
  damagePerDeltaV: number;
  landingWeight: number;
  ownAccel: number;
  contactForceThreshold: number;
  lampBreakDeltaV: number;
  endZoneDepth: number;
  centreHalfWidth: number;
  wheelZoneRadius: number;
  toePerDeltaV: number;
  maxToe: number;
  lampPostHit: number;
}

export const defaultDamageConfig: DamageConfig = {
  minDeltaV: 4.2,
  damagePerDeltaV: 0.037,
  landingWeight: 0.5,
  ownAccel: 15,
  contactForceThreshold: 50000,
  lampBreakDeltaV: 6,
  endZoneDepth: 0.5,
  centreHalfWidth: 0.3,
  wheelZoneRadius: 1,
  toePerDeltaV: 0.004,
  maxToe: 0.06,
  lampPostHit: 0.03,
};
