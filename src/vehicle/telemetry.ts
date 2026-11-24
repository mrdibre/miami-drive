const GRAVITY = 9.81;
const HUNDRED_KMH_MS = 100 / 3.6;
const ARM_SPEED = 0.5;
const STOPPED_SPEED = 0.3;
const SUSTAIN_SECONDS = 0.5;
const SUSTAIN_TOLERANCE = 1e-6;

export interface TelemetrySample {
  speedMs: number;
  lateralAccel: number;
  throttle: number;
  brake: number;
  dt: number;
}

export interface TelemetryReadout {
  zeroTo100s: number | null;
  brake100To0m: number | null;
  peakLateralG: number;
}

export interface Telemetry {
  update(sample: TelemetrySample): void;
  readout(): TelemetryReadout;
  resetPeaks(): void;
  abortRuns(): void;
}

export function createTelemetry(): Telemetry {
  let zeroTo100s: number | null = null;
  let brake100To0m: number | null = null;
  let peakLateralG = 0;

  let accelArmed = false;
  let accelTimer: number | null = null;

  let brakeRunning = false;
  let brakePrimed = false;
  let brakeDistance = 0;
  let previousSpeed: number | null = null;

  let lateralWindow: { g: number; dt: number }[] = [];
  let windowSeconds = 0;

  function updateAcceleration({ speedMs, throttle, dt }: TelemetrySample) {
    if (accelTimer === null) {
      if (speedMs < ARM_SPEED) accelArmed = true;
      if (accelArmed && throttle > 0) accelTimer = 0;
      return;
    }
    if (throttle === 0) {
      accelTimer = null;
      accelArmed = false;
      return;
    }
    accelTimer += dt;
    if (speedMs >= HUNDRED_KMH_MS) {
      zeroTo100s = accelTimer;
      accelTimer = null;
      accelArmed = false;
    }
  }

  function updateBraking({ speedMs, brake, dt }: TelemetrySample) {
    const previous = previousSpeed ?? speedMs;
    previousSpeed = speedMs;
    if (brake === 0) {
      brakePrimed = false;
      brakeRunning = false;
      return;
    }
    if (!brakeRunning) {
      if (speedMs >= HUNDRED_KMH_MS) brakePrimed = true;
      if (!brakePrimed || speedMs > HUNDRED_KMH_MS) return;
      brakeRunning = true;
      const fallingThrough = previous >= HUNDRED_KMH_MS && previous > speedMs;
      const afterCrossing = fallingThrough ? (dt * (HUNDRED_KMH_MS - speedMs)) / (previous - speedMs) : 0;
      brakeDistance = ((HUNDRED_KMH_MS + speedMs) / 2) * afterCrossing;
      return;
    }
    brakeDistance += ((previous + speedMs) / 2) * dt;
    if (speedMs < STOPPED_SPEED) {
      brake100To0m = brakeDistance;
      brakeRunning = false;
      brakePrimed = false;
    }
  }

  function updateLateral({ lateralAccel, dt }: TelemetrySample) {
    lateralWindow.push({ g: Math.abs(lateralAccel) / GRAVITY, dt });
    windowSeconds += dt;
    while (lateralWindow.length > 1 && windowSeconds - lateralWindow[0].dt >= SUSTAIN_SECONDS - SUSTAIN_TOLERANCE) {
      windowSeconds -= lateralWindow[0].dt;
      lateralWindow.shift();
    }
    if (windowSeconds < SUSTAIN_SECONDS - SUSTAIN_TOLERANCE) return;
    peakLateralG = Math.max(peakLateralG, Math.min(...lateralWindow.map((s) => s.g)));
  }

  return {
    update(sample) {
      updateAcceleration(sample);
      updateBraking(sample);
      updateLateral(sample);
    },
    abortRuns() {
      accelTimer = null;
      accelArmed = false;
      brakeRunning = false;
      brakePrimed = false;
      previousSpeed = null;
    },
    readout: () => ({ zeroTo100s, brake100To0m, peakLateralG }),
    resetPeaks() {
      zeroTo100s = null;
      brake100To0m = null;
      peakLateralG = 0;
      lateralWindow = [];
      windowSeconds = 0;
    },
  };
}
