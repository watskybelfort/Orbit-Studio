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

/**
 * Una sección que se trae al acercarse a ella. Si alguien pulsa algo suyo antes
 * de que llegue, el clic no se pierde: se repite en cuanto está montada.
 */
const alAcercarse = (id: string, traer: () => Promise<(el: HTMLElement) => void>) => montar(id, (el) => {
  let pulsado: HTMLElement | null = null;
  const guardar = (e: Event) => { pulsado = (e.target as Element).closest('button'); };
  el.addEventListener('click', guardar);
  const ojo = new IntersectionObserver(([e]) => {
    if (!e!.isIntersecting) return;
    ojo.disconnect();
    traer().then((isla) => {
      el.removeEventListener('click', guardar);
      isla(el);
      pulsado?.click();
    }, () => ojo.observe(el));
  }, { rootMargin: '100% 0px' });
  ojo.observe(el);
});

montar('anillo', montarAnillo);
montar('transporte', montarTransporte);
montar('tema', montarTema);
document.querySelectorAll<HTMLButtonElement>('.enviar').forEach(montarEnviar);
alAcercarse('voz', () => import('./voz').then((m) => m.montarVoz));
alAcercarse('componer', () => import('./componer').then((m) => m.montarComponer));
alAcercarse('llevar', () => import('./llevar').then((m) => m.montarLlevar));
// Un enlace con un beat dentro (compositor/enlace.ts). Si no se entiende o no llega, la portada de siempre.
const aviso = document.getElementById('aviso');
if (aviso && location.hash.startsWith('#beat=')) {
  const beat = import('./llegada').then((m) => m.beatDelEnlace());
  sesion.empezarCon(beat);
  beat.then(() => sesion.preparar()).then(() => {
    if (sesion.estado !== 'parado') return;
    aviso.textContent = aviso.dataset.traido!;
    aviso.classList.remove('solo-voz');
  }).catch(() => undefined);
}

// Con el navegador ocioso, el motor va viniendo. Con ahorro de datos o una red lenta, espera a que alguien se acerque.
const red = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
if (document.getElementById('anillo') && !red?.saveData && !/2g/.test(red?.effectiveType ?? '')) {
  const luego = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500));
  addEventListener('load', () => luego(() => void sesion.preparar().catch(() => undefined)));
}
