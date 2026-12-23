/** Lo que se ejecuta en el navegador al abrir la página. El motor no viene aquí: se pide al ir a tocar. */

import { montarAnillo } from './beat';
import { montarEnviar } from './enviar';
import { sesion } from './sesion';
import { montarTema } from './tema';
import { montarTransporte } from './transporte';

const montar = <T extends HTMLElement>(id: string, isla: (el: T) => void) => {
  const el = document.getElementById(id) as T | null;
  if (el) isla(el);
};

montar('anillo', montarAnillo);
montar('transporte', montarTransporte);
montar('tema', montarTema);
montar('enviar', montarEnviar);

// Con el navegador ocioso, el motor va viniendo. Con ahorro de datos o una red lenta, espera a que alguien se acerque.
const red = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
if (document.getElementById('anillo') && !red?.saveData && !/2g/.test(red?.effectiveType ?? '')) {
  const luego = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500));
  addEventListener('load', () => luego(() => void sesion.preparar().catch(() => undefined)));
}
