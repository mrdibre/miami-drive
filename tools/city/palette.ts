import { palette } from '../../src/shared/theme/palette.ts';
import type { Color } from './geometry.ts';

function rgb(hex: string): Color {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => Math.round((channel / 255) * 1000) / 1000) as Color;
}

// The runtime tells ground surfaces apart by their baked vertex colour (`groundSurfaceOf`), so the build reads the
// same palette the game does rather than a copy that could drift.
export const cityPalette = {
  cream: rgb(palette.cream),
  blush: rgb(palette.blush),
  mint: rgb(palette.mint),
  coral: rgb(palette.coral),
  sunsetOrange: rgb(palette.sunsetOrange),
  violet: rgb(palette.violet),
  asphalt: rgb(palette.asphalt),
  sidewalk: rgb(palette.sidewalk),
  sand: rgb(palette.sand),
  grass: rgb(palette.grass),
  land: rgb(palette.land),
  glassTower: rgb(palette.glassTower),
  residential: rgb(palette.residential),
  roofLight: rgb(palette.roofLight),
  roofDark: rgb(palette.roofDark),
  paintWhite: rgb('#dedcd3'),
  paintYellow: rgb('#dca22a'),
};
