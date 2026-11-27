import type { Antialias, PostProcessing } from './postProcessing';
import type { Sky } from '../environment';

export type QualityLevel = 'low' | 'medium' | 'high';
export type AmbientOcclusion = 'none' | 'gtao' | 'ssgi';

export interface QualityPreset {
  label: string;
  pixelRatioCap: number;
  shadowMapSize: 1024 | 2048 | 4096;
  bloom: boolean;
  antialias: Antialias;
  ao: AmbientOcclusion;
  ssr: number | null;
  reflectionScale: number | null;
  waterCells: number;
  seabedCells: number;
  palmShadows: boolean;
  detailShadows: boolean;
  anisotropy: number;
  trafficCars: number;
  pedestrians: number;
}

export interface QualityTargets {
  setPixelRatioCap(cap: number): void;
  sky: Pick<Sky, 'setShadowMapSize'>;
  post: Pick<PostProcessing, 'setBloom' | 'setAntialias' | 'setOcclusion' | 'setIllumination' | 'setReflections' | 'setReflectionScale'>;
  water: { setReflections(enabled: boolean): void; setReflectionScale(scale: number): void; setWaterCells(water: number, seabed: number): void } | null;
  palms: { setPalmShadows(enabled: boolean): void } | null;
  details: { setDetailShadows(enabled: boolean): void } | null;
  scenery: { setAnisotropy(anisotropy: number): void } | null;
  traffic: { setTarget(count: number): void } | null;
  pedestrians: { setTarget(count: number): void } | null;
}

export const QUALITY_PRESETS: Record<QualityLevel, QualityPreset> = {
  low: { label: 'Baixa', pixelRatioCap: 1, shadowMapSize: 1024, bloom: false, antialias: 'msaa', ao: 'none', ssr: null, reflectionScale: null, waterCells: 96, seabedCells: 56, palmShadows: false, detailShadows: false, anisotropy: 4, trafficCars: 8, pedestrians: 12 },
  medium: { label: 'Média', pixelRatioCap: 1.5, shadowMapSize: 2048, bloom: true, antialias: 'traa', ao: 'gtao', ssr: null, reflectionScale: 0.5, waterCells: 160, seabedCells: 96, palmShadows: true, detailShadows: true, anisotropy: 16, trafficCars: 16, pedestrians: 24 },
  high: { label: 'Alta', pixelRatioCap: 2, shadowMapSize: 4096, bloom: true, antialias: 'traa', ao: 'ssgi', ssr: 0.5, reflectionScale: 0.75, waterCells: 160, seabedCells: 96, palmShadows: true, detailShadows: true, anisotropy: 16, trafficCars: 24, pedestrians: 40 },
};

const DEFAULT_QUALITY: QualityLevel = 'medium';
const STORAGE_KEY = 'miami-drive:quality';

const isQualityLevel = (value: unknown): value is QualityLevel =>
  typeof value === 'string' && Object.hasOwn(QUALITY_PRESETS, value);

export function loadQuality(): QualityLevel {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isQualityLevel(stored) ? stored : DEFAULT_QUALITY;
  } catch {
    return DEFAULT_QUALITY;
  }
}

export function saveQuality(level: QualityLevel): void {
  try {
    localStorage.setItem(STORAGE_KEY, level);
  } catch {
    return;
  }
}

export function applyQuality(level: QualityLevel, { setPixelRatioCap, sky, post, water, palms, details, scenery, traffic, pedestrians }: QualityTargets): void {
  const preset = QUALITY_PRESETS[level];
  setPixelRatioCap(preset.pixelRatioCap);
  sky.setShadowMapSize(preset.shadowMapSize);
  post.setBloom(preset.bloom);
  post.setAntialias(preset.antialias);
  post.setOcclusion(preset.ao !== 'none');
  post.setIllumination(preset.ao === 'ssgi');
  if (preset.ssr !== null) post.setReflectionScale(preset.ssr);
  post.setReflections(preset.ssr !== null);
  traffic?.setTarget(preset.trafficCars);
  pedestrians?.setTarget(preset.pedestrians);
  scenery?.setAnisotropy(preset.anisotropy);
  palms?.setPalmShadows(preset.palmShadows);
  details?.setDetailShadows(preset.detailShadows);
  if (!water) return;
  water.setWaterCells(preset.waterCells, preset.seabedCells);
  if (preset.reflectionScale !== null) water.setReflectionScale(preset.reflectionScale);
  water.setReflections(preset.reflectionScale !== null);
}
