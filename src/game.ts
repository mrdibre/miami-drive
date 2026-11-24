import { Quaternion, Vector3 } from 'three/webgpu';
import { createChaseCamera } from './camera/chaseCamera';
import { createFixedStepper } from './core/fixedStepper';
import { createGameClock } from './core/gameClock';
import { createInputSource, type DriverInput } from './core/input';
import { BENCH_HOUR, createBenchmark, showBenchmarkNeedsCity, type Benchmark, type BenchSample } from './debug/benchmark';
import { createDebugPanel } from './debug/debugPanel';
import { createPhysicsWorld } from './physics/physicsWorld';
import { createPostProcessing } from './render/postProcessing';
import { applyQuality, loadQuality, QUALITY_PRESETS, saveQuality, type QualityLevel } from './render/quality';
import { createRenderer } from './render/renderer';
import { showFatalError } from './ui/fatalError';
import { createAttribution } from './ui/attribution';
import { createHud } from './ui/hud';
import { createLoadingOverlay } from './ui/loading';
import { defaultCarConfig } from './vehicle/carConfig';
import { createTelemetry } from './vehicle/telemetry';
import { createVehicle } from './vehicle/vehicle';
import { createVehicleLights } from './vehicle/vehicleLights';
import { createVehicleView, type Snapshot } from './vehicle/vehicleView';
import { addCityColliders } from './world/cityColliders';
import { loadCity, type CityData } from './world/cityData';
import { createCityScene, LAMP_HEIGHT, WATER_LEVEL, type CityScene } from './world/cityScene';
import { createRoadIndex, isOpenStreet, type RoadIndex } from './world/roadIndex';
import { createSky } from './world/sky';
import { createStreetLights, type StreetLights } from './world/streetLights';
import { addTestTrackColliders, createTestTrackScene } from './world/testTrack';

const MAX_FRAME_SECONDS = 0.25;
const PHYSICS_STEP_SECONDS = 1 / 60;
const TRACK_SPAWN = { position: { x: 0, y: 1, z: 10 }, yaw: 0 };
const TRACK_PLACE = 'PISTA DE TESTES';
const CITY_FALLBACK_PLACE = 'SOUTH BEACH';
const PLACE_RADIUS = 30;
const PLACE_INTERVAL_MS = 500;
const FALL_LIMIT_Y = -3.5;
const CAMERA_WATER_CLEARANCE = 0.4;
const LOADING_TEXT = 'Carregando a cidade…';
const NEUTRAL_INPUT: DriverInput = { throttle: 0, brake: 0, steer: 0, analogSteer: false, handbrake: false, reset: false };

function cityPlace(roadIndex: RoadIndex, x: number, z: number): string {
  const road = roadIndex.nearest(x, z, (point) => point.name !== null);
  return road.distance <= PLACE_RADIUS && road.name ? road.name.toUpperCase() : CITY_FALLBACK_PLACE;
}

function closerHeading(roadYaw: number, heading: number): number {
  return Math.cos(roadYaw - heading) >= 0 ? roadYaw : roadYaw + Math.PI;
}

