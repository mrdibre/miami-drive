import RAPIER from '@dimforge/rapier3d-compat';

// The one fixed step every simulation uses: Rapier's world, the frame loop's accumulator and every step() call.
export const PHYSICS_STEP_SECONDS = 1 / 60;

export async function createPhysicsWorld(): Promise<RAPIER.World> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = PHYSICS_STEP_SECONDS;
  return world;
}
