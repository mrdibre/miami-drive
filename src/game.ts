import { Quaternion, Vector3 } from 'three/webgpu';
import { createChaseCamera } from './camera/chaseCamera';
import { createFixedStepper } from './core/fixedStepper';
import { createGameClock } from './core/gameClock';
import { createInputSource } from './core/input';
import { createDebugPanel } from './debug/debugPanel';
import { createPhysicsWorld } from './physics/physicsWorld';
import { createPostProcessing } from './render/postProcessing';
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

function cityPlace(roadIndex: RoadIndex, x: number, z: number): string {
  const road = roadIndex.nearest(x, z, (point) => point.name !== null);
  return road.distance <= PLACE_RADIUS && road.name ? road.name.toUpperCase() : CITY_FALLBACK_PLACE;
}

function closerHeading(roadYaw: number, heading: number): number {
  return Math.cos(roadYaw - heading) >= 0 ? roadYaw : roadYaw + Math.PI;
}

export async function startGame(host: HTMLElement): Promise<void> {
  const { renderer, scene, camera } = await createRenderer(host);
  const world = await createPhysicsWorld();
  let spawn = TRACK_SPAWN;
  let roadIndex: RoadIndex | null = null;
  let streetLights: StreetLights | null = null;
  let cityScene: CityScene | null = null;
  if (new URLSearchParams(location.search).has('pista')) {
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
    const { x, z, yaw } = city.manifest.spawn;
    spawn = { position: { x, y: 1, z }, yaw };
  }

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
  const debugPanel = createDebugPanel({ vehicle, clock, telemetry, renderer, world, scene, sky, post, water: cityScene });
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

  const advanceFrame = (now: number) => {
    renderer.info.reset();
    const dt = lastTime === null ? 0 : Math.min((now - lastTime) / 1000, MAX_FRAME_SECONDS);
    lastTime = now;

    const driverInput = input.read();
    if (driverInput.reset && !resetHeld) resetVehicle();
    resetHeld = driverInput.reset;

    clock.advance(dt);
    sky.update(clock);
    const { steps, alpha } = stepper.advance(dt);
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

    if (roadIndex && vehicle.body.translation().y < FALL_LIMIT_Y) resetVehicle();

    if (roadIndex && now - placeUpdatedAt >= PLACE_INTERVAL_MS) {
      placeUpdatedAt = now;
      const { x, z } = vehicle.body.translation();
      place = cityPlace(roadIndex, x, z);
    }

    view.sync(vehicle, snapshot, alpha);
    lights.update(driverInput.brake);
    streetLights?.update(view.root.position.x, view.root.position.z, now);
    chaseCamera.update(
      {
        position: view.root.position,
        quaternion: view.root.quaternion,
        speedMs: vehicle.speedMs(),
        yawRate: vehicle.yawRate(),
      },
      dt,
    );
    hud.update({ speedMs: vehicle.speedMs(), gear: vehicle.drivetrain.gear, hour: clock.hour, place });
    post.update(sky.state);
    post.render();
    debugPanel.update(dt * 1000);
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
