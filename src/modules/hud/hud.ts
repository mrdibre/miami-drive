import { palette } from '../../shared/theme/palette';
import { createHealthBar } from './healthBar';
import { formatClock, formatSpeedKmh, gearLabel } from './hudFormat';
import './hud.css';

const UPDATE_INTERVAL_MS = 100;

interface HudState {
  speedMs: number;
  gear: number | null;
  hour: number;
  place: string;
  hint: string | null;
  health: number | null;
}

const HUD_COLORS = {
  '--hud-cream': palette.cream,
  '--hud-sunset': palette.sunsetOrange,
  '--hud-coral': palette.coral,
  '--hud-violet': palette.violet,
  '--hud-glass': palette.glass,
  '--hud-health': palette.healthBar,
};

function createPanel(root: HTMLElement, className: string): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  for (const [name, color] of Object.entries(HUD_COLORS)) element.style.setProperty(name, color);
  root.appendChild(element);
  return element;
}

export function createHud(root: HTMLElement): { update(state: HudState): void } {
  const element = createPanel(root, 'hud');
  element.innerHTML = `
    <div class="hud__place"></div>
    <div class="hud__speed"><span class="hud__speed-value"></span><span class="hud__speed-unit">km/h</span></div>
    <div class="hud__row">
      <span><span class="hud__gear-label">Marcha</span><span class="hud__gear"></span></span>
      <span class="hud__clock"></span>
    </div>`;
  const healthBar = createHealthBar(element);
  const hint = createPanel(root, 'hud-hint');
  hint.hidden = true;

  const place = element.querySelector<HTMLElement>('.hud__place')!;
  const speed = element.querySelector<HTMLElement>('.hud__speed-value')!;
  const gear = element.querySelector<HTMLElement>('.hud__gear')!;
  const clock = element.querySelector<HTMLElement>('.hud__clock')!;
  let lastUpdate = Number.NEGATIVE_INFINITY;

  return {
    update(state) {
      const now = performance.now();
      if (now - lastUpdate < UPDATE_INTERVAL_MS) return;
      lastUpdate = now;
      if (place.textContent !== state.place) place.textContent = state.place;
      speed.textContent = formatSpeedKmh(state.speedMs);
      gear.textContent = gearLabel(state.gear);
      clock.textContent = formatClock(state.hour);
      healthBar.update(state.health);
      hint.hidden = state.hint === null;
      if (state.hint !== null && hint.textContent !== state.hint) hint.textContent = state.hint;
    },
  };
}
