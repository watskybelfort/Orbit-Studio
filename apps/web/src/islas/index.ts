/** Lo que se ejecuta en el navegador al abrir la página. El motor no viene aquí: se pide al ir a tocar. */

import type { Estudio } from '../estudio/estudio';

let estudio: Promise<Estudio> | null = null;
const abrir = () => (estudio ??= import('../estudio/estudio').then((m) => m.crearEstudio()));

const boton = document.querySelector<HTMLButtonElement>('#play');
let suena = false;

boton?.addEventListener('pointerenter', () => void abrir(), { once: true });
boton?.addEventListener('click', async () => {
  suena = !suena;
  boton.textContent = (suena ? boton.dataset.para : boton.dataset.play) ?? '';
  const e = await abrir();
  if (suena) await e.tocar();
  else e.parar();
});
