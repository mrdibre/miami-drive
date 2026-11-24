import type { CarConfig } from './carConfig';

export function maxSteerAngle(speedMs: number, cfg: CarConfig['steering']): number {
  const maxAngle = (cfg.maxAngleDeg * Math.PI) / 180;
  return maxAngle / (1 + Math.abs(speedMs) / cfg.speedFalloff);
}

export function smoothSteer(current: number, target: number, dt: number, cfg: CarConfig['steering']): number {
  const returning = target === 0 || Math.sign(target) !== Math.sign(current);
  const rate = returning && current !== 0 ? cfg.rateOut : cfg.rateIn;
  const step = rate * dt;
  const delta = target - current;
  return Math.abs(delta) <= step ? target : current + Math.sign(delta) * step;
}
