/**
 * Del logo al estudio.
 *
 * La página nace con todo invisible (`renderer/index.html` de la app de escritorio) y
 * detrás se ve el logo de la ventana. La página pone el suyo, igual, justo encima; así el
 * de la ventana se puede quitar, y el fundido a la app es cosa de la página. Lo único que
 * esconde la app es que el logo exista: quitarlo basta para verla.
 */

/** Con qué versión se ha dibujado ya la app en este PC. */
const DRAWN_KEY = 'orbit.drawn';

const bootLogo = (): HTMLElement | null => document.getElementById('boot-logo');

/**
 * Pone el logo de la página, que nace oculto. Se llama cuando la ventana ya mide lo que va
 * a medir: antes saldría en el centro de otra ventana más pequeña, al lado del bueno.
 */
export function showBootLogo(size: { width: number; height: number } | null): void {
  const logo = bootLogo();
  if (size) {
    logo?.style.setProperty('--w', `${size.width}px`);
    logo?.style.setProperty('--h', `${size.height}px`);
  }
  logo?.removeAttribute('hidden');
}

/**
 * Espera a que ese logo esté en la pantalla. La ventana enseña el suyo debajo hasta que
 * se aplica el tema (main/boot-logo.ts): aplicarlo antes dejaría un hueco sin logo.
 */
export async function bootLogoPainted(): Promise<void> {
  if (!bootLogo()) return;
  await new Promise<void>((resolve) => {
    new PerformanceObserver((list) => {
      if (list.getEntriesByName('first-contentful-paint').length > 0) resolve();
    }).observe({ type: 'paint', buffered: true });
    setTimeout(resolve, 3000); // minimizada no pinta, y la app no puede depender de esto
  });
}

/**
 * Se va el logo y entra la app. Es una transición de la página entera: así entra a la vez
 * lo que haya encima (la pantalla de inicio es un diálogo, y no hereda la opacidad de
 * nadie). Llamarlo otra vez no hace nada.
 */
export function dismissBootLogo(): void {
  const logo = bootLogo();
  if (!logo || logo.dataset['leaving'] !== undefined) return;
  const shown = (): void => void performance.mark('orbit:shown'); // lo mide tools/qa/arranque.mjs
  performance.mark('orbit:ready');
  if (document.documentElement.dataset['motion'] === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    logo.remove();
    shown();
    return;
  }
  const fade = (): void => {
    const transition = document.startViewTransition(() => logo.remove()); // los 220 ms, en renderer/index.html
    transition.ready.catch(() => undefined); // minimizada no hay fundido: se quita y ya
    void transition.finished.finally(shown);
  };
  if (localStorage.getItem(DRAWN_KEY) === navigator.userAgent) {
    logo.dataset['leaving'] = '';
    fade();
    return;
  }
  // La primera vez, la gráfica tarda medio segundo en preparar cómo se dibuja la app. Que
  // lo haga con el logo quieto delante, y no parando el fundido a la mitad.
  localStorage.setItem(DRAWN_KEY, navigator.userAgent);
  logo.dataset['leaving'] = 'first';
  requestAnimationFrame(() => requestAnimationFrame(fade));
}
