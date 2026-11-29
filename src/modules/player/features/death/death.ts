import type { Health } from '../../../../shared/health/health';
import { palette } from '../../../../shared/theme/palette';
import type { PlayerConfig } from '../../config';

const OVERLAY_Z_INDEX = 100;

type Phase = 'idle' | 'collapsing' | 'fadingOut' | 'holding' | 'fadingIn';

export function createDeath({
  health,
  cfg,
  enterExitCar,
  respawn,
  root,
}: {
  health: Health;
  cfg: PlayerConfig['death'];
  enterExitCar: { eject(): void };
  respawn: { respawn(): void };
  root: HTMLElement;
}): { readonly active: boolean; update(dt: number): void } {
  const overlay = document.createElement('div');
  Object.assign(overlay.style, {
    position: 'fixed',
    inset: '0',
    background: palette.glass,
    opacity: '0',
    zIndex: String(OVERLAY_Z_INDEX),
    pointerEvents: 'none',
  });
  overlay.hidden = true;
  root.appendChild(overlay);
  let phase: Phase = 'idle';
  let elapsed = 0;

  const enter = (next: Phase) => {
    phase = next;
    elapsed = 0;
  };

  return {
    get active() {
      return phase !== 'idle';
    },
    update(dt) {
      if (phase === 'idle') {
        if (health.alive) return;
        enterExitCar.eject();
        overlay.hidden = false;
        enter('collapsing');
      } else {
        elapsed += dt;
      }
      if (phase === 'collapsing' && elapsed >= cfg.collapseSeconds) enter('fadingOut');
      if (phase === 'fadingOut' && elapsed >= cfg.fadeOutSeconds) enter('holding');
      if (phase === 'holding' && elapsed >= cfg.holdSeconds) {
        respawn.respawn();
        health.refill();
        enter('fadingIn');
      }
      if (phase === 'fadingIn' && elapsed >= cfg.fadeInSeconds) {
        overlay.hidden = true;
        enter('idle');
      }
      const opacity = phase === 'fadingOut' ? elapsed / cfg.fadeOutSeconds : phase === 'holding' ? 1 : phase === 'fadingIn' ? 1 - elapsed / cfg.fadeInSeconds : 0;
      overlay.style.opacity = String(opacity);
    },
  };
}
