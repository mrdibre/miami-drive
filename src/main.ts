import '@fontsource/inter/400.css';
import '@fontsource/inter/700.css';
import '@fontsource/poiret-one/400.css';
import { startGame } from './game';
import { showFatalError } from './ui/fatalError';

const host = document.getElementById('app')!;

startGame(host).catch((error: unknown) => {
  showFatalError(error, 'Não foi possível iniciar o gráfico 3D. Use a versão mais recente do Chrome.');
});
