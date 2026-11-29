export const SCALE_MIN = 0.85;
export const SCALE_MAX = 1.15;
export const MAX_TILT = 0.07;
// Palms nearer the camera than this draw their full model; the rest draw the decimated one.
export const NEAR_DISTANCE = 70;
// How far the camera moves before palms are re-sorted between the two levels.
export const RESORT_DISTANCE = 6;
export const LEAF_ALPHA_TEST = 0.5;
export const INSTANCE_TINT = 0.16;
// Leaves flutter more the further they reach from the trunk, up to this radius in metres.
export const CROWN_RADIUS = 3;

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
