import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3, type Object3D } from 'three/webgpu';
import { createChaseCamera, createViewObstruction } from '../modules/camera';
import { createFixedStepper } from '../shared/time/fixedStepper';
import { createGameClock } from '../shared/time/gameClock';
import { createInputSource, NEUTRAL_INPUT, PARKED_INPUT } from '../shared/input/input';
import { createBenchmarkDrive, createLaunchCar, showBenchmarkNeedsCity, type BenchmarkDrive } from '../modules/debug';
import { GROUP_CAR, queryGroups } from '../shared/physics/collisionGroups';
import { createPhysicsWorld, PHYSICS_STEP_SECONDS } from '../shared/physics/physicsWorld';
import { createViewFrustum } from '../shared/render/viewFrustum';
import {
  besidePassengerDoor,
  createCarImpact,
  createDeath,
  createEnterExitCar,
  createPlayer,
  createPlayerHealth,
  createPlayerSnapshot,
  createPlayerView,
  loadPlayerModel,
  type PlayerModel,
  createRespawn,
  defaultPlayerConfig,
  defaultPlayerHealthConfig,
  knockBackFromBlast,
  placeAfterWorldStep,
  type Control,
  type PlayerMode,
} from '../modules/player';
import { createPostProcessing, applyQuality, loadQuality, QUALITY_PRESETS, saveQuality, createRenderer, type QualityLevel } from '../modules/rendering';
import {
  createTraffic,
  createTrafficGraph,
  defaultTrafficConfig,
  loadTrafficGraphData,
  type Car,
  type Traffic,
  type TrafficGraph,
  type TrafficGraphData,
  type TrafficObstacles,
} from '../modules/traffic';
import {
  type CrowdModels,
  createPedestrians,
  createWalkwayGraph,
  defaultPedestrianConfig,
  loadCrowdModels,
  loadWalkwayGraphData,
  type PedestrianWorld,
  type Pedestrians,
  type WalkwayGraph,
  type WalkwayGraphData,
} from '../modules/pedestrians';
import { showFatalError, createAttribution, createHud, createLoadingOverlay, createPlaceName } from '../modules/hud';
import {
  captureSnapshot,
  createCarDamage,
  createCarFire,
  createCarReset,
  createTelemetry,
  createVehicle,
  createVehicleLights,
  createVehicleView,
  defaultCarConfig,
  defaultDamageConfig,
  defaultFireConfig,
  loadCarModels,
  setCarTransparencyDithered,
  type CarModel,
} from '../modules/vehicle';
import {
  addCityColliders,
  addTestTrackColliders,
  CityLoadError,
  createCityScene,
  createLampPosts,
  createRoadIndex,
  createStreetLights,
  createTestTrackScene,
  defaultBreakablesConfig,
  LAMP_HEIGHT,
  loadCity,
  loadSceneryAssets,
  loadSceneryModels,
  setSceneryAnisotropy,
  WATER_LEVEL,
  type CityData,
  type CityScene,
  type LampPosts,
  type RoadIndex,
  type SceneryAssets,
  type SceneryModels,
  type StreetLights,
} from '../modules/city';
import { createSky } from '../modules/environment';
import { createDebugControls } from './debugControls';

const MAX_FRAME_SECONDS = 0.25;
const TRACK_SPAWN = { position: { x: 0, y: 1, z: 10 }, yaw: 0 };
const CAMERA_WATER_CLEARANCE = 0.4;
const WRECK_VISIBILITY_RADIUS = 3;
const KERB_CLEARANCE = 0.3;
const CAR_QUERY_GROUPS = queryGroups(GROUP_CAR);
const LOADING_TEXT = 'Carregando a cidade…';
const LOADING_PROGRESS_DELAY_MS = 1500;

const asCityLoadError = (cause: unknown): never => {
  throw new CityLoadError({ cause });
};

