import { createLoadingOverlay } from '../ui/loading';
import type { CityManifest } from '../world/cityData';

export interface BenchSample {
  x: number;
  z: number;
  yaw: number;
  speedMs: number;
}

export interface Benchmark {
  readonly active: boolean;
  readonly start: BenchSample;
  update(dtSeconds: number, cpuMs: number, gpuMs: number | null): BenchSample | null;
}

interface Summary {
  average: number;
  p95: number;
  worst: number;
}

type Point = { x: number; z: number };

export const BENCH_HOUR = 21;
const OUTBOUND_ROAD = 'Ocean Drive';
const RETURN_ROAD = 'Collins Avenue';
const SMOOTHING_WINDOW_METERS = 25;
const SPEED_MS = 15;
const WARMUP_SECONDS = 3;
const MAX_DURATION_SECONDS = 180;
const NOTICE_MS = 6000;
const NEEDS_CITY_TEXT = 'O benchmark precisa da cidade (remova ?pista).';

function namedPoints(manifest: CityManifest, name: string): Point[] {
  const index = manifest.roadNames.indexOf(name);
  return manifest.roadPoints.filter((point) => point[3] === index).map(([x, z]) => ({ x, z }));
}

function cumulativeDistances(points: Point[]): number[] {
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    distances.push(distances[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  return distances;
}

function movingAverage(points: Point[], windowMeters: number): Point[] {
  const distances = cumulativeDistances(points);
  const half = windowMeters / 2;
  let first = 0;
  let last = 0;
  return points.map((_, i) => {
    while (distances[i] - distances[first] > half) first++;
    while (last + 1 < points.length && distances[last + 1] - distances[i] <= half) last++;
    let x = 0;
    let z = 0;
    for (let j = first; j <= last; j++) {
      x += points[j].x;
      z += points[j].z;
    }
    const count = last - first + 1;
    return { x: x / count, z: z / count };
  });
}

// North is -z, so south to north is descending z. Collins runs on north of where Ocean Drive ends; starting the return there keeps the crossover a short hop instead of a cut through blocks.
function benchmarkLoop(manifest: CityManifest): Point[] | null {
  const outbound = namedPoints(manifest, OUTBOUND_ROAD).sort((a, b) => b.z - a.z);
  if (outbound.length === 0) return null;
  const northEnd = outbound[outbound.length - 1].z;
  const back = namedPoints(manifest, RETURN_ROAD)
    .filter((point) => point.z >= northEnd)
    .sort((a, b) => a.z - b.z);
  const loop = movingAverage([...outbound, ...back], SMOOTHING_WINDOW_METERS);
  if (loop.length < 2) return null;
  return [...loop, loop[0]];
}

function summarize(samples: number[]): Summary | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const average = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const p95 = sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
  return { average, p95, worst: sorted[sorted.length - 1] };
}

const cell = (value: number) => value.toFixed(1).padStart(8);

function reportRow(label: string, summary: Summary | null): string {
  const values = summary ? `${cell(summary.average)}${cell(summary.p95)}${cell(summary.worst)}` : '  indisponível';
  return `${label.padEnd(10)}${values}`;
}

function report(cpu: Summary | null, gpu: Summary | null, frames: number, quality: string): string {
  return [
    'Benchmark concluído',
    '',
    `${''.padEnd(10)}${'média'.padStart(8)}${'p95'.padStart(8)}${'pior'.padStart(8)}`,
    reportRow('CPU (ms)', cpu),
    reportRow('GPU (ms)', gpu),
    '',
    `${frames} quadros · ${quality}`,
  ].join('\n');
}

export function showBenchmarkNeedsCity(): void {
  const notice = createLoadingOverlay(document.body, NEEDS_CITY_TEXT);
  setTimeout(notice.remove, NOTICE_MS);
}

export function createBenchmark(manifest: CityManifest, qualityLabel: () => string): Benchmark | null {
  const path = benchmarkLoop(manifest);
  if (!path) return null;
  const distances = cumulativeDistances(path);
  const length = distances[distances.length - 1];
  const durationSeconds = Math.min(length / SPEED_MS, MAX_DURATION_SECONDS);
  const cpuSamples: number[] = [];
  const gpuSamples: number[] = [];
  let elapsed = 0;
  let segment = 0;
  let active = true;

  const sampleAt = (distance: number): BenchSample => {
    const along = distance % length;
    if (along < distances[segment]) segment = 0;
    while (distances[segment + 1] < along) segment++;
    const a = path[segment];
    const b = path[segment + 1];
    const t = (along - distances[segment]) / (distances[segment + 1] - distances[segment] || 1);
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      yaw: Math.atan2(-(b.x - a.x), -(b.z - a.z)),
      speedMs: SPEED_MS,
    };
  };

  const finish = () => {
    active = false;
    const cpu = summarize(cpuSamples);
    const gpu = summarize(gpuSamples);
    const quality = qualityLabel();
    console.table({
      CPU: { média: cpu?.average, p95: cpu?.p95, pior: cpu?.worst },
      GPU: { média: gpu?.average, p95: gpu?.p95, pior: gpu?.worst },
    });
    console.info(`Benchmark: ${cpuSamples.length} quadros · ${quality}`);
    createLoadingOverlay(document.body, report(cpu, gpu, cpuSamples.length, quality), 'report');
  };

  return {
    get active() {
      return active;
    },
    start: { ...sampleAt(0), speedMs: 0 },
    update(dtSeconds, cpuMs, gpuMs) {
      if (!active) return null;
      elapsed += dtSeconds;
      const recorded = elapsed - WARMUP_SECONDS;
      if (recorded < 0) return null;
      if (recorded >= durationSeconds) {
        finish();
        return null;
      }
      cpuSamples.push(cpuMs);
      if (gpuMs !== null) gpuSamples.push(gpuMs);
      return sampleAt(recorded * SPEED_MS);
    },
  };
}
