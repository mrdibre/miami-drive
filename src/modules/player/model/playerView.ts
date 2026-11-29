import { Group, Mesh, Quaternion, Vector3 } from 'three/webgpu';
import type { Snapshot } from '../../vehicle';
import type { PlayerConfig } from '../config';
import type { Player } from './player';
import { createPlayerAnimator } from './playerAnimator';
import type { PlayerModel } from './playerModel';

const RISING_SPEED = 0.5;
const SPEED_SMOOTHING = 12;
// Teleports (respawn, leaving a car) would otherwise read as a sprint for a few frames.
const MAX_TRACKED_SPEED = 8;
// The swim stroke lies flat at hip height, which floats lower than a treading head; lift it to the surface.
const SWIM_LIFT = 0.75;
const LIFT_RATE = 4;

export function createPlayerView(
  cfg: PlayerConfig,
  model: PlayerModel,
): {
  root: Group;
  sync(player: Player, prev: Snapshot, alpha: number, dt: number, dead: boolean): void;
} {
  const root = new Group();
  const body = model.scene;
  // The Mixamo character faces +Z; the player's forward is -Z.
  body.rotation.y = Math.PI;
  const footY = -(cfg.capsule.halfHeight + cfg.capsule.radius);
  body.position.y = footY;
  body.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
  });
  root.add(body);
  const animator = createPlayerAnimator(body, model.clips, cfg);

  const currentPosition = new Vector3();
  const currentQuaternion = new Quaternion();
  const lastPosition = new Vector3();
  let speed = 0;
  let lift = 0;

  function sync(player: Player, prev: Snapshot, alpha: number, dt: number, dead: boolean): void {
    const t = player.body.translation();
    const r = player.body.rotation();
    currentPosition.set(t.x, t.y, t.z);
    currentQuaternion.set(r.x, r.y, r.z, r.w);
    lastPosition.copy(root.position);
    root.position.lerpVectors(prev.position, currentPosition, alpha);
    root.quaternion.slerpQuaternions(prev.quaternion, currentQuaternion, alpha);
    if (dt <= 0) return;
    const travelled = Math.hypot(root.position.x - lastPosition.x, root.position.z - lastPosition.z);
    const frameSpeed = Math.min(travelled / dt, MAX_TRACKED_SPEED);
    speed += (frameSpeed - speed) * Math.min(1, SPEED_SMOOTHING * dt);
    const clip = animator.update({ motion: player.motion, stunned: player.stunned, dead, rising: player.velocity.y > RISING_SPEED, speed }, dt);
    lift += ((clip === 'swim' ? SWIM_LIFT : 0) - lift) * Math.min(1, LIFT_RATE * dt);
    body.position.y = footY + lift;
  }

  return { root, sync };
}
