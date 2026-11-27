export interface HealthConfig {
  max: number;
  regenDelay: number;
  regenRate: number;
}

export interface Health {
  readonly value: number;
  readonly alive: boolean;
  hurt(amount: number): void;
  step(dt: number): void;
  refill(): void;
}

export interface ImpactCurve {
  minSpeed: number;
  lethalSpeed: number;
  exponent: number;
}

export function createHealth(cfg: HealthConfig): Health {
  let value = cfg.max;
  let sinceHurt = 0;
  return {
    get value() {
      return value;
    },
    get alive() {
      return value > 0;
    },
    hurt(amount) {
      if (value <= 0 || amount <= 0) return;
      value = Math.max(0, value - amount);
      sinceHurt = 0;
    },
    step(dt) {
      if (value <= 0 || value >= cfg.max) return;
      sinceHurt += dt;
      if (sinceHurt >= cfg.regenDelay) value = Math.min(cfg.max, value + cfg.regenRate * dt);
    },
    refill() {
      value = cfg.max;
      sinceHurt = 0;
    },
  };
}

export function impactDamage(speed: number, curve: ImpactCurve, max: number): number {
  if (speed <= curve.minSpeed) return 0;
  const t = Math.min(1, (speed - curve.minSpeed) / (curve.lethalSpeed - curve.minSpeed));
  return max * t ** curve.exponent;
}

export function blastDamage(distance: number, lethalRadius: number, harmRadius: number, max: number): number {
  if (distance <= lethalRadius) return max;
  if (distance >= harmRadius) return 0;
  return (max * (harmRadius - distance)) / (harmRadius - lethalRadius);
}
