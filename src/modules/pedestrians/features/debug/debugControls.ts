import type GUI from 'lil-gui';
import { addConfigFields, addSourceOnlyNote } from '../../../../shared/debug/configFields';
import { defaultPedestrianConfig } from '../../config';

const SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set(['capsule']);

export function addDebugControls(gui: GUI, { pedestrians }: { pedestrians: { readonly activeCount: number; readonly deadCount: number } | null }): { update(): void } | null {
  if (!pedestrians) return null;
  const folder = gui.addFolder('Pedestrians');
  const options = { active: '0', dead: '0' };
  folder.add(options, 'active').name('Active').disable().listen();
  folder.add(options, 'dead').name('Dead').disable().listen();
  addConfigFields(folder, defaultPedestrianConfig, structuredClone(defaultPedestrianConfig), '', SOURCE_ONLY_PATHS);
  addSourceOnlyNote(folder, defaultPedestrianConfig, SOURCE_ONLY_PATHS, 'pedestrians/config.ts');
  return {
    update() {
      options.active = String(pedestrians.activeCount);
      options.dead = String(pedestrians.deadCount);
    },
  };
}
