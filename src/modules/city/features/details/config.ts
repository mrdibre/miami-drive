import { palette } from '../../../../shared/theme/palette';

export const detailsConfig = {
  widthStep: 0.5,
  wallEmbed: 0.03,
  bevel: 0.015,
  awning: {
    projection: 1.1,
    rise: 0.55,
    valanceDepth: 0.16,
    scallopDepth: 0.08,
    scallopSegments: 3,
    stripeWidth: 0.25,
    frameRadius: 0.015,
    frameSides: 6,
    colors: [palette.mint, palette.coral, palette.sunsetOrange, palette.blush, palette.violet],
  },
  balcony: {
    depth: 1.2,
    slabThickness: 0.18,
    railHeights: [0.35, 0.7, 1.05],
    railRadius: 0.02,
    topRailRadius: 0.028,
    railSides: 6,
    railInset: 0.06,
    postSize: 0.045,
    postSpacing: 1.5,
  },
  eyebrow: {
    depth: 0.5,
    thickness: 0.1,
    cornerRadius: 0.3,
    cornerSegments: 4,
  },
  fin: {
    height: 3.2,
    depth: 0.55,
    steps: [
      { width: 0.7, height: 0.45, depth: 0.75 },
      { width: 0.4, height: 0.35, depth: 0.5 },
    ],
    colors: [palette.mint, palette.coral, palette.sunsetOrange, palette.blush],
  },
  finish: {
    trimColor: palette.trimLight,
    metalColor: '#d3d6da',
    stripeColor: palette.cream,
    paintRoughness: 0.5,
    metalRoughness: 0.4,
    fabricRoughness: 0.9,
    weathering: 0.06,
    weatheringScale: 1.5,
  },
} as const;
