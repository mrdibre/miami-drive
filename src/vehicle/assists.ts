import type { CarConfig, WheelId } from './carConfig';

const GRAVITY = 9.81;
const ESC_MIN_SPEED = 5;

export function absBrakeTorque(brakeTorque: number, slipRatio: number, cfg: CarConfig['assists']): number {
  if (cfg.abs && slipRatio < -cfg.absSlip) return brakeTorque * cfg.absRelease;
  return brakeTorque;
}

export function tractionControlFactor(drivenSlipRatio: number, cfg: CarConfig['assists']): number {
  if (!cfg.tc || drivenSlipRatio <= cfg.tcSlip) return 1;
  return Math.min(1, Math.max(0.2, 1 - (drivenSlipRatio - cfg.tcSlip) * 5));
}

export interface StabilityState {
  speedMs: number;
  steerAngle: number;
  yawRate: number;
  wheelbase: number;
  mu: number;
}

export function stabilityBrake(
  s: StabilityState,
  cfg: CarConfig['assists'],
): { wheel: WheelId | null; torque: number } {
  const none = { wheel: null, torque: 0 };
  if (!cfg.esc || s.speedMs < ESC_MIN_SPEED) return none;

  const v = s.speedMs;
  const raw = (v * s.steerAngle) / (s.wheelbase * (1 + cfg.understeerGradient * v * v));
  const cap = (s.mu * GRAVITY) / v;
  const reference = Math.sign(raw) * Math.min(Math.abs(raw), cap);

  const excess = Math.abs(s.yawRate) - Math.abs(reference);
  const turn = reference !== 0 ? Math.sign(reference) : Math.sign(s.yawRate);
  if (turn === 0) return none;

  const turningLeft = turn > 0;
  const torque = Math.min(cfg.escMaxTorque, cfg.escGain * Math.abs(excess));
  if (excess > cfg.escThreshold) return { wheel: turningLeft ? 'FR' : 'FL', torque };
  if (-excess > cfg.escThreshold) return { wheel: turningLeft ? 'RL' : 'RR', torque };
  return none;
}
