import type GUI from 'lil-gui';
import { addConfigFields, addSourceOnlyNote } from '../../../../shared/debug/configFields';
import { defaultCarConfig } from '../../config';
import type { Vehicle } from '../../model/vehicle';

// Colliders and meshes are built once from these values; physics reads them per step, so a live edit would desync the two.
const SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set([
  'chassis.halfExtents',
  'wheels.wheelbase',
  'wheels.track',
  'wheels.radius',
  'wheels.mountHeight',
]);

export function addDebugControls(
  gui: GUI,
  { vehicle, fleet }: { vehicle: Vehicle; fleet: { applyMassProperties(): void } | null },
): GUI {
  const car = gui.addFolder('Car');
  const { assists, damage: _damage, ...tuning } = vehicle.cfg;
  const { assists: assistDefaults, damage: _damageDefaults, ...tuningDefaults } = structuredClone(defaultCarConfig);
  addConfigFields(car, tuning, tuningDefaults, '', SOURCE_ONLY_PATHS);
  addSourceOnlyNote(car, vehicle.cfg, SOURCE_ONLY_PATHS, 'vehicle/config.ts');
  const { chassis } = vehicle.cfg;
  car.onChange(({ object }) => {
    if (object !== chassis && object !== chassis.inertia) return;
    vehicle.applyMassProperties();
    fleet?.applyMassProperties();
  });

  const assistsFolder = gui.addFolder('Assists');
  addConfigFields(assistsFolder, assists, assistDefaults, 'assists', SOURCE_ONLY_PATHS);
  return car;
}
