import { palette } from '../theme/palette';
import './hud.css';

export function createAttribution(root: HTMLElement): void {
  const element = document.createElement('div');
  element.className = 'attribution';
  element.style.setProperty('--attribution-cream', palette.cream);
  element.textContent = '© OpenStreetMap contributors';
  root.appendChild(element);
}
