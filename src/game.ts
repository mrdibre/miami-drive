import { createFixedStepper } from './core/fixedStepper';
import { createGameClock } from './core/gameClock';
import { createPhysicsWorld } from './physics/physicsWorld';
import { createRenderer } from './render/renderer';
import { addTestTrackColliders, createTestTrackScene } from './world/testTrack';

const MAX_FRAME_SECONDS = 0.25;

export async function startGame(host: HTMLElement): Promise<void> {
  const { renderer, scene, camera } = await createRenderer(host);
  const world = await createPhysicsWorld();
  addTestTrackColliders(world);
  scene.add(createTestTrackScene());

  camera.position.set(0, 8, 20);
  camera.lookAt(0, 0, 0);

  const stepper = createFixedStepper();
  const clock = createGameClock();
  let lastTime = performance.now();

  const frame = (now: number) => {
    const dt = Math.min((now - lastTime) / 1000, MAX_FRAME_SECONDS);
    lastTime = now;
    clock.advance(dt);
    const { steps } = stepper.advance(dt);
    for (let i = 0; i < steps; i++) world.step();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
