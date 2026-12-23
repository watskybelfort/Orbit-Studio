/** El control del pie. Quien pone el tema es `public/tema.js`; aquí solo se elige. */

const CLAVE = 'orbit-tema';

export function montarTema(caja: HTMLElement): void {
  let elegido = '';
  try {
    elegido = localStorage.getItem(CLAVE) ?? '';
  } catch {
    // Sin permiso para guardar no hay nada que recordar: el control no se enseña.
    return;
  }
  for (const opcion of caja.querySelectorAll('input')) {
    opcion.checked = opcion.value === elegido;
    opcion.addEventListener('change', () => {
      if (opcion.value) localStorage.setItem(CLAVE, opcion.value);
      else localStorage.removeItem(CLAVE);
      dispatchEvent(new Event(CLAVE));
    });
  }
  caja.hidden = false;
}
