/** El transporte de la barra: siempre a la vista mientras algo suena. Dice qué suena, lo para y sube o baja el volumen. */

import { COMPAS } from '../anillo/compas';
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

  const rotulo = caja.querySelector('span')!;
  function decir(): void {
    const { beat, store } = sesion.estudio!;
    const { tempo } = store.project;
    // El de la página perdida no tiene nombre: lo hace quien la visita.
    rotulo.textContent = rotulo.dataset.sinNombre === undefined ? `${beat.nombre} · ${tempo} BPM` : `${tempo} BPM`;
    caja.style.setProperty('--vuelta', `${(COMPAS * 60) / tempo}s`);
  }
  let enchufado = false;
  sesion.alCambiar((estado) => {
    if (estado === 'sonando' && !enchufado) {
      enchufado = true;
      sesion.estudio!.store.subscribe(decir);
      decir();
    }
    caja.hidden = estado === 'parado';
    caja.toggleAttribute('data-gira', estado === 'sonando');
  });
}
