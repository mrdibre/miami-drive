export type LampId = 'headLeft' | 'headRight' | 'tailLeft' | 'tailRight';
export type DamagePhase = 'running' | 'burning' | 'wrecked';

export interface DamageState {
  condition: number;
  broken: Record<LampId, boolean>;
  toe: { left: number; right: number };
  phase: DamagePhase;
  burnSeconds: number;
  misfireSeconds: number;
}

export function createDamageState(): DamageState {
  return {
    condition: 1,
    broken: { headLeft: false, headRight: false, tailLeft: false, tailRight: false },
    toe: { left: 0, right: 0 },
    phase: 'running',
    burnSeconds: 0,
    misfireSeconds: 0,
  };
}

export function repairDamage(d: DamageState): void {
  d.condition = 1;
  d.broken.headLeft = false;
  d.broken.headRight = false;
  d.broken.tailLeft = false;
  d.broken.tailRight = false;
  d.toe.left = 0;
  d.toe.right = 0;
  d.phase = 'running';
  d.burnSeconds = 0;
  d.misfireSeconds = 0;
}

export function powerScale(d: DamageState, minPower: number): number {
  if (d.condition <= 0 || d.phase !== 'running') return 0;
  return minPower + (1 - minPower) * d.condition;
}
