import type { CarConfig } from './carConfig';

export interface DrivetrainState {
  gear: number;
  rpm: number;
}

const REVERSE = -1;
const NEUTRAL = 0;
const STANDSTILL_WINDOW_MS = 1;

function curveTorque(rpm: number, curve: CarConfig['engine']['torqueCurve']): number {
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (rpm <= first[0]) return first[1];
  if (rpm >= last[0]) return last[1];
  for (let i = 1; i < curve.length; i++) {
    const [r1, t1] = curve[i];
    if (rpm <= r1) {
      const [r0, t0] = curve[i - 1];
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return last[1];
}

function gearRatio(gear: number, cfg: CarConfig['gearbox']): number {
  if (gear === NEUTRAL) return 0;
  if (gear === REVERSE) return cfg.reverse;
  return cfg.ratios[gear - 1];
}

export function engineTorque(rpm: number, throttle: number, cfg: CarConfig['engine']): number {
  const drive = rpm > cfg.redlineRpm ? 0 : curveTorque(rpm, cfg.torqueCurve) * throttle;
  const braking = -cfg.engineBrakeNm * (rpm / cfg.redlineRpm) * (1 - throttle);
  return drive + braking;
}

function wheelSideRpm(drivenWheelOmega: number, gear: number, cfg: CarConfig['gearbox']): number {
  return (Math.abs(drivenWheelOmega) * gearRatio(gear, cfg) * cfg.final * 60) / (2 * Math.PI);
}

export function clutchOpen(drivenWheelOmega: number, gear: number, throttle: number, cfg: CarConfig): boolean {
  return throttle === 0 && wheelSideRpm(drivenWheelOmega, gear, cfg.gearbox) < cfg.engine.clutchEngageRpm;
}

export function engineRpm(drivenWheelOmega: number, gear: number, throttle: number, cfg: CarConfig): number {
  const { idleRpm, redlineRpm, clutchEngageRpm } = cfg.engine;
  if (gear === NEUTRAL) return Math.max(idleRpm, idleRpm + throttle * (redlineRpm - idleRpm));
  const wheelRpm = wheelSideRpm(drivenWheelOmega, gear, cfg.gearbox);
  if (wheelRpm < clutchEngageRpm) {
    return Math.max(idleRpm, clutchEngageRpm * throttle + idleRpm * (1 - throttle));
  }
  return wheelRpm;
}

export function autoShift(state: DrivetrainState, cfg: CarConfig['gearbox']): number {
  const { gear, rpm } = state;
  if (gear < 1) return gear;
  if (rpm >= cfg.upshiftRpm && gear < cfg.ratios.length) return gear + 1;
  if (rpm <= cfg.downshiftRpm && gear > 1) return gear - 1;
  return gear;
}

export function resolvePedals(
  pedals: { throttle: number; brake: number },
  forwardSpeedMs: number,
  gear: number,
): { throttle: number; brake: number; gear: number } {
  let resolvedGear = gear;
  if (Math.abs(forwardSpeedMs) < STANDSTILL_WINDOW_MS) {
    if (pedals.brake > 0 && pedals.throttle === 0) resolvedGear = REVERSE;
    else if (pedals.throttle > 0 && pedals.brake === 0) resolvedGear = 1;
  }
  if (resolvedGear === REVERSE) {
    return { throttle: pedals.brake, brake: pedals.throttle, gear: resolvedGear };
  }
  return { throttle: pedals.throttle, brake: pedals.brake, gear: resolvedGear };
}

export function driveTorqueAtWheels(engineNm: number, gear: number, cfg: CarConfig['gearbox']): number {
  if (gear === NEUTRAL) return 0;
  const torque = engineNm * gearRatio(gear, cfg) * cfg.final * cfg.efficiency;
  return gear === REVERSE ? -torque : torque;
}

export function splitLsd(
  total: number,
  omegaLeft: number,
  omegaRight: number,
  cfg: CarConfig['differential'],
): { left: number; right: number } {
  const limit = Math.abs(total) * 0.5;
  const transfer = Math.max(-limit, Math.min(limit, cfg.lockCoeff * (omegaRight - omegaLeft)));
  return { left: total / 2 + transfer, right: total / 2 - transfer };
}
