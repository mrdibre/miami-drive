import type GUI from 'lil-gui';
import { addConfigFields } from '../../../../shared/debug/configFields';
import { defaultCarConfig } from '../../config';
import type { LampId } from '../../model/damage';
import type { Vehicle } from '../../model/vehicle';
import type { CarDamage } from './carDamage';
import { defaultDamageConfig, type DamageConfig } from './config';

const DEBUG_HIT = 0.25;
const LAMP_LABELS: Record<LampId, string> = {
  headLeft: 'left headlight',
  headRight: 'right headlight',
  tailLeft: 'left tail light',
  tailRight: 'right tail light',
};
const LAMP_IDS = Object.keys(LAMP_LABELS) as LampId[];

export function addDamageDebugControls(
  carFolder: GUI,
  { carDamage, cfg, vehicle, drivenVehicle }: { carDamage: CarDamage; cfg: DamageConfig; vehicle: Vehicle; drivenVehicle(): Vehicle },
): { folder: GUI; update(): void } {
  const folder = carFolder.addFolder('Damage');
  const readout = { condition: '1.00', lamps: '-', toe: '0.000 / 0.000 rad' };
  folder.add(readout, 'condition').name('Condition').disable().listen();
  folder.add(readout, 'lamps').name('Broken lights').disable().listen();
  folder.add(readout, 'toe').name('Toe L / R').disable().listen();
  folder.add({ hit: () => carDamage.hit(drivenVehicle(), DEBUG_HIT, 0, 0) }, 'hit').name('Damage +25%');
  folder.add({ repair: () => drivenVehicle().repair() }, 'repair').name('Repair');
  addConfigFields(folder, cfg, structuredClone(defaultDamageConfig));
  addConfigFields(folder.addFolder('Engine'), vehicle.cfg.damage, structuredClone(defaultCarConfig.damage), 'damage');

  return {
    folder,
    update() {
      const { condition, broken, toe } = drivenVehicle().damage;
      readout.condition = condition.toFixed(2);
      readout.lamps = LAMP_IDS.filter((id) => broken[id]).map((id) => LAMP_LABELS[id]).join(', ') || '-';
      readout.toe = `${toe.left.toFixed(3)} / ${toe.right.toFixed(3)} rad`;
    },
  };
}
