import { Quaternion, Vector3 } from 'three/webgpu';
import { createChaseCamera } from './camera/chaseCamera';
import { createFixedStepper } from './core/fixedStepper';
import { createGameClock } from './core/gameClock';
import { createInputSource, PARKED_INPUT, type InputFrame } from './core/input';
import { BENCH_HOUR, createBenchmark, showBenchmarkNeedsCity, type Benchmark, type BenchSample } from './debug/benchmark';
import { createDebugPanel } from './debug/debugPanel';
import { createPhysicsWorld } from './physics/physicsWorld';
import { createLineOfSight, DOOR_COUNT, doorPoint, findExitSpot, isAdrift } from './player/carDoor';
import { createCarImpact } from './player/carImpact';
import { createPlayer } from './player/player';
import { defaultPlayerConfig } from './player/playerConfig';
import { createPlayerView } from './player/playerView';
import { createPostProcessing } from './render/postProcessing';
import { applyQuality, loadQuality, QUALITY_PRESETS, saveQuality, type QualityLevel } from './render/quality';
import { createRenderer } from './render/renderer';
import { captureSnapshot, createTraffic, type Car, type Traffic, type TrafficObstacles } from './traffic/traffic';
import { defaultTrafficConfig } from './traffic/trafficConfig';
import { createTrafficGraph, type TrafficGraph } from './traffic/trafficGraph';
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
import { defaultBreakablesConfig } from './world/breakablesConfig';
import { createCityScene, WATER_LEVEL, type CityScene } from './world/cityScene';
import { createLampPosts, LAMP_HEIGHT, type LampPosts } from './world/lampPosts';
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
const NEUTRAL_INPUT: InputFrame = {
  driver: { throttle: 0, brake: 0, steer: 0, analogSteer: false, handbrake: false, interact: false, reset: false },
  foot: { moveX: 0, moveZ: 0, sprint: false, jump: false, interact: false, reset: false },
};
const PLAYER_SPAWN_DOOR_GAP = 2;
const PLAYER_SPAWN_DOOR_Z = -0.3;
const ENTER_HINT = 'F — entrar no carro';
const STOP_TO_EXIT_HINT = 'Pare o carro para sair';
const NO_EXIT_ROOM_HINT = 'Sem espaço para sair';
const NOTICE_MS = 2000;
const RESET_CAR_CLEARANCE = 0.3;
const DEBUG_LAUNCH_SPEED = 8;
const DEBUG_LAUNCH_RELEASE_MS = 2000;

type Mode = 'foot' | 'entering' | 'car';

function cityPlace(roadIndex: RoadIndex, x: number, z: number): string {
  const road = roadIndex.nearest(x, z, (point) => point.name !== null);
  return road.distance <= PLACE_RADIUS && road.name ? road.name.toUpperCase() : CITY_FALLBACK_PLACE;
}

