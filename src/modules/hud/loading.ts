import { palette } from '../../shared/theme/palette';
import './hud.css';

export function createLoadingOverlay(root: HTMLElement, text: string, modifier?: 'report'): { setText(text: string): void; remove(): void } {
  const element = document.createElement('div');
  element.className = modifier ? `loading loading--${modifier}` : 'loading';
  element.style.setProperty('--loading-cream', palette.cream);
  element.style.setProperty('--loading-glass', palette.glass);
  element.style.setProperty('--loading-sunset', palette.sunsetOrange);
  element.style.setProperty('--loading-coral', palette.coral);
  element.style.setProperty('--loading-violet', palette.violet);
  element.textContent = text;
  root.appendChild(element);
  return {
    setText: (value) => {
      element.textContent = value;
    },
    remove: () => element.remove(),
  };
}
