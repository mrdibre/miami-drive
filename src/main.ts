import '@fontsource/inter/400.css';
import '@fontsource/inter/700.css';
import '@fontsource/poiret-one/400.css';
import { startGame } from './game';

const host = document.getElementById('app')!;

startGame(host).catch((error: unknown) => {
  console.error(error);
  document.body.textContent = 'Não foi possível iniciar o gráfico 3D. Use a versão mais recente do Chrome.';
});
