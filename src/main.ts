import '@fontsource/inter/400.css';
import '@fontsource/inter/700.css';
import '@fontsource/poiret-one/400.css';
import { startGame } from './app/game';
import { CityLoadError } from './modules/city';
import { showFatalError } from './modules/hud';

const host = document.getElementById('app')!;

startGame(host).catch((error: unknown) => {
  const message =
    error instanceof CityLoadError
      ? 'The city could not be loaded. Reload the page.'
      : '3D graphics could not start. Use a recent version of Chrome.';
  showFatalError(error, message);
});
