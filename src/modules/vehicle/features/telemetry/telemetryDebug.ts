import type GUI from 'lil-gui';
import { wheelGeometry } from '../../config';
import type { Vehicle } from '../../model/vehicle';
import type { Telemetry } from './telemetry';

const formatOrDash = (value: number | null, digits: number, unit: string) =>
  value === null ? '-' : `${value.toFixed(digits)} ${unit}`;

export function addTelemetryDebugControls(
  gui: GUI,
  { telemetry, vehicle, drivenVehicle }: { telemetry: Telemetry; vehicle: Vehicle; drivenVehicle(): Vehicle },
): { update(): void } {
  const folder = gui.addFolder('Telemetry');
  const readout = { zeroTo100: '-', brake100To0: '-', peakLateralG: '0.00 g', rpm: '0', grounded: '-' };
  folder.add(readout, 'zeroTo100').name('0-100 km/h').disable().listen();
  folder.add(readout, 'brake100To0').name('100-0 km/h').disable().listen();
  folder.add(readout, 'peakLateralG').name('Peak lateral').disable().listen();
  folder.add(readout, 'rpm').name('Engine rpm').disable().listen();
  folder.add(readout, 'grounded').name('Grounded wheels').disable().listen();
  folder.add({ reset: () => telemetry.resetPeaks() }, 'reset').name('Reset');

  const wheelIds = wheelGeometry(vehicle.cfg.wheels).map((g) => g.id);

  return {
    update() {
      const { zeroTo100s, brake100To0m, peakLateralG } = telemetry.readout();
      readout.zeroTo100 = formatOrDash(zeroTo100s, 2, 's');
      readout.brake100To0 = formatOrDash(brake100To0m, 1, 'm');
      readout.peakLateralG = `${peakLateralG.toFixed(2)} g`;
      const driven = drivenVehicle();
      readout.rpm = driven.drivetrain.rpm.toFixed(0);
      readout.grounded = wheelIds.filter((_, i) => driven.wheels[i].grounded).join(' ') || '-';
    },
  };
}
