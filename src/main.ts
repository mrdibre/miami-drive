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
      ? 'Não foi possível carregar a cidade. Recarregue a página.'
      : 'Não foi possível iniciar o gráfico 3D. Use a versão mais recente do Chrome.';
  showFatalError(error, message);
});
