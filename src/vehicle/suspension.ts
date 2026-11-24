export function springForce(
  compression: number,
  compressionVelocity: number,
  s: { stiffness: number; damping: number },
): number {
  return Math.max(0, s.stiffness * compression + s.damping * compressionVelocity);
}

export function antiRollForces(
  compLeft: number,
  compRight: number,
  stiffness: number,
): { left: number; right: number } {
  const transfer = stiffness * (compLeft - compRight);
  return { left: transfer, right: -transfer };
}

export function integrateWheelSpin(
  omega: number,
  w: { driveTorque: number; brakeTorque: number; tireFx: number; radius: number; inertia: number; dt: number },
): number {
  const netWithoutBrake = w.driveTorque - w.tireFx * w.radius;
  const unbraked = omega + (netWithoutBrake / w.inertia) * w.dt;
  const braked = omega + ((netWithoutBrake - w.brakeTorque * Math.sign(omega)) / w.inertia) * w.dt;
  return unbraked * braked < 0 ? 0 : braked;
}
