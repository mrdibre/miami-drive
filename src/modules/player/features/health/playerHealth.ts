import { blastDamage, createHealth, impactDamage, type Health } from '../../../../shared/health/health';
import type { Player } from '../../model/player';
import type { PlayerHealthConfig } from './config';

export interface PlayerHealth {
  readonly health: Health;
  readonly cfg: PlayerHealthConfig;
  hurt(amount: number): void;
  hitByCar(speed: number): void;
  caughtInBlast(blast: { x: number; z: number }): void;
  crashed(deltaV: number): void;
  step(dt: number): void;
}

export function createPlayerHealth(player: Player, cfg: PlayerHealthConfig, isImmune: () => boolean): PlayerHealth {
  const health = createHealth(cfg.health);
  const hurt = (amount: number) => {
    if (!isImmune()) health.hurt(amount);
  };
  return {
    health,
    cfg,
    hurt,
    hitByCar(speed) {
      hurt(impactDamage(speed, cfg.carHit, cfg.health.max));
    },
    caughtInBlast(blast) {
      const p = player.body.translation();
      const { lethalRadius, harmRadius } = cfg.blast;
      hurt(blastDamage(Math.hypot(p.x - blast.x, p.z - blast.z), lethalRadius, harmRadius, cfg.health.max));
    },
    crashed(deltaV) {
      hurt(impactDamage(deltaV, cfg.crash, cfg.health.max));
    },
    step(dt) {
      health.step(dt);
    },
  };
}
