import type GUI from 'lil-gui';
import { addConfigFields, addSourceOnlyNote } from '../../../../shared/debug/configFields';
import type { Health, HealthConfig, ImpactCurve } from '../../../../shared/health/health';
import { defaultPlayerConfig } from '../../config';

const SOURCE_ONLY_PATHS: ReadonlySet<string> = new Set(['capsule']);
const DEBUG_HURT = 25;

interface PlayerHealthDebugConfig {
  health: HealthConfig;
  carHit: ImpactCurve;
  blast: { lethalRadius: number; harmRadius: number };
  crash: ImpactCurve;
}

export function addDebugControls(
  gui: GUI,
  { launchCarAtPlayer, playerHealth }: { launchCarAtPlayer(): void; playerHealth: { health: Health; cfg: PlayerHealthDebugConfig; hurt(amount: number): void } },
): void {
  const folder = gui.addFolder('Player').close();
  addConfigFields(folder, defaultPlayerConfig, structuredClone(defaultPlayerConfig), '', SOURCE_ONLY_PATHS);
  addSourceOnlyNote(folder, defaultPlayerConfig, SOURCE_ONLY_PATHS, 'player/config.ts');
  folder.add({ launch: launchCarAtPlayer }, 'launch').name('Launch a car at the player');
  const healthFolder = folder.addFolder('Health');
  healthFolder.add(playerHealth.health, 'value').name('Health').decimals(0).disable().listen();
  healthFolder.add({ hurt: () => playerHealth.hurt(DEBUG_HURT) }, 'hurt').name(`Hurt ${DEBUG_HURT}`);
  healthFolder.add({ heal: () => playerHealth.health.refill() }, 'heal').name('Heal');
  addConfigFields(healthFolder, playerHealth.cfg, structuredClone(playerHealth.cfg));
}
