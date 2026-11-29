import { Group, Mesh, Quaternion, Vector3 } from 'three/webgpu';
import type { Snapshot } from '../../vehicle';
import type { PlayerConfig } from '../config';
import type { Player } from './player';
import { BOARDING_CLIPS, type BoardingClip, type HipsSample } from './boarding';
import { createPlayerAnimator } from './playerAnimator';
import type { PlayerModel } from './playerModel';

const RISING_SPEED = 0.5;
const SPEED_SMOOTHING = 12;
// Teleports (respawn, leaving a car) would otherwise read as a sprint for a few frames.
const MAX_TRACKED_SPEED = 8;
// The swim stroke lies flat at hip height, which floats lower than a treading head; lift it to the surface.
const SWIM_LIFT = 0.75;
const LIFT_RATE = 4;
const SEAT_SAMPLES = 64;

export interface BoardingPose {
  clip: BoardingClip;
  time: number;
}

export function createPlayerView(
  cfg: PlayerConfig,
  model: PlayerModel,
): {
  root: Group;
  sync(player: Player, prev: Snapshot, alpha: number, dt: number, dead: boolean, boarding: BoardingPose | null): void;
} {
  const root = new Group();
  const body = model.scene;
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
  const hips: HipsSample = { x: 0, y: 0, z: 0, facing: 0 };
  // Mixamo's car seat is a saloon's; a sports car sits lower, so the model sinks as its hips do, down to the configured seat height.
  const seatRange = Object.fromEntries(
    BOARDING_CLIPS.map((clip) => {
      const path = model.hipsPaths[clip];
      const duration = model.clips[clip].duration;
      let stand = Number.NEGATIVE_INFINITY;
      let sit = Number.POSITIVE_INFINITY;
      for (let i = 0; i <= SEAT_SAMPLES; i++) {
        const { y } = path.at((duration * i) / SEAT_SAMPLES, hips);
        stand = Math.max(stand, y);
        sit = Math.min(sit, y);
      }
      return [clip, { stand, sit }];
    }),
  ) as Record<BoardingClip, { stand: number; sit: number }>;

  function sync(player: Player, prev: Snapshot, alpha: number, dt: number, dead: boolean, boarding: BoardingPose | null): void {
    const t = player.body.translation();
    const r = player.body.rotation();
    currentPosition.set(t.x, t.y, t.z);
    currentQuaternion.set(r.x, r.y, r.z, r.w);
    lastPosition.copy(root.position);
    root.position.lerpVectors(prev.position, currentPosition, alpha);
    root.quaternion.slerpQuaternions(prev.quaternion, currentQuaternion, alpha);
    if (dt <= 0) return;
    if (boarding) {
      // While boarding, the player's body follows the clip's hips in the clip's own frame, so the model is shifted back under it.
      model.hipsPaths[boarding.clip].at(boarding.time, hips);
      const { stand, sit } = seatRange[boarding.clip];
      const seated = Math.min(Math.max((stand - hips.y) / (stand - sit), 0), 1);
      body.rotation.y = 0;
      body.position.set(-hips.x, footY - seated * (sit - cfg.car.seatHipsHeight), -hips.z);
      lift = 0;
      speed = 0;
      animator.board(boarding.clip, boarding.time, dt);
      return;
    }
    // The Mixamo character faces +Z; the player's forward is -Z.
    body.rotation.y = Math.PI;
    body.position.x = 0;
    body.position.z = 0;
    const travelled = Math.hypot(root.position.x - lastPosition.x, root.position.z - lastPosition.z);
    const frameSpeed = Math.min(travelled / dt, MAX_TRACKED_SPEED);
    speed += (frameSpeed - speed) * Math.min(1, SPEED_SMOOTHING * dt);
    const clip = animator.update({ motion: player.motion, stunned: player.stunned, dead, rising: player.velocity.y > RISING_SPEED, speed }, dt);
    lift += ((clip === 'swim' ? SWIM_LIFT : 0) - lift) * Math.min(1, LIFT_RATE * dt);
    body.position.y = footY + lift;
  }

  return { root, sync };
}
