/* global addEventListener, document, localStorage, matchMedia, navigator */
// Lo único que se ejecuta antes de pintar. Pone el tema elegido en el pie, o el
// del sistema, y dice dos cosas de quien visita: si está en un móvil, donde el
// programa no se instala, y si su idioma es el otro de la web.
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
    // La barra del navegador, en el móvil, del color de la página.
    for (const color of document.querySelectorAll('meta[name="theme-color"]')) color.media = color.dataset.tema === raiz.dataset.theme ? 'all' : 'not all';
  };
  poner();
  oscuro.addEventListener('change', poner);
  addEventListener('orbit-tema', poner);
  // Nunca se cambia de idioma sin preguntar: solo se destaca el enlace. Quien no habla ninguno de los dos, mejor en inglés.
  const suyo = navigator.languages.map((i) => i.slice(0, 2)).find((i) => i === 'es' || i === 'en') ?? 'en';
  if (suyo !== raiz.lang) raiz.dataset.otroIdioma = '';
  if (matchMedia('(pointer: coarse)').matches && !/Windows/.test(navigator.userAgent)) raiz.dataset.lejos = '';
})();
