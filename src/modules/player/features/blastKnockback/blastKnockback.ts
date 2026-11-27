import type { PlayerConfig } from '../../config';
import type { Player } from '../../model/player';

export function knockBackFromBlast(player: Player, cfg: PlayerConfig, blast: { x: number; z: number; radius: number; speed: number }): void {
  const p = player.body.translation();
  const dx = p.x - blast.x;
  const dz = p.z - blast.z;
  const distance = Math.hypot(dx, dz);
  if (distance >= blast.radius) return;
  const speed = (blast.speed * (1 - distance / blast.radius)) / (distance || 1);
  player.knockBack(dx * speed, cfg.knockback.liftSpeed, dz * speed);
}
