export interface PacejkaCurve {
  B: number;
  C: number;
  E: number;
}

export interface TireConfig {
  mu: number;
  nominalLoad: number;
  loadSensitivity: number;
  longitudinal: PacejkaCurve;
  lateral: PacejkaCurve;
  lowSpeed: number;
}

export function magicFormula(slip: number, c: PacejkaCurve): number {
  const bx = c.B * slip;
  return Math.sin(c.C * Math.atan(bx - c.E * (bx - Math.atan(bx))));
}

export function slipRatio(wheelSurfaceSpeed: number, groundSpeedLong: number, lowSpeed: number): number {
  return (wheelSurfaceSpeed - groundSpeedLong) / Math.max(Math.abs(groundSpeedLong), lowSpeed);
}

export function slipAngle(vLong: number, vLat: number, lowSpeed: number): number {
  return Math.atan2(vLat, Math.max(Math.abs(vLong), lowSpeed));
}

export function tireForces(
  s: { slipRatio: number; slipAngle: number; load: number },
  cfg: TireConfig,
): { fx: number; fy: number } {
  if (s.load <= 0) return { fx: 0, fy: 0 };

  const muEff = cfg.mu * (1 - cfg.loadSensitivity * (s.load / cfg.nominalLoad - 1));
  const fMax = Math.max(muEff, 0) * s.load;
  if (fMax === 0) return { fx: 0, fy: 0 };

  const fx0 = fMax * magicFormula(s.slipRatio, cfg.longitudinal);
  const fy0 = 0 - fMax * magicFormula(s.slipAngle, cfg.lateral);

  const usage = (fx0 / fMax) ** 2 + (fy0 / fMax) ** 2;
  const scale = usage > 1 ? 1 / Math.sqrt(usage) : 1;
  return { fx: fx0 * scale, fy: fy0 * scale };
}
