import type { Color } from './geometry.ts';

function rgb(hex: string): Color {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => Math.round((channel / 255) * 1000) / 1000) as Color;
}

export const cityPalette = {
  cream: rgb('#f4ece2'),
  blush: rgb('#f2c1b5'),
  mint: rgb('#8fd1cf'),
  coral: rgb('#e2557a'),
  sunsetOrange: rgb('#ff9f45'),
  violet: rgb('#5b2d78'),
  asphalt: rgb('#3a3d42'),
  sidewalk: rgb('#b9b2a7'),
  sand: rgb('#e8d6b0'),
  grass: rgb('#7fa66a'),
  land: rgb('#cfc6b6'),
  glassTower: rgb('#8fa3b3'),
  residential: rgb('#e7dcc8'),
  roofLight: rgb('#d9d2c5'),
  roofDark: rgb('#6b6a66'),
  paintWhite: rgb('#dedcd3'),
  paintYellow: rgb('#dca22a'),
};
