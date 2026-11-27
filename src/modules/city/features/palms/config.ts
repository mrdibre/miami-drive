export type PalmSpecies = 'coconut' | 'royal';

export interface PalmVariant {
  species: PalmSpecies;
  height: number;
  crownshaft: number;
  lean: number;
  leanRecovery: number;
  wobble: number;
  baseRadius: number;
  topRadius: number;
  flare: number;
  bulge: number;
  fronds: number;
  frondLength: number;
  leafletLength: number;
}

export interface CrownShape {
  attachDrop: number;
  attachRadius: number;
  riseYoung: number;
  riseOld: number;
  droop: number;
  foldInner: number;
  foldOuter: number;
  roll: number;
  curl: number;
}

export interface TrunkLook {
  light: string;
  dark: string;
  dirt: string;
  crown: string;
  crownshaft: string;
  ringSpacing: number;
  ringDepth: number;
  fissureDepth: number;
  roughness: number;
  crownshaftRoughness: number;
}

export interface FrondLook {
  top: string;
  under: string;
  old: string;
  dry: string;
  rachis: string;
  leafletSpacing: number;
  leafletSlant: number;
  leafletWidth: number;
  raggedness: number;
  missingYoung: number;
  missingOld: number;
  dryTips: number;
  roughness: number;
}

export const PALM_VARIANTS: readonly PalmVariant[] = [
  { species: 'coconut', height: 8.5, crownshaft: 0, lean: 0.2, leanRecovery: 0.45, wobble: 0.02, baseRadius: 0.21, topRadius: 0.14, flare: 0.12, bulge: 0, fronds: 10, frondLength: 4.3, leafletLength: 0.85 },
  { species: 'coconut', height: 11, crownshaft: 0, lean: 0.12, leanRecovery: 0.35, wobble: 0.025, baseRadius: 0.22, topRadius: 0.14, flare: 0.12, bulge: 0, fronds: 11, frondLength: 4.7, leafletLength: 0.9 },
  { species: 'coconut', height: 6.8, crownshaft: 0, lean: 0.28, leanRecovery: 0.55, wobble: 0.015, baseRadius: 0.2, topRadius: 0.13, flare: 0.1, bulge: 0, fronds: 9, frondLength: 4, leafletLength: 0.8 },
  { species: 'royal', height: 13, crownshaft: 2.2, lean: 0.01, leanRecovery: 0, wobble: 0.004, baseRadius: 0.3, topRadius: 0.22, flare: 0.1, bulge: 0.06, fronds: 9, frondLength: 3.8, leafletLength: 0.75 },
  { species: 'royal', height: 10.5, crownshaft: 1.9, lean: 0.01, leanRecovery: 0, wobble: 0.004, baseRadius: 0.27, topRadius: 0.2, flare: 0.09, bulge: 0.05, fronds: 8, frondLength: 3.4, leafletLength: 0.7 },
];

export const CROWN_SHAPES: Record<PalmSpecies, CrownShape> = {
  coconut: { attachDrop: 0.25, attachRadius: 0.12, riseYoung: 1.2, riseOld: -0.25, droop: 1.3, foldInner: 0.35, foldOuter: 0.9, roll: 0.3, curl: 0.25 },
  royal: { attachDrop: 0, attachRadius: 0.1, riseYoung: 1.35, riseOld: 0.2, droop: 2.2, foldInner: 0.6, foldOuter: 1.2, roll: 0.2, curl: 0.15 },
};

export const TRUNK_LOOKS: Record<PalmSpecies, TrunkLook> = {
  coconut: {
    light: '#9c9384',
    dark: '#6e6456',
    dirt: '#585046',
    crown: '#6b5641',
    crownshaft: '#6b5641',
    ringSpacing: 0.11,
    ringDepth: 0.012,
    fissureDepth: 0.004,
    roughness: 0.9,
    crownshaftRoughness: 0.9,
  },
  royal: {
    light: '#c4bfb4',
    dark: '#a19c92',
    dirt: '#7d776c',
    crown: '#8f8a6e',
    crownshaft: '#5d7a37',
    ringSpacing: 0.26,
    ringDepth: 0.004,
    fissureDepth: 0.0015,
    roughness: 0.85,
    crownshaftRoughness: 0.6,
  },
};

export const FROND_LOOKS: Record<PalmSpecies, FrondLook> = {
  coconut: {
    top: '#6f8a2c',
    under: '#93a05a',
    old: '#a3913f',
    dry: '#7d6440',
    rachis: '#b3a05a',
    leafletSpacing: 0.075,
    leafletSlant: 0.7,
    leafletWidth: 0.32,
    raggedness: 0.25,
    missingYoung: 0.03,
    missingOld: 0.18,
    dryTips: 0.25,
    roughness: 0.6,
  },
  royal: {
    top: '#4a6a28',
    under: '#6d8148',
    old: '#8a8a3c',
    dry: '#6f5d3c',
    rachis: '#6f8240',
    leafletSpacing: 0.055,
    leafletSlant: 0.5,
    leafletWidth: 0.3,
    raggedness: 0.2,
    missingYoung: 0.02,
    missingOld: 0.1,
    dryTips: 0.1,
    roughness: 0.65,
  },
};

export const ROYAL_SHARE = 0.3;
export const SCALE_MIN = 0.85;
export const SCALE_MAX = 1.15;
export const MAX_TILT: Record<PalmSpecies, number> = { coconut: 0.07, royal: 0.02 };
export const CHUNK_SIZE = 800;

export const TRUNK_RADIAL_SEGMENTS = 8;
export const TRUNK_RINGS = 8;
export const CROWNSHAFT_RINGS = 3;
export const FLARE_HEIGHT = 0.5;
export const CROWNSHAFT_SWELL = 0.03;
export const CROWNSHAFT_TAPER = 0.75;
export const FROND_SECTIONS: readonly number[] = [0, 0.15, 0.4, 0.7, 1];
export const FROND_PETIOLE_WIDTH = 0.05;
export const FROND_LEAFLETS_START = 0.08;
export const FROND_FULL_WIDTH_AT = 0.4;
export const FROND_TIP_NARROWING = 0.7;
export const FROND_NORMAL_LIFT = 0.6;
export const RACHIS_BASE_HALF_WIDTH = 0.035;
export const RACHIS_TIP_HALF_WIDTH = 0.006;
export const LEAFLET_AA_FILL = 0.7;
export const LEAFLET_SHADE_NEAR_RACHIS = 0.7;
export const INSTANCE_TINT = 0.18;
export const GROOVE_DARKEN = 0.7;
export const FISSURE_DARKEN = 0.3;
export const DIRT_HEIGHT = 1.4;

export const WIND = {
  directionX: -0.94,
  directionZ: 0.34,
  gustWavenumber: 0.05,
  bendMean: 0.12,
  bendGust: 0.1,
  bendCross: 0.04,
  bendFrequency: 0.9,
  gustFrequency: 0.37,
  crossFrequency: 0.71,
  flutter: 0.16,
  flutterFrequency: 1.9,
  flutterAlongWind: 0.4,
};
