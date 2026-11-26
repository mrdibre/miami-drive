import { palette } from '../../shared/theme/palette';
import './hud.css';

export function createAttribution(root: HTMLElement, text: string): void {
  const element = document.createElement('div');
  element.className = 'attribution';
  element.style.setProperty('--attribution-cream', palette.cream);
  element.textContent = text;
  root.appendChild(element);
}
