import type GUI from 'lil-gui';
import { addConfigFields } from '../../../../shared/debug/configFields';
import { defaultBreakablesConfig } from './config';

export function addDebugControls(gui: GUI): void {
  const folder = gui.addFolder('Breakables').close();
  addConfigFields(folder, defaultBreakablesConfig, structuredClone(defaultBreakablesConfig));
}
