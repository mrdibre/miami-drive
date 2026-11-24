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

  const error = s.yawRate - reference;
  if (Math.abs(error) <= cfg.escThreshold) return none;

  const spinningAgainstSteer = Math.sign(s.yawRate) * Math.sign(reference) < 0;
  const oversteer = spinningAgainstSteer || Math.abs(s.yawRate) > Math.abs(reference);
  const left = error < 0;
  const wheel: WheelId = oversteer ? (left ? 'FL' : 'FR') : left ? 'RL' : 'RR';
  return { wheel, torque: Math.min(cfg.escMaxTorque, cfg.escGain * Math.abs(error)) };
}
