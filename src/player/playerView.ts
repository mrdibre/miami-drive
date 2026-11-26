import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three/webgpu';
import { palette } from '../shared/theme/palette';
import type { Snapshot } from '../vehicle/vehicleView';
import type { Player } from './player';
import type { PlayerConfig } from './playerConfig';

const MARKER_SIZE = { x: 0.18, y: 0.12, z: 0.1 };
const MARKER_CHEST_HEIGHT = 0.45;

export function createPlayerView(cfg: PlayerConfig): {
  root: Group;
  sync(player: Player, prev: Snapshot, alpha: number): void;
} {
  const root = new Group();
  const { radius, halfHeight } = cfg.capsule;
  root.add(new Mesh(new CapsuleGeometry(radius, halfHeight * 2, 6, 16), new MeshStandardMaterial({ color: palette.cream, roughness: 0.6 })));
  const marker = new Mesh(
    new BoxGeometry(MARKER_SIZE.x, MARKER_SIZE.y, MARKER_SIZE.z),
    new MeshStandardMaterial({ color: palette.coral, roughness: 0.4 }),
  );
  marker.position.set(0, MARKER_CHEST_HEIGHT, -radius);
  root.add(marker);

  root.traverse((object) => {
    object.castShadow = true;
    object.receiveShadow = true;
  });

  const currentPosition = new Vector3();
  const currentQuaternion = new Quaternion();

  function sync(player: Player, prev: Snapshot, alpha: number): void {
    const t = player.body.translation();
    const r = player.body.rotation();
    currentPosition.set(t.x, t.y, t.z);
    currentQuaternion.set(r.x, r.y, r.z, r.w);
    root.position.lerpVectors(prev.position, currentPosition, alpha);
    root.quaternion.slerpQuaternions(prev.quaternion, currentQuaternion, alpha);
  }

  return { root, sync };
}
