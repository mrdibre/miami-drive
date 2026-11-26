import type GUI from 'lil-gui';
import { addConfigFields, addSourceOnlyNote } from '../../../../shared/debug/configFields';
import { defaultPlayerConfig } from '../../config';

const SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set(['capsule']);

export function addDebugControls(gui: GUI, { launchCarAtPlayer }: { launchCarAtPlayer(): void }): void {
  const folder = gui.addFolder('Player').close();
  addConfigFields(folder, defaultPlayerConfig, structuredClone(defaultPlayerConfig), '', SOURCE_ONLY_PATHS);
  addSourceOnlyNote(folder, defaultPlayerConfig, SOURCE_ONLY_PATHS, 'player/config.ts');
  folder.add({ launch: launchCarAtPlayer }, 'launch').name('Lançar carro no jogador');
}
