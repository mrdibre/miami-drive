import { palette } from '../../../../shared/theme/palette';
import { SIDEWALK_TOP } from '../../config';

export const propsConfig = {
  hydrant: {
    groundY: SIDEWALK_TOP,
    bodyColor: '#e8b62a',
    metalColor: '#c9ccd0',
    bodyRadialSegments: 12,
    nozzleRadialSegments: 8,
    nutSides: 5,
    pumperHeight: 0.38,
    hoseHeight: 0.42,
    hoseScale: 0.7,
  },
  bench: {
    groundY: 0,
    length: 1.8,
    woodColor: '#8a5d3b',
    frameColor: palette.asphalt,
    seatHeight: 0.45,
    seatSlats: 4,
    backSlats: 3,
    slatThickness: 0.035,
    seatSlatDepth: 0.085,
    backSlatHeight: 0.09,
    slatGap: 0.015,
    backTiltDeg: 16,
    bevel: 0.008,
  },
  finish: {
    paintRoughness: 0.5,
    metalRoughness: 0.4,
    woodRoughness: 0.7,
    woodGrain: 0.35,
    paintNoise: 0.05,
  },
} as const;
