import GUI from 'lil-gui';
import type { GameClock } from '../../../../shared/time/gameClock';
import { isEditableTarget } from '../../../../shared/input/input';
import type { Sky } from '../../../environment';

const TOGGLE_CODE = 'Backquote';

export function createDebugPanel({ clock, sky }: { clock: GameClock; sky: Sky }): { gui: GUI; update(): void } {
  const gui = new GUI({ title: 'Debug (`)' }).hide();

  const time = gui.addFolder('Time');
  const hourProxy = {
    get hour() {
      return clock.hour;
    },
    set hour(value: number) {
      clock.setHour(value);
    },
  };
  time.add(hourProxy, 'hour', 0, 24, 0.01).name('Hour').listen();
  time.add(clock, 'timeScale', 0, 100, 0.1).name('Time scale');
  time.add(clock, 'dayOfYear', 1, 365, 1).name('Day of year').listen();
  const sunReadout = { elevation: '' };
  time.add(sunReadout, 'elevation').name('Sun elevation').disable().listen();

  let visible = false;
  window.addEventListener('keydown', (event) => {
    if (event.code !== TOGGLE_CODE || event.repeat || isEditableTarget(event.target)) return;
    visible = !visible;
    gui.show(visible);
  });

  return {
    gui,
    update() {
      sunReadout.elevation = `${sky.sunElevationDeg.toFixed(1)}°`;
    },
  };
}
