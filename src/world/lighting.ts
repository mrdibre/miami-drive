import { Color } from 'three/webgpu';
import { palette } from '../theme/palette';

export interface LightingState {
  sunColor: string;
  sunIntensity: number;
  moonIntensity: number;
  skyColor: string;
  groundColor: string;
  ambientIntensity: number;
  fogColor: string;
  fogDensity: number;
  exposure: number;
  bloomStrength: number;
  turbidity: number;
  rayleigh: number;
  grade: { neutral: number; cinematic: number; night: number };
  nightFactor: number;
}

interface Keyframe {
  elevationDeg: number;
  sunColor: string;
  sunIntensity: number;
  moonIntensity: number;
  skyColor: string;
  groundColor: string;
  ambientIntensity: number;
  fogColor: string;
  fogDensity: number;
  exposure: number;
  bloomStrength: number;
  turbidity: number;
  rayleigh: number;
}

const KEYFRAMES: readonly Keyframe[] = [
  { elevationDeg: -18, sunColor: palette.sunHorizon, sunIntensity: 0, moonIntensity: 0.25, skyColor: palette.nightZenithSky, groundColor: palette.nightGround, ambientIntensity: 0.35, fogColor: palette.nightFog, fogDensity: 0.0018, exposure: 1.8, bloomStrength: 0.8, turbidity: 6, rayleigh: 2.5 },
  { elevationDeg: -6, sunColor: palette.sunHorizon, sunIntensity: 0, moonIntensity: 0.25, skyColor: palette.nightZenithSky, groundColor: palette.nightGround, ambientIntensity: 0.4, fogColor: palette.duskFog, fogDensity: 0.0018, exposure: 1.7, bloomStrength: 0.8, turbidity: 6, rayleigh: 2.5 },
  { elevationDeg: -3, sunColor: palette.sunHorizon, sunIntensity: 0, moonIntensity: 0, skyColor: palette.violet, groundColor: palette.twilightGround, ambientIntensity: 0.5, fogColor: palette.twilightFog, fogDensity: 0.002, exposure: 1.5, bloomStrength: 0.7, turbidity: 6, rayleigh: 2.5 },
  { elevationDeg: 0, sunColor: palette.sunHorizon, sunIntensity: 0.6, moonIntensity: 0, skyColor: palette.coral, groundColor: palette.horizonGround, ambientIntensity: 0.8, fogColor: palette.horizonFog, fogDensity: 0.002, exposure: 1.25, bloomStrength: 0.55, turbidity: 6, rayleigh: 2.5 },
  { elevationDeg: 6, sunColor: palette.sunLow, sunIntensity: 1.6, moonIntensity: 0, skyColor: palette.lowSky, groundColor: palette.lowSkyGround, ambientIntensity: 1.0, fogColor: palette.blush, fogDensity: 0.0016, exposure: 1.1, bloomStrength: 0.4, turbidity: 4, rayleigh: 1.8 },
  { elevationDeg: 15, sunColor: palette.sunHigh, sunIntensity: 2.6, moonIntensity: 0, skyColor: palette.midSky, groundColor: palette.midSkyGround, ambientIntensity: 1.1, fogColor: palette.midSkyFog, fogDensity: 0.0012, exposure: 1.0, bloomStrength: 0.2, turbidity: 2.5, rayleigh: 1.0 },
  { elevationDeg: 90, sunColor: palette.sunZenith, sunIntensity: 3.2, moonIntensity: 0, skyColor: palette.zenithSky, groundColor: palette.zenithGround, ambientIntensity: 1.2, fogColor: palette.zenithFog, fogDensity: 0.001, exposure: 1.0, bloomStrength: 0.15, turbidity: 2.5, rayleigh: 1.0 },
];

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const scratchFrom = new Color();
const scratchTo = new Color();

function lerpHex(from: string, to: string, t: number): string {
  return scratchFrom.set(from).lerp(scratchTo.set(to), t).getHexString();
}

export function lightingAt(sunElevationDeg: number): LightingState {
  const last = KEYFRAMES.length - 1;
  const clamped = Math.min(KEYFRAMES[last].elevationDeg, Math.max(KEYFRAMES[0].elevationDeg, sunElevationDeg));
  let upper = 1;
  while (upper < last && KEYFRAMES[upper].elevationDeg < clamped) upper++;
  const a = KEYFRAMES[upper - 1];
  const b = KEYFRAMES[upper];
  const t = (clamped - a.elevationDeg) / (b.elevationDeg - a.elevationDeg);

  const neutral = smoothstep(5, 15, sunElevationDeg);
  const night = 1 - smoothstep(-8, -3, sunElevationDeg);

  return {
    sunColor: `#${lerpHex(a.sunColor, b.sunColor, t)}`,
    sunIntensity: lerp(a.sunIntensity, b.sunIntensity, t),
    moonIntensity: lerp(a.moonIntensity, b.moonIntensity, t),
    skyColor: `#${lerpHex(a.skyColor, b.skyColor, t)}`,
    groundColor: `#${lerpHex(a.groundColor, b.groundColor, t)}`,
    ambientIntensity: lerp(a.ambientIntensity, b.ambientIntensity, t),
    fogColor: `#${lerpHex(a.fogColor, b.fogColor, t)}`,
    fogDensity: lerp(a.fogDensity, b.fogDensity, t),
    exposure: lerp(a.exposure, b.exposure, t),
    bloomStrength: lerp(a.bloomStrength, b.bloomStrength, t),
    turbidity: lerp(a.turbidity, b.turbidity, t),
    rayleigh: lerp(a.rayleigh, b.rayleigh, t),
    grade: { neutral, cinematic: Math.max(0, 1 - neutral - night), night },
    nightFactor: 1 - smoothstep(-2, 4, sunElevationDeg),
  };
}