export async function startGame(host: HTMLElement): Promise<void> {
  let quality = loadQuality();
  const { renderer, scene, camera, gpuTimer, setPixelRatioCap } = await createRenderer(host, QUALITY_PRESETS[quality].pixelRatioCap);
  const world = await createPhysicsWorld();
  const params = new URLSearchParams(location.search);
  let spawn = TRACK_SPAWN;
  let roadIndex: RoadIndex | null = null;
  let streetLights: StreetLights | null = null;
  let cityScene: CityScene | null = null;
  let bench: Benchmark | null = null;
  if (params.has('pista')) {
    addTestTrackColliders(world);
    scene.add(createTestTrackScene());
  } else {
    const loading = createLoadingOverlay(document.body, LOADING_TEXT);
    let city: CityData;
    try {
      city = await loadCity();
      addCityColliders(world, city);
      cityScene = createCityScene(city);
      scene.add(cityScene.group);
    } finally {
      loading.remove();
    }
    streetLights = createStreetLights([...city.tiles.values()].map((tile) => tile.lamps), LAMP_HEIGHT);
    scene.add(streetLights.group);
    roadIndex = createRoadIndex(city.manifest);
    createAttribution(document.body, city.manifest.attribution);
    if (params.has('bench')) {
      bench = createBenchmark(city.manifest, () => `${QUALITY_PRESETS[quality].label} · resolução ${renderer.getPixelRatio()}x · sombras ${sky.shadowMapSize ?? 'desligadas'}`);
    }
    const { x, z, yaw } = bench?.start ?? city.manifest.spawn;
    spawn = { position: { x, y: 1, z }, yaw };
  }
  if (params.has('bench') && !bench) showBenchmarkNeedsCity();

  const vehicle = createVehicle(world, defaultCarConfig, spawn, roadIndex ? WATER_LEVEL : null);
  const view = createVehicleView(defaultCarConfig);
  const lights = createVehicleLights(defaultCarConfig, view.root);
  scene.add(view.root);
  const chaseCamera = createChaseCamera(camera, renderer.domElement, roadIndex ? WATER_LEVEL + CAMERA_WATER_CLEARANCE : null);
  const input = createInputSource(window);

  const snapshot: Snapshot = { position: new Vector3(), quaternion: new Quaternion() };
  const captureSnapshot = () => {
    const t = vehicle.body.translation();
    const r = vehicle.body.rotation();
    snapshot.position.set(t.x, t.y, t.z);
    snapshot.quaternion.set(r.x, r.y, r.z, r.w);
  };
  captureSnapshot();

  const stepper = createFixedStepper();
  const clock = createGameClock();
  const hud = createHud(document.body);
  const telemetry = createTelemetry();
  const sky = createSky(renderer, scene, camera);
  const post = createPostProcessing(renderer, scene, camera);
  // The renderer's animation loop would zero the counters before the debug panel reads them.
  renderer.info.autoReset = false;
  const setQuality = (level: QualityLevel) => {
    quality = level;
    applyQuality(level, { setPixelRatioCap, sky, post, water: cityScene });
  };
  setQuality(quality);
  const debugPanel = createDebugPanel({
    vehicle,
    clock,
    telemetry,
    renderer,
    world,
    scene,
    sky,
    post,
    water: cityScene,
    quality,
    setQuality: (level) => {
      setQuality(level);
      saveQuality(level);
    },
  });
  if (bench) {
    clock.setHour(BENCH_HOUR);
    clock.timeScale = 0;
  }
  let benchSettleDrop: number | null = null;
  let lastTime: number | null = null;
  let resetHeld = false;
  let place = roadIndex ? CITY_FALLBACK_PLACE : TRACK_PLACE;
  let placeUpdatedAt = Number.NEGATIVE_INFINITY;

  const resetVehicle = () => {
    if (roadIndex) {
      const { x, z } = vehicle.body.translation();
      // Road points within a car's footprint of the coast or the map edge would drop the car back into the water and loop the respawn.
      const road = roadIndex.nearest(x, z, (point) => isOpenStreet(world, point.x, point.z));
      vehicle.placeAt(road.x, road.z, closerHeading(road.yaw, vehicle.heading()));
    } else {
      vehicle.reset();
    }
    telemetry.abortRuns();
    captureSnapshot();
    chaseCamera.snap();
  };

  // Placing the body directly with no world step keeps physics out of the measurement; placeAt leaves clearance above the road, so the car drops by how far it settled during the warmup.
  const placeForBench = ({ x, z, yaw }: BenchSample) => {
    const settledY = vehicle.body.translation().y;
    vehicle.placeAt(x, z, yaw);
    const placed = vehicle.body.translation();
    benchSettleDrop ??= placed.y - settledY;
    vehicle.body.setTranslation({ x: placed.x, y: placed.y - benchSettleDrop, z: placed.z }, false);
    captureSnapshot();
  };

  const advanceFrame = (now: number) => {
    renderer.info.reset();
    const dt = lastTime === null ? 0 : Math.min((now - lastTime) / 1000, MAX_FRAME_SECONDS);
    lastTime = now;
    const freshGpuMs = gpuTimer.freshMs();

    let benchSample: BenchSample | null = null;
    if (bench?.active) {
      benchSample = bench.update(dt, dt * 1000, freshGpuMs);
      if (!bench.active) clock.timeScale = 1;
    }

    const driverInput = bench?.active ? NEUTRAL_INPUT : input.read();
    if (driverInput.reset && !resetHeld) resetVehicle();
    resetHeld = driverInput.reset;

    clock.advance(dt);
    const { steps, alpha } = stepper.advance(dt);
    if (benchSample) {
      placeForBench(benchSample);
    } else {
      for (let i = 0; i < steps; i++) {
        captureSnapshot();
        vehicle.step(driverInput, PHYSICS_STEP_SECONDS);
        world.step();
        telemetry.update({
          speedMs: vehicle.speedMs(),
          lateralAccel: vehicle.lateralAccel(),
          throttle: driverInput.throttle,
          brake: driverInput.brake,
          dt: PHYSICS_STEP_SECONDS,
        });
      }
    }

    if (roadIndex && vehicle.body.translation().y < FALL_LIMIT_Y) resetVehicle();

    gpuTimer.begin();
    sky.update(clock);

    if (roadIndex && now - placeUpdatedAt >= PLACE_INTERVAL_MS) {
      placeUpdatedAt = now;
      const { x, z } = vehicle.body.translation();
      place = cityPlace(roadIndex, x, z);
    }

    view.sync(vehicle, snapshot, alpha);
    lights.update(driverInput.brake);
    streetLights?.update(view.root.position.x, view.root.position.z, now);
    const speedMs = benchSample?.speedMs ?? vehicle.speedMs();
    chaseCamera.update(
      {
        position: view.root.position,
        quaternion: view.root.quaternion,
        speedMs,
        yawRate: benchSample ? 0 : vehicle.yawRate(),
      },
      dt,
    );
    hud.update({ speedMs, gear: vehicle.drivetrain.gear, hour: clock.hour, place });
    post.update(sky.state);
    post.render();
    gpuTimer.end();
    debugPanel.update(dt * 1000, gpuTimer.frameMs());
  };

  const frame = (now: number) => {
    try {
      advanceFrame(now);
    } catch (error) {
      showFatalError(error, 'O jogo encontrou um erro. Recarregue a página.');
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
