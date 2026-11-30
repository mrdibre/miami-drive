export function createHealthBar(parent: HTMLElement): { update(health: number | null): void } {
  const element = document.createElement('div');
  element.className = 'hud__health';
  element.innerHTML = `
    <span class="hud__health-label">Health</span>
    <div class="hud__health-track"><div class="hud__health-fill"></div></div>`;
  parent.appendChild(element);
  const fill = element.querySelector<HTMLElement>('.hud__health-fill')!;

  return {
    update(health) {
      element.hidden = health === null;
      if (health !== null) fill.style.transform = `scaleX(${Math.max(0, Math.min(1, health))})`;
    },
  };
}
