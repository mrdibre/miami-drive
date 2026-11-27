export interface FireConfig {
  smokeBelow: number;
  burnSeconds: number;
  blastRadius: number;
  blastSpeed: number;
  blastLift: number;
  blastDamage: number;
  selfLift: number;
  peopleBlastSpeed: number;
  replaceWreckBeyond: number;
}

export const defaultFireConfig: FireConfig = {
  smokeBelow: 0.6,
  burnSeconds: 6,
  blastRadius: 10,
  blastSpeed: 9,
  blastLift: 3,
  blastDamage: 1.65,
  selfLift: 4,
  peopleBlastSpeed: 12,
  replaceWreckBeyond: 60,
};