function besidePassengerDoor({ position, yaw }: { position: { x: number; z: number }; yaw: number }): { x: number; z: number } {
  const localX = defaultCarConfig.chassis.halfExtents.x + PLAYER_SPAWN_DOOR_GAP;
  return {
    x: position.x + Math.cos(yaw) * localX + Math.sin(yaw) * PLAYER_SPAWN_DOOR_Z,
    z: position.z - Math.sin(yaw) * localX + Math.cos(yaw) * PLAYER_SPAWN_DOOR_Z,
  };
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
  let lampPosts: LampPosts | null = null;
  let bench: Benchmark | null = null;
  let trafficGraph: TrafficGraph | null = null;
  if (params.has('pista')) {
    addTestTrackColliders(world);
    scene.add(createTestTrackScene());
  } else {
    const loading = createLoadingOverlay(document.body, LOADING_TEXT);
    let city: CityData;
    let lampPool: CityScene['lampPool'];
    try {
      city = await loadCity();
      addCityColliders(world, city);
      cityScene = createCityScene(city);
      lampPool = cityScene.lampPool;
      scene.add(cityScene.group);
    } finally {
      loading.remove();
    }
    const lamps = [...city.tiles.values()].map((tile) => tile.lamps);
    lampPosts = createLampPosts(world, lamps, defaultCarConfig.chassis.halfExtents, defaultBreakablesConfig.lamps, lampPool.setLit);
    scene.add(lampPosts.group);
    streetLights = createStreetLights(lamps, LAMP_HEIGHT, lampPosts.standing);
    scene.add(streetLights.group);
    roadIndex = createRoadIndex(city.manifest);
    trafficGraph = createTrafficGraph(city.traffic);
    createAttribution(document.body, city.manifest.attribution);
    if (params.has('bench')) {
      bench = createBenchmark(city.manifest, () => `${QUALITY_PRESETS[quality].label} · resolução ${renderer.getPixelRatio()}x · sombras ${sky.shadowMapSize ?? 'desligadas'}`);
    }
    const { x, z, yaw } = bench?.start ?? city.manifest.spawn;
    spawn = { position: { x, y: 1, z }, yaw };
  }
  if (params.has('bench') && !bench) showBenchmarkNeedsCity();

  const ownView = createVehicleView(defaultCarConfig);
  scene.add(ownView.root);
  const ownCar: Car = {
    vehicle: createVehicle(world, defaultCarConfig, spawn, roadIndex ? WATER_LEVEL : null),
    view: ownView,
    lights: createVehicleLights(defaultCarConfig, ownView.root, { beams: true }),
    snapshot: { position: new Vector3(), quaternion: new Quaternion() },
    role: 'player',
    driver: null,
    inputs: { ...PARKED_INPUT },
  };
  let current = ownCar;
  const playerSpawn = besidePassengerDoor(spawn);
  const player = createPlayer(world, defaultPlayerConfig, { ...playerSpawn, y: spawn.position.y, yaw: spawn.yaw }, roadIndex ? WATER_LEVEL : null);
  const carImpact = createCarImpact(world, player, defaultPlayerConfig);
  const playerView = createPlayerView(defaultPlayerConfig);
  scene.add(playerView.root);
  // Scene queries only see colliders after a world step, and placing the player probes for the ground.
  world.step();
  player.placeAt(playerSpawn.x, playerSpawn.z, spawn.yaw);
  let mode: Mode = bench ? 'car' : 'foot';
  const chaseCamera = createChaseCamera(camera, renderer.domElement, roadIndex ? WATER_LEVEL + CAMERA_WATER_CLEARANCE : null);
  const input = createInputSource(window);
  player.setActive(mode === 'foot');
  playerView.root.visible = mode === 'foot';
  chaseCamera.setMode(mode === 'car' ? 'car' : 'foot');

  captureSnapshot(ownCar);
  const traffic: Traffic | null =
    trafficGraph && !bench ? createTraffic(world, scene, trafficGraph, defaultTrafficConfig, ownCar, WATER_LEVEL) : null;
  traffic?.park(ownCar);
  const cars: readonly Car[] = traffic ? traffic.cars : [ownCar];
  const carBodies = cars.map((car) => car.vehicle.body);
  const footObstacle = { x: 0, z: 0, radius: defaultPlayerConfig.capsule.radius };
  const trafficObstacles: TrafficObstacles = { player: null };
  const playerSnapshot: Snapshot = { position: new Vector3(), quaternion: new Quaternion() };
  const capturePlayerSnapshot = () => {
    const t = player.body.translation();
    const r = player.body.rotation();
    playerSnapshot.position.set(t.x, t.y, t.z);
    playerSnapshot.quaternion.set(r.x, r.y, r.z, r.w);
  };
  capturePlayerSnapshot();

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
    applyQuality(level, { setPixelRatioCap, sky, post, water: cityScene, traffic });
  };
  setQuality(quality);
  let launched: Car | null = null;
  let launchReleaseUntil = Number.NEGATIVE_INFINITY;
  const isHandbrakeReleased = (car: Car, now: number) => car === launched && now < launchReleaseUntil;
  const nearestCar = (x: number, z: number) => {
    let nearest: Car | null = null;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const car of cars) {
      const p = car.vehicle.body.translation();
      const distance = Math.hypot(p.x - x, p.z - z);
      if (distance < nearestDistance) {
        nearest = car;
        nearestDistance = distance;
      }
    }
    return nearest;
  };
  const launchCarAtPlayer = () => {
    if (mode !== 'foot') return;
    const target = player.body.translation();
    const launch = nearestCar(target.x, target.z);
    if (!launch) return;
    const { body } = launch.vehicle;
    const car = body.translation();
    const dx = target.x - car.x;
    const dz = target.z - car.z;
    const distance = Math.hypot(dx, dz);
    if (distance === 0) return;
    if (launch.role === 'traffic') traffic?.park(launch);
    body.setLinvel({ x: (dx / distance) * DEBUG_LAUNCH_SPEED, y: body.linvel().y, z: (dz / distance) * DEBUG_LAUNCH_SPEED }, true);
    launched = launch;
    launchReleaseUntil = performance.now() + DEBUG_LAUNCH_RELEASE_MS;
  };
  const debugPanel = createDebugPanel({
    vehicle: ownCar.vehicle,
    drivenVehicle: () => current.vehicle,
    playerConfig: defaultPlayerConfig,
    launchCarAtPlayer,
    clock,
    telemetry,
    renderer,
    world,
    scene,
    sky,
    post,
    water: cityScene,
    trafficGraph,
    traffic,
    trafficConfig: defaultTrafficConfig,
    breakablesConfig: defaultBreakablesConfig,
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
  let interactHeld = false;
  let enterSeconds = 0;
  const enterFrom = { x: 0, y: 0, z: 0 };
  const enterTarget = { x: 0, y: 0, z: 0 };
  const door = { x: 0, y: 0, z: 0 };
  let enterDoor = -1;
  let locked = false;
  const reachable = { car: ownCar, door: -1 };
  const lineOfSight = createLineOfSight(world, player.collider);
  const { halfExtents } = defaultCarConfig.chassis;
  const resetCarRadius = Math.hypot(halfExtents.x, halfExtents.z) + defaultPlayerConfig.capsule.radius + RESET_CAR_CLEARANCE;
  let notice: string | null = null;
  let noticeUntil = Number.NEGATIVE_INFINITY;
  let place = roadIndex ? CITY_FALLBACK_PLACE : TRACK_PLACE;
  let placeUpdatedAt = Number.NEGATIVE_INFINITY;

  const resetVehicle = () => {
    const { vehicle } = current;
    if (roadIndex) {
      const { x, z } = vehicle.body.translation();
      // Road points within a car's footprint of the coast or the map edge would drop the car back into the water and loop the respawn.
      const road = roadIndex.nearest(x, z, (point) => isOpenStreet(world, point.x, point.z));
      vehicle.placeAt(road.x, road.z, closerHeading(road.yaw, vehicle.heading()));
    } else {
      vehicle.reset();
    }
    telemetry.abortRuns();
    captureSnapshot(current);
    if (mode === 'car') chaseCamera.snap();
  };

  const resetPlayer = () => {
    const { x, z } = player.body.translation();
    if (roadIndex) {
      const car = current.vehicle.body.translation();
      const road = roadIndex.nearest(
        x,
        z,
        (point) => Math.hypot(point.x - car.x, point.z - car.z) > resetCarRadius && isOpenStreet(world, point.x, point.z),
      );
      player.placeAt(road.x, road.z, closerHeading(road.yaw, player.yaw));
    } else {
      player.placeAt(x, z, player.yaw);
    }
    capturePlayerSnapshot();
    chaseCamera.snap();
  };

  const showNotice = (text: string, now: number) => {
    notice = text;
    noticeUntil = now + NOTICE_MS;
  };

  const enterableDoor = (): { car: Car; door: number } | null => {
    if (mode !== 'foot' || player.stunned) return null;
    const p = player.body.translation();
    const { enterRange, enterMaxSpeed } = defaultPlayerConfig.car;
    const searchRange = enterRange + 2 * halfExtents.z;
    let nearestDistance = enterRange;
    reachable.door = -1;
    for (const car of cars) {
      const centre = car.snapshot.position;
      if (Math.hypot(centre.x - p.x, centre.z - p.z) > searchRange || car.vehicle.speedMs() >= enterMaxSpeed) continue;
      for (let i = 0; i < DOOR_COUNT; i++) {
        doorPoint(car.vehicle, defaultPlayerConfig, i, door);
        const distance = Math.hypot(p.x - door.x, p.y - door.y, p.z - door.z);
        if (distance <= nearestDistance && lineOfSight(p, door, 0, car.vehicle.body)) {
          reachable.car = car;
          reachable.door = i;
          nearestDistance = distance;
        }
      }
    }
    return reachable.door >= 0 ? reachable : null;
  };

  const startEntering = (car: Car, index: number) => {
    traffic?.release(car);
    traffic?.lock(car);
    locked = true;
    current = car;
    telemetry.abortRuns();
    enterDoor = index;
    const p = player.body.translation();
    enterFrom.x = p.x;
    enterFrom.y = p.y;
    enterFrom.z = p.z;
    enterSeconds = 0;
    player.setActive(false);
    mode = 'entering';
  };

  const advanceEntering = (dt: number) => {
    enterSeconds += dt;
    const t = Math.min(1, enterSeconds / defaultPlayerConfig.car.enterSeconds);
    doorPoint(current.vehicle, defaultPlayerConfig, enterDoor, door);
    enterTarget.x = enterFrom.x + (door.x - enterFrom.x) * t;
    enterTarget.y = enterFrom.y;
    enterTarget.z = enterFrom.z + (door.z - enterFrom.z) * t;
    player.body.setNextKinematicTranslation(enterTarget);
  };

  const finishEntering = () => {
    playerView.root.visible = false;
    mode = 'car';
    chaseCamera.setMode('car');
  };

  const exitTo = (x: number, z: number, yaw: number, groundY?: number) => {
    traffic?.park(current);
    telemetry.abortRuns();
    player.setActive(true);
    player.placeAt(x, z, yaw, groundY);
    capturePlayerSnapshot();
    playerView.root.visible = true;
    notice = null;
    mode = 'foot';
    chaseCamera.setMode('foot');
  };

  const releaseLockWhenFar = () => {
    if (!locked || mode !== 'foot') return;
    const car = current.vehicle.body.translation();
    const p = player.body.translation();
    if (Math.hypot(car.x - p.x, car.z - p.z) <= defaultTrafficConfig.ring.despawnHidden) return;
    traffic?.lock(null);
    locked = false;
    current = ownCar;
  };

  const tryExit = (now: number) => {
    const { vehicle } = current;
    if (vehicle.speedMs() >= defaultPlayerConfig.car.exitMaxSpeed) {
      showNotice(STOP_TO_EXIT_HINT, now);
      return;
    }
    const car = vehicle.body.translation();
    const spot = findExitSpot(world, vehicle, defaultPlayerConfig, lineOfSight, roadIndex ? WATER_LEVEL : null);
    if (spot) {
      exitTo(spot.x, spot.z, Math.atan2(car.x - spot.x, car.z - spot.z), spot.y);
    } else if (roadIndex && isAdrift(world, vehicle.body)) {
      const road = roadIndex.nearest(car.x, car.z, (point) => isOpenStreet(world, point.x, point.z));
      exitTo(road.x, road.z, road.yaw);
      chaseCamera.snap();
    } else {
      showNotice(NO_EXIT_ROOM_HINT, now);
    }
  };

  // Placing the body directly with no world step keeps physics out of the measurement; placeAt leaves clearance above the road, so the car drops by how far it settled during the warmup.
  const placeForBench = ({ x, z, yaw }: BenchSample) => {
    const { vehicle } = current;
    const settledY = vehicle.body.translation().y;
    vehicle.placeAt(x, z, yaw);
    const placed = vehicle.body.translation();
    benchSettleDrop ??= placed.y - settledY;
    vehicle.body.setTranslation({ x: placed.x, y: placed.y - benchSettleDrop, z: placed.z }, false);
    captureSnapshot(current);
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

    const frameInput = bench?.active ? NEUTRAL_INPUT : input.read();
    const interactPressed = mode === 'car' ? frameInput.driver.interact : frameInput.foot.interact;
    const enterable = enterableDoor();
    if (interactPressed && !interactHeld) {
      if (mode === 'car') tryExit(now);
      else if (enterable) startEntering(enterable.car, enterable.door);
    }
    interactHeld = interactPressed;
    const driving = mode === 'car';
    const resetPressed = driving ? frameInput.driver.reset : frameInput.foot.reset;
    if (resetPressed && !resetHeld) {
      if (driving) resetVehicle();
      else if (mode === 'foot') resetPlayer();
    }
    resetHeld = resetPressed;
    const vehicleInput = driving ? frameInput.driver : isHandbrakeReleased(current, now) ? NEUTRAL_INPUT.driver : PARKED_INPUT;
    if (launched?.role === 'parked') Object.assign(launched.inputs, isHandbrakeReleased(launched, now) ? NEUTRAL_INPUT.driver : PARKED_INPUT);
    if (now >= launchReleaseUntil) launched = null;
    const { vehicle } = current;
    const driven = current.role === 'player';

    clock.advance(dt);
    const { steps, alpha } = stepper.advance(dt);
    if (benchSample) {
      placeForBench(benchSample);
    } else {
      for (let i = 0; i < steps; i++) {
        if (driven) {
          captureSnapshot(current);
          vehicle.step(vehicleInput, PHYSICS_STEP_SECONDS);
        }
        if (mode === 'foot') {
          capturePlayerSnapshot();
          carImpact(cars);
          player.step(frameInput.foot, chaseCamera.yaw(), PHYSICS_STEP_SECONDS);
        } else if (mode === 'entering') {
          capturePlayerSnapshot();
          advanceEntering(PHYSICS_STEP_SECONDS);
        }
        if (traffic) {
          const onFoot = mode !== 'car';
          if (onFoot) {
            const p = player.body.translation();
            footObstacle.x = p.x;
            footObstacle.z = p.z;
          }
          trafficObstacles.player = onFoot ? footObstacle : null;
          traffic.step(PHYSICS_STEP_SECONDS, trafficObstacles);
        }
        lampPosts?.breakOnImpact(carBodies, PHYSICS_STEP_SECONDS);
        world.step();
        if (driven) {
          telemetry.update({
            speedMs: vehicle.speedMs(),
            lateralAccel: vehicle.lateralAccel(),
            throttle: vehicleInput.throttle,
            brake: vehicleInput.brake,
            dt: PHYSICS_STEP_SECONDS,
          });
        }
      }
    }
    if (mode === 'entering' && enterSeconds >= defaultPlayerConfig.car.enterSeconds) finishEntering();

    if (roadIndex && current.role !== 'traffic' && vehicle.body.translation().y < FALL_LIMIT_Y) resetVehicle();
    if (roadIndex && mode === 'foot' && player.body.translation().y < FALL_LIMIT_Y) resetPlayer();
    if (mode === 'car') player.body.setTranslation(vehicle.body.translation(), false);

    gpuTimer.begin();
    sky.update(clock);

    releaseLockWhenFar();
    const inCar = mode === 'car';
    if (driven) {
      current.view.sync(vehicle, current.snapshot, alpha);
      current.lights.update(vehicleInput.brake);
    }
    if (!inCar) playerView.sync(player, playerSnapshot, alpha);
    const followed = inCar ? current.view.root : playerView.root;
    traffic?.syncViews(alpha);

    if (roadIndex && now - placeUpdatedAt >= PLACE_INTERVAL_MS) {
      placeUpdatedAt = now;
      place = cityPlace(roadIndex, followed.position.x, followed.position.z);
    }

    streetLights?.update(followed.position.x, followed.position.z, now);
    const speedMs = inCar ? (benchSample?.speedMs ?? vehicle.speedMs()) : Math.hypot(player.velocity.x, player.velocity.z);
    chaseCamera.update(
      {
        position: followed.position,
        quaternion: followed.quaternion,
        speedMs,
        yawRate: inCar && !benchSample ? vehicle.yawRate() : 0,
      },
      dt,
    );
    traffic?.updateRing(followed.position, camera);
    lampPosts?.sync();
    lampPosts?.restoreHidden(followed.position.x, followed.position.z, camera);
    if (notice && now >= noticeUntil) notice = null;
    const hint = notice ?? (mode === 'foot' && enterable ? ENTER_HINT : null);
    hud.update({ speedMs, gear: inCar ? vehicle.drivetrain.gear : null, hour: clock.hour, place, hint });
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
