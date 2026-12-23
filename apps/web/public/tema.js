/* global addEventListener, document, localStorage, matchMedia, navigator */
// Lo único que se ejecuta antes de pintar. Pone el tema elegido en el pie, o el
// del sistema, y dice si esto es un móvil, donde el programa no se instala.
(() => {
  const raiz = document.documentElement;
  const oscuro = matchMedia('(prefers-color-scheme: dark)');
  const poner = () => {
    let elegido = null;
    try {
      elegido = localStorage.getItem('orbit-tema');
    } catch {
      // Sin permiso para guardar, manda el sistema.
    }
    raiz.dataset.theme = elegido === 'light' || elegido === 'dark' ? elegido : oscuro.matches ? 'dark' : 'light';
  };
  poner();
  oscuro.addEventListener('change', poner);
  addEventListener('orbit-tema', poner);
  if (matchMedia('(pointer: coarse)').matches && !/Windows/.test(navigator.userAgent)) raiz.dataset.lejos = '';
})();
