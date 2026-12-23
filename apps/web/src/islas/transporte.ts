/** El transporte de la barra: siempre a la vista mientras algo suena. Para y sube o baja el volumen. */

import { sesion } from './sesion';

export function montarTransporte(caja: HTMLElement): void {
  const volumen = caja.querySelector('input')!;
  const llenar = () => volumen.style.setProperty('--lleno', `${volumen.valueAsNumber * 100}%`);
  llenar();
  volumen.addEventListener('input', () => {
    llenar();
    // Al cuadrado: la mitad del recorrido son -12 dB, que es como lo oye el oído.
    sesion.estudio?.volumen(volumen.valueAsNumber ** 2);
  });
  caja.querySelector('button')!.addEventListener('click', () => sesion.parar());
  sesion.alCambiar((estado) => {
    caja.hidden = estado === 'parado';
    caja.toggleAttribute('data-gira', estado === 'sonando');
  });
}
