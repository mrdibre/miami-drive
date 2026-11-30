import type GUI from 'lil-gui';
import { addConfigFields } from '../../../../shared/debug/configFields';
import type { Vehicle } from '../../model/vehicle';
import type { CarFire } from './carFire';
import { defaultFireConfig, type FireConfig } from './config';

export function addFireDebugControls(
  damageFolder: GUI,
  { carFire, cfg, drivenVehicle }: { carFire: CarFire; cfg: FireConfig; drivenVehicle(): Vehicle },
): void {
  damageFolder.add({ ignite: () => carFire.ignite(drivenVehicle()) }, 'ignite').name('Set on fire');
  addConfigFields(damageFolder.addFolder('Fire'), cfg, structuredClone(defaultFireConfig));
}
