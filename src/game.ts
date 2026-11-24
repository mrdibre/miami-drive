import { Quaternion, Vector3 } from 'three/webgpu';
import { createChaseCamera } from './camera/chaseCamera';
import { createFixedStepper } from './core/fixedStepper';
import { createGameClock } from './core/gameClock';
import { createInputSource } from './core/input';
import { createDebugPanel } from './debug/debugPanel';
import { createPhysicsWorld } from './physics/physicsWorld';
import { createRenderer } from './render/renderer';
import { showFatalError } from './ui/fatalError';
import { createHud } from './ui/hud';
import { defaultCarConfig } from './vehicle/carConfig';
import { createTelemetry } from './vehicle/telemetry';
import { createVehicle } from './vehicle/vehicle';
import { createVehicleView, type Snapshot } from './vehicle/vehicleView';
import { addCityColliders } from './world/cityColliders';
import { loadCity } from './world/cityData';
import { createCityScene } from './world/cityScene';
import { addTestTrackColliders, createTestTrackScene } from './world/testTrack';

const MAX_FRAME_SECONDS = 0.25;
const PHYSICS_STEP_SECONDS = 1 / 60;
const TRACK_SPAWN = { position: { x: 0, y: 1, z: 10 }, yaw: 0 };

export async function startGame(host: HTMLElement): Promise<void> {
  const { renderer, scene, camera } = await createRenderer(host);
  const world = await createPhysicsWorld();
  let spawn = TRACK_SPAWN;
  if (new URLSearchParams(location.search).has('pista')) {
    addTestTrackColliders(world);
    scene.add(createTestTrackScene());
  } else {
    const city = await loadCity();
    addCityColliders(world, city);
    scene.add(createCityScene(city));
    const { x, z, yaw } = city.manifest.spawn;
    spawn = { position: { x, y: 1, z }, yaw };
  }

  const vehicle = createVehicle(world, defaultCarConfig, spawn);
  const view = createVehicleView(defaultCarConfig);
  scene.add(view.root);
  const chaseCamera = createChaseCamera(camera, renderer.domElement);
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
  const debugPanel = createDebugPanel({ vehicle, clock, telemetry, renderer, world, scene });
  let lastTime: number | null = null;
  let resetHeld = false;

  const advanceFrame = (now: number) => {
    const dt = lastTime === null ? 0 : Math.min((now - lastTime) / 1000, MAX_FRAME_SECONDS);
    lastTime = now;

    const driverInput = input.read();
    if (driverInput.reset && !resetHeld) {
      vehicle.reset();
      telemetry.abortRuns();
      captureSnapshot();
    }
    resetHeld = driverInput.reset;

    clock.advance(dt);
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

    view.sync(vehicle, snapshot, alpha);
    chaseCamera.update(
      {
        position: view.root.position,
        quaternion: view.root.quaternion,
        speedMs: vehicle.speedMs(),
        yawRate: vehicle.yawRate(),
      },
      dt,
    );
    hud.update({ speedMs: vehicle.speedMs(), gear: vehicle.drivetrain.gear, hour: clock.hour });
    debugPanel.update(dt * 1000);
    renderer.render(scene, camera);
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
