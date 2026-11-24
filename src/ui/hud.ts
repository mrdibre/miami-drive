import { palette } from '../theme/palette';
import { formatClock, formatSpeedKmh, gearLabel } from './hudFormat';
import './hud.css';

const UPDATE_INTERVAL_MS = 100;

export interface HudState {
  speedMs: number;
  gear: number;
  hour: number;
}

export function createHud(root: HTMLElement): { update(state: HudState): void } {
  const element = document.createElement('div');
  element.className = 'hud';
  element.style.setProperty('--hud-cream', palette.cream);
  element.style.setProperty('--hud-sunset', palette.sunsetOrange);
  element.style.setProperty('--hud-coral', palette.coral);
  element.style.setProperty('--hud-violet', palette.violet);
  element.style.setProperty('--hud-glass', palette.glass);
  element.innerHTML = `
    <div class="hud__place">PISTA DE TESTES</div>
    <div class="hud__speed"><span class="hud__speed-value"></span><span class="hud__speed-unit">km/h</span></div>
    <div class="hud__row">
      <span><span class="hud__gear-label">Marcha</span><span class="hud__gear"></span></span>
      <span class="hud__clock"></span>
    </div>`;
  root.appendChild(element);

  const speed = element.querySelector<HTMLElement>('.hud__speed-value')!;
  const gear = element.querySelector<HTMLElement>('.hud__gear')!;
  const clock = element.querySelector<HTMLElement>('.hud__clock')!;
  let lastUpdate = Number.NEGATIVE_INFINITY;

  return {
    update(state) {
      const now = performance.now();
      if (now - lastUpdate < UPDATE_INTERVAL_MS) return;
      lastUpdate = now;
      speed.textContent = formatSpeedKmh(state.speedMs);
      gear.textContent = gearLabel(state.gear);
      clock.textContent = formatClock(state.hour);
    },
  };
}
