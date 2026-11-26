import type { GameClock } from '../../../../shared/time/gameClock';
import type { CityManifest } from '../../../city';
import { captureSnapshot, type Snapshot, type Vehicle } from '../../../vehicle';
import { BENCH_HOUR, createBenchmark, type BenchSample } from './benchmark';

export interface BenchmarkDrive {
  readonly active: boolean;
  readonly start: BenchSample;
  hold(clock: GameClock): void;
  sample(dt: number, gpuMs: number | null, clock: GameClock): BenchSample | null;
  place(car: { vehicle: Vehicle; snapshot: Snapshot }, sample: BenchSample): void;
}

export function createBenchmarkDrive(manifest: CityManifest, qualityLabel: () => string): BenchmarkDrive | null {
  const bench = createBenchmark(manifest, qualityLabel);
  if (!bench) return null;
  let settleDrop: number | null = null;
  return {
    get active() {
      return bench.active;
    },
    start: bench.start,
    hold(clock) {
      clock.setHour(BENCH_HOUR);
      clock.timeScale = 0;
    },
    sample(dt, gpuMs, clock) {
      if (!bench.active) return null;
      const sample = bench.update(dt, dt * 1000, gpuMs);
      if (!bench.active) clock.timeScale = 1;
      return sample;
    },
    // Placing the body directly with no world step keeps physics out of the measurement; placeAt leaves clearance above the road, so the car drops by how far it settled during the warmup.
    place(car, { x, z, yaw }) {
      const { vehicle } = car;
      const settledY = vehicle.body.translation().y;
      vehicle.placeAt(x, z, yaw);
      const placed = vehicle.body.translation();
      settleDrop ??= placed.y - settledY;
      vehicle.body.setTranslation({ x: placed.x, y: placed.y - settleDrop, z: placed.z }, false);
      captureSnapshot(car);
    },
  };
}
