import { Quaternion, Vector3 } from 'three/webgpu';
import { createChaseCamera } from './camera/chaseCamera';
import { createFixedStepper } from './core/fixedStepper';
import { createGameClock } from './core/gameClock';
import { createInputSource } from './core/input';
import { createPhysicsWorld } from './physics/physicsWorld';
import { createRenderer } from './render/renderer';
import { defaultCarConfig } from './vehicle/carConfig';
import { createVehicle } from './vehicle/vehicle';
import { createVehicleView, type Snapshot } from './vehicle/vehicleView';
import { addTestTrackColliders, createTestTrackScene } from './world/testTrack';

const MAX_FRAME_SECONDS = 0.25;
const PHYSICS_STEP_SECONDS = 1 / 60;
const SPAWN = { position: { x: 0, y: 1, z: 10 }, yaw: 0 };

export async function startGame(host: HTMLElement): Promise<void> {
  const { renderer, scene, camera } = await createRenderer(host);
  const world = await createPhysicsWorld();
  addTestTrackColliders(world);
  scene.add(createTestTrackScene());

  const vehicle = createVehicle(world, defaultCarConfig, SPAWN);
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
  let lastTime: number | null = null;
  let resetHeld = false;

  const frame = (now: number) => {
    const dt = lastTime === null ? 0 : Math.min((now - lastTime) / 1000, MAX_FRAME_SECONDS);
    lastTime = now;

    const driverInput = input.read();
    if (driverInput.reset && !resetHeld) {
      vehicle.reset();
      captureSnapshot();
    }
    resetHeld = driverInput.reset;

    clock.advance(dt);
    const { steps, alpha } = stepper.advance(dt);
    for (let i = 0; i < steps; i++) {
      captureSnapshot();
      vehicle.step(driverInput, PHYSICS_STEP_SECONDS);
      world.step();
    }

    view.sync(vehicle, snapshot, alpha);
    chaseCamera.update(
      { position: view.root.position, quaternion: view.root.quaternion, speedMs: vehicle.speedMs() },
      dt,
    );
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
