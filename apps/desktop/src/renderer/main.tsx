import { createRoot } from 'react-dom/client';
import { App } from '@orbit/ui';

const root = createRoot(document.getElementById('root')!);

// Con la letra ya cargada, los editores que pintan en un canvas no salen primero con la
// de Windows. Está en el disco y tarda milisegundos; si algo la retrasa, se arranca igual.
void Promise.race([
  document.fonts.load("13px 'Inter Variable'").catch(() => undefined),
  new Promise((go) => setTimeout(go, 300)),
]).then(() => root.render(<App />));
