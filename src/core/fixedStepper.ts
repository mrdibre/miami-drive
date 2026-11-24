const EPSILON = 1e-9;

export interface StepResult {
  steps: number;
  alpha: number;
}

export function createFixedStepper(stepSeconds = 1 / 60, maxSteps = 5) {
  let accumulator = 0;

  function advance(dtSeconds: number): StepResult {
    accumulator += Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
    const steps = Math.floor(accumulator / stepSeconds + EPSILON);
    if (steps > maxSteps) {
      accumulator = 0;
      return { steps: maxSteps, alpha: 0 };
    }
    accumulator = Math.max(0, accumulator - steps * stepSeconds);
    return { steps, alpha: accumulator / stepSeconds };
  }

  return { advance };
}
