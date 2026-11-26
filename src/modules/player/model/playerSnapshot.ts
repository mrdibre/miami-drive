import { Quaternion, Vector3 } from 'three/webgpu';
import type { Snapshot } from '../../vehicle';
import type { Player } from './player';

export interface PlayerSnapshot {
  readonly snapshot: Snapshot;
  capture(): void;
}

export function createPlayerSnapshot(player: Player): PlayerSnapshot {
  const snapshot: Snapshot = { position: new Vector3(), quaternion: new Quaternion() };
  return {
    snapshot,
    capture() {
      const t = player.body.translation();
      const r = player.body.rotation();
      snapshot.position.set(t.x, t.y, t.z);
      snapshot.quaternion.set(r.x, r.y, r.z, r.w);
    },
  };
}
