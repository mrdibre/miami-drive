import '@fontsource/inter/400.css';
import '@fontsource/inter/700.css';
import '@fontsource/poiret-one/400.css';
import { startGame } from './game';
import { CityLoadError } from './world/cityData';
import { showFatalError } from './ui/fatalError';

const host = document.getElementById('app')!;

startGame(host).catch((error: unknown) => {
  const message =
    error instanceof CityLoadError
      ? 'Não foi possível carregar a cidade. Recarregue a página.'
      : 'Não foi possível iniciar o gráfico 3D. Use a versão mais recente do Chrome.';
  showFatalError(error, message);
});