function loadCityAndGraphs(): Promise<[CityData, TrafficGraphData, WalkwayGraphData]> {
  return Promise.all([loadCity(), loadTrafficGraphData().catch(asCityLoadError), loadWalkwayGraphData().catch(asCityLoadError)]);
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
  let bench: BenchmarkDrive | null = null;
  let trafficGraph: TrafficGraph | null = null;
  let walkwayGraph: WalkwayGraph | null = null;
  let sceneryAssets: SceneryAssets | null = null;
  let loading: ReturnType<typeof createLoadingOverlay> | null = null;
  const hitByLampPost = (body: RAPIER.RigidBody) => {
    for (const { vehicle } of cars) {
      if (vehicle.body === body) carDamage.hit(vehicle, defaultDamageConfig.lampPostHit, 0, vehicle.cfg.chassis.halfExtents.z);
    }
  };
  const loadProgress = { scenery: 0, cars: 0 };
  let onLoadProgress = () => {};
  const carModelsLoad = loadCarModels((fraction) => {
    loadProgress.cars = fraction;
    onLoadProgress();
  });
  const playerModelLoad = loadPlayerModel();
  let carModels: CarModel[];
  let playerModel: PlayerModel;
  let crowdModels: CrowdModels | null = null;
  if (params.has('pista')) {
    addTestTrackColliders(world);
    scene.add(createTestTrackScene());
    [carModels, playerModel] = await Promise.all([carModelsLoad, playerModelLoad]);
  } else {
    const overlay = createLoadingOverlay(document.body, LOADING_TEXT);
    loading = overlay;
    const loadStart = performance.now();
    onLoadProgress = () => {
      const fraction = (loadProgress.scenery + loadProgress.cars) / 2;
      if (performance.now() - loadStart > LOADING_PROGRESS_DELAY_MS) overlay.setText(`${LOADING_TEXT} ${Math.round(fraction * 100)}%`);
    };
    const showProgress = (fraction: number) => {
      loadProgress.scenery = fraction;
      onLoadProgress();
    };
    let city: CityData;
    let trafficData: TrafficGraphData;
    let walkwayData: WalkwayGraphData;
    let lampPool: CityScene['lampPool'];
    let assets: SceneryAssets;
    let sceneryModels: SceneryModels;
    try {
      [[city, trafficData, walkwayData], assets, sceneryModels, carModels, playerModel, crowdModels] = await Promise.all([
        loadCityAndGraphs(),
        loadSceneryAssets(showProgress).catch(asCityLoadError),
        loadSceneryModels().catch(asCityLoadError),
        carModelsLoad.catch(asCityLoadError),
        playerModelLoad.catch(asCityLoadError),
        loadCrowdModels().catch(asCityLoadError),
      ]);
      addCityColliders(world, city);
      const { waterCells, seabedCells } = QUALITY_PRESETS[quality];
      cityScene = createCityScene(city, assets, sceneryModels, { water: waterCells, seabed: seabedCells });
      lampPool = cityScene.lampPool;
      scene.add(cityScene.group);
    } catch (error) {
      overlay.remove();
      throw error;
    }
    sceneryAssets = assets;
    const lamps = [...city.tiles.values()].map((tile) => tile.lamps);
    lampPosts = createLampPosts(world, lamps, defaultCarConfig.chassis.halfExtents, defaultBreakablesConfig.lamps, lampPool.setLit, hitByLampPost);
    scene.add(lampPosts.group);
    streetLights = createStreetLights(lamps, LAMP_HEIGHT, lampPosts.standing);
    scene.add(streetLights.group);
    roadIndex = createRoadIndex(city.manifest);
    trafficGraph = createTrafficGraph(trafficData);
    walkwayGraph = createWalkwayGraph(walkwayData);
    createAttribution(document.body, city.manifest.attribution);
    if (params.has('bench')) {
      const hour = Number.parseFloat(params.get('bench') ?? '');
      bench = createBenchmarkDrive(
        city.manifest,
        () => `${QUALITY_PRESETS[quality].label} · resolução ${renderer.getPixelRatio()}x · sombras ${sky.shadowMapSize ?? 'desligadas'}`,
        Number.isFinite(hour) ? hour : undefined,
      );
    }
    const { x, z, yaw } = bench?.start ?? city.manifest.spawn;
    spawn = { position: { x, y: 1, z }, yaw };
  }
  if (params.has('bench') && !bench) showBenchmarkNeedsCity();
  const carDamage = createCarDamage(world, defaultDamageConfig, !bench);
  const carFire = createCarFire(scene, carDamage, defaultFireConfig);

  const ownView = createVehicleView(defaultCarConfig, carModels[0]);
  scene.add(ownView.root);
  const ownCar: Car = {
    vehicle: createVehicle(world, defaultCarConfig, spawn, roadIndex ? WATER_LEVEL : null),
    view: ownView,
    lights: createVehicleLights(ownView, { beams: true }),
    snapshot: { position: new Vector3(), quaternion: new Quaternion() },
    role: 'player',
    driver: null,
    inputs: { ...PARKED_INPUT },
  };
  let current = ownCar;
  const playerSpawn = besidePassengerDoor(spawn);
  const player = createPlayer(world, defaultPlayerConfig, { ...playerSpawn, y: spawn.position.y, yaw: spawn.yaw }, roadIndex ? WATER_LEVEL : null);
  const playerHealth = createPlayerHealth(player, defaultPlayerHealthConfig, () => death.active);
  const carImpact = createCarImpact(world, player, defaultPlayerConfig, playerHealth.hitByCar);
  const playerView = createPlayerView(defaultPlayerConfig, playerModel);
  scene.add(playerView.root);
  placeAfterWorldStep(world, player, playerSpawn, spawn.yaw);
  let mode: PlayerMode = bench ? 'car' : 'foot';
  const chaseCamera = createChaseCamera(
    camera,
    renderer.domElement,
    roadIndex ? WATER_LEVEL + CAMERA_WATER_CLEARANCE : null,
    roadIndex ? createViewObstruction(world) : null,
  );
  const input = createInputSource(window);
  player.setActive(mode === 'foot');
  playerView.root.visible = mode === 'foot';
  chaseCamera.setMode(mode === 'car' ? 'car' : 'foot');

  captureSnapshot(ownCar);
  const traffic: Traffic | null =
    trafficGraph && !bench
      ? createTraffic(world, scene, trafficGraph, defaultTrafficConfig, ownCar, carModels, WATER_LEVEL, (car, x, z) => {
          const p = car.vehicle.body.translation();
          pedestrians?.spawnFleeing(x, z, x - p.x, z - p.z);
        })
      : null;
  traffic?.park(ownCar);
  const pedestrians: Pedestrians | null =
    traffic && walkwayGraph && crowdModels ? createPedestrians(world, scene, walkwayGraph, defaultPedestrianConfig, crowdModels) : null;
  const cars: readonly Car[] = traffic ? traffic.cars : [ownCar];
  const footObstacle = { x: 0, z: 0, radius: defaultPlayerConfig.capsule.radius };
  const people: TrafficObstacles['people'][number][] = [];
  const trafficObstacles: TrafficObstacles = { people };
  const pedestrianPlayer = { x: 0, z: 0, driving: false };
  const threats: { x: number; z: number }[] = [];
  const threatPool: { x: number; z: number }[] = [];
  const pedestrianWorld: PedestrianWorld | null = traffic && {
    cars,
    signalState: (junction, group) => traffic.signalState(junction, group),
    player: pedestrianPlayer,
    threats,
  };
  const collectThreats = () => {
    let count = 0;
    for (const { vehicle } of cars) {
      if (vehicle.damage.phase !== 'burning') continue;
      const p = vehicle.body.translation();
      const threat = (threatPool[count] ??= { x: 0, z: 0 });
      threat.x = p.x;
      threat.z = p.z;
      threats[count++] = threat;
    }
    threats.length = count;
  };
  const playerSnapshot = createPlayerSnapshot(player);
  playerSnapshot.capture();

  const stepper = createFixedStepper(PHYSICS_STEP_SECONDS);
  const clock = createGameClock();
  const hud = createHud(document.body);
  const telemetry = createTelemetry();
  const sky = createSky(renderer, scene, camera);
  const post = createPostProcessing(renderer, scene, camera);
  post.onAntialiasChange((mode) => setCarTransparencyDithered(carModels, mode === 'traa'));
  // The renderer's animation loop would zero the counters before the debug panel reads them.
  renderer.info.autoReset = false;
  const maxAnisotropy = renderer.getMaxAnisotropy();
  const scenery = sceneryAssets && {
    setAnisotropy: (anisotropy: number) => setSceneryAnisotropy(sceneryAssets, Math.min(anisotropy, maxAnisotropy)),
  };
  const setQuality = (level: QualityLevel) => {
    quality = level;
    applyQuality(level, { setPixelRatioCap, sky, post, water: cityScene, palms: cityScene, details: cityScene, scenery, traffic, pedestrians });
  };
  setQuality(quality);
  const cameraCut = {
    snap() {
      chaseCamera.snap();
      post.resetHistory();
    },
  };
  const control: Control = {
    get mode() {
      return mode;
    },
    get current() {
      return current;
    },
    beginEntering(car) {
      current = car;
      mode = 'entering';
    },
    enterCar() {
      playerView.root.visible = false;
      mode = 'car';
      chaseCamera.setMode('car');
    },
    beginExiting() {
      playerView.root.visible = true;
      mode = 'exiting';
      chaseCamera.setMode('foot');
    },
    exitCar() {
      playerView.root.visible = true;
      mode = 'foot';
      chaseCamera.setMode('foot');
    },
    releaseCar() {
      current = ownCar;
    },
  };
  const launchCar = createLaunchCar({ player, cars, traffic, control });
  const debugPanel = createDebugControls({
    vehicle: ownCar.vehicle,
    carDamage,
    carFire,
    drivenVehicle: () => current.vehicle,
    launchCarAtPlayer: launchCar.launchCarAtPlayer,
    playerHealth,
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
    pedestrians,
    quality,
    setQuality: (level) => {
      setQuality(level);
      saveQuality(level);
    },
  });
  bench?.hold(clock);
  let lastTime: number | null = null;
  let resetHeld = false;
  const enterExitCar = createEnterExitCar({
    world,
    player,
    playerSnapshot,
    playerModel,
    cars,
    traffic,
    telemetry,
    roadIndex,
    camera: cameraCut,
    control,
    onCarjack: (_car, doorX, doorZ) => {
      const p = player.body.translation();
      pedestrians?.spawnFleeing(doorX, doorZ, doorX - p.x, doorZ - p.z);
    },
  });
  carFire.onBlast((blast) => {
    const p = player.body.translation();
    const nearBlast = Math.hypot(p.x - blast.x, p.z - blast.z) <= blast.radius;
    if (((mode === 'entering' || mode === 'exiting') && nearBlast) || (mode === 'car' && current.vehicle === blast.source)) enterExitCar.eject();
    if (mode === 'foot') {
      playerHealth.caughtInBlast(blast);
      knockBackFromBlast(player, defaultPlayerConfig, blast);
    }
    pedestrians?.blast(blast.x, blast.z, blast.radius, blast.speed);
  });
  const respawn = createRespawn({ world, player, playerSnapshot, roadIndex, camera: cameraCut, control });
  carDamage.onCrash((vehicle, deltaV) => {
    if (mode === 'car' && vehicle === current.vehicle) playerHealth.crashed(deltaV);
  });
  const death = createDeath({ health: playerHealth.health, cfg: defaultPlayerConfig.death, enterExitCar, respawn, root: document.body });
  const carReset = createCarReset(world, roadIndex, telemetry);
  const placeName = createPlaceName(roadIndex);

  const cameraView = createViewFrustum();
  const { halfExtents } = defaultCarConfig.chassis;
  const kerbShape = new RAPIER.Cuboid(halfExtents.x + KERB_CLEARANCE, halfExtents.y, halfExtents.z + KERB_CLEARANCE);
  const kerbRotation = { x: 0, y: Math.sin(spawn.yaw / 2), z: 0, w: Math.cos(spawn.yaw / 2) };
  let kerbTaken = false;
  const markKerbTaken = () => {
    kerbTaken = true;
    return false;
  };
  const isKerbClear = () => {
    kerbTaken = false;
    world.intersectionsWithShape(spawn.position, kerbRotation, kerbShape, markKerbTaken, undefined, CAR_QUERY_GROUPS, undefined, ownCar.vehicle.body);
    return !kerbTaken;
  };
  const replaceOwnWreck = (focus: Vector3) => {
    const { vehicle } = ownCar;
    if (vehicle.damage.phase !== 'wrecked' || (current === ownCar && mode !== 'foot')) return;
    const p = vehicle.body.translation();
    if (Math.hypot(p.x - focus.x, p.z - focus.z) <= defaultFireConfig.replaceWreckBeyond) return;
    cameraView.update(camera);
    if (cameraView.sees(p.x, p.y, p.z, WRECK_VISIBILITY_RADIUS)) return;
    const kerb = spawn.position;
    if (cameraView.sees(kerb.x, kerb.y, kerb.z, WRECK_VISIBILITY_RADIUS) || !isKerbClear()) return;
    vehicle.repair();
    vehicle.placeAt(spawn.position.x, spawn.position.z, spawn.yaw);
    captureSnapshot(ownCar);
  };

  const resetCar = () => {
    carReset.reset(current);
    if (mode === 'car') cameraCut.snap();
  };

  const advanceFrame = (now: number) => {
    renderer.info.reset();
    const dt = lastTime === null ? 0 : Math.min((now - lastTime) / 1000, MAX_FRAME_SECONDS);
    lastTime = now;
    const freshGpuMs = gpuTimer.freshMs();

    const benchSample = bench?.sample(dt, freshGpuMs, clock) ?? null;

    death.update(dt);
    const frameInput = bench?.active || death.active ? NEUTRAL_INPUT : input.read();
    enterExitCar.update(frameInput, now);
    const driving = mode === 'car';
    const resetPressed = driving ? frameInput.driver.reset : frameInput.foot.reset;
    if (resetPressed && !resetHeld) {
      if (driving) resetCar();
      else if (mode === 'foot') respawn.respawn();
    }
    resetHeld = resetPressed;
    const vehicleInput = driving ? frameInput.driver : launchCar.parkedInput(current, now);
    launchCar.update(now);
    const { vehicle } = current;
    const driven = current.role === 'player';

    clock.advance(dt);
    const { steps, alpha } = stepper.advance(dt);
    if (bench && benchSample) {
      bench.place(current, benchSample);
    } else {
      for (let i = 0; i < steps; i++) {
        playerHealth.step(PHYSICS_STEP_SECONDS);
        if (current.role === 'player') {
          captureSnapshot(current);
          vehicle.step(vehicleInput, PHYSICS_STEP_SECONDS);
        }
        if (mode === 'foot') {
          playerSnapshot.capture();
          carImpact(cars);
          player.step(frameInput.foot, chaseCamera.yaw(), PHYSICS_STEP_SECONDS);
        } else if (mode === 'entering' || mode === 'exiting') {
          playerSnapshot.capture();
        }
        enterExitCar.step(PHYSICS_STEP_SECONDS);
        if (traffic) {
          const onFoot = mode !== 'car';
          if (onFoot) {
            const p = player.body.translation();
            footObstacle.x = p.x;
            footObstacle.z = p.z;
          }
          let count = 0;
          if (onFoot) people[count++] = footObstacle;
          if (pedestrians) for (const person of pedestrians.people) if (person.active && person.obstructsTraffic) people[count++] = person;
          people.length = count;
          traffic.step(PHYSICS_STEP_SECONDS, trafficObstacles);
          if (pedestrians && pedestrianWorld) {
            pedestrianPlayer.x = footObstacle.x;
            pedestrianPlayer.z = footObstacle.z;
            pedestrianPlayer.driving = !onFoot;
            collectThreats();
            pedestrians.step(PHYSICS_STEP_SECONDS, pedestrianWorld);
          }
        }
        lampPosts?.breakOnImpact(cars, PHYSICS_STEP_SECONDS);
        carDamage.beforeStep(cars);
        world.step(carDamage.events);
        carDamage.afterStep(cars, PHYSICS_STEP_SECONDS);
        carFire.step(cars, PHYSICS_STEP_SECONDS);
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
    if (current.role !== 'traffic' && carReset.hasSunk(current)) resetCar();
    if (mode === 'foot' && respawn.hasFallen()) respawn.respawn();
    if (mode === 'car') player.body.setTranslation(vehicle.body.translation(), false);

    gpuTimer.begin();
    sky.update(clock);

    enterExitCar.releaseLockWhenFar();
    const inCar = mode === 'car';
    if (driven) {
      current.view.sync(vehicle, current.snapshot, alpha);
      current.lights.update(vehicleInput.brake, vehicle.damage);
    }
    if (!inCar) playerView.sync(player, playerSnapshot.snapshot, alpha, dt, !playerHealth.health.alive, enterExitCar.boarding);
    const followed = inCar ? current.view.root : playerView.root;
    cityScene?.updateViewer(followed.position.x, followed.position.z);
    traffic?.syncViews(alpha);
    carFire.syncViews(cars, alpha);
    pedestrians?.syncViews(alpha, dt);

    const place = placeName.update(now, followed.position.x, followed.position.z);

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
    pedestrians?.updateRing(followed.position, camera);
    replaceOwnWreck(followed.position);
    lampPosts?.sync();
    lampPosts?.restoreHidden(followed.position.x, followed.position.z, camera);
    const hint = enterExitCar.hint(now);
    hud.update({
      speedMs,
      gear: inCar ? vehicle.drivetrain.gear : null,
      hour: clock.hour,
      place,
      hint,
      health: bench ? null : playerHealth.health.value / defaultPlayerHealthConfig.health.max,
    });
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
  // One unculled frame behind the loading overlay compiles every pipeline and uploads every texture, so nothing stalls the first time it comes into view.
  // Palm, detail and prop shadows are on for it too, so a later preset that turns them on does not compile their shadow pipelines mid-play.
  // Every car shows all its detail levels for it, hidden traffic included, so a level change never compiles a pipeline either.
  const culled: Object3D[] = [];
  scene.traverse((object) => {
    if (!object.frustumCulled) return;
    object.frustumCulled = false;
    culled.push(object);
  });
  cityScene?.setPalmShadows(true);
  cityScene?.setDetailShadows(true);
  const fleet = traffic ? traffic.fleet : [ownCar];
  for (const car of fleet) car.view.showEveryLevel(true);
  try {
    advanceFrame(performance.now());
  } finally {
    for (const car of fleet) car.view.showEveryLevel(false);
    for (const object of culled) object.frustumCulled = true;
    cityScene?.setPalmShadows(QUALITY_PRESETS[quality].palmShadows);
    cityScene?.setDetailShadows(QUALITY_PRESETS[quality].detailShadows);
    loading?.remove();
  }
  requestAnimationFrame(frame);
}
