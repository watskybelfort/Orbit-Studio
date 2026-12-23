/**
 * La salida: un fundido corto que nada espera.
 *
 * Al cerrar un menú, React saca su nodo del documento. Aquí ese MISMO nodo
 * vuelve a donde estaba, sin recibir ya clics ni foco, y se apaga. No es una
 * copia: conserva lo dibujado, el desplazamiento y lo escrito. Así sale igual
 * cualquier menú, sin que quien lo abre tenga que acordarse de nada.
 *
 * Cuánto dura lo dice `overlay.css` (`--ov-out`): cero en Clásico y con las
 * animaciones apagadas.
 */

const surfaceOf = (el: HTMLElement): HTMLElement => el.firstElementChild as HTMLElement;
const styleOf = (el: HTMLElement): CSSStyleDeclaration => el.ownerDocument.defaultView!.getComputedStyle(el);

/** Lo último que se fue de cada sitio, por el elemento del que colgaba. */
const leaving = new WeakMap<Element, HTMLElement>();

/** Sube con cada relevo: lo que se iba en ese mismo pintado ya no deja rastro. */
let relays = 0;

/** Lo que se abre releva en el sitio a lo que se cierra (de un menú de la barra al de al lado). */
export function relay(): void {
  relays++;
  // Si el otro es de otro componente, React lo quita justo después, y no antes.
  queueMicrotask(() => relays++);
}

/** Se llama con el nodo aún en su sitio, justo antes de que React lo quite. */
export function leaveFading(el: HTMLElement, from: Element | null): void {
  const host = el.parentElement;
  const surface = surfaceOf(el);
  const look = styleOf(surface);
  const ms = Number.parseFloat(look.getPropertyValue('--ov-out'));
  if (!host || !(ms > 0)) return;
  const { opacity, scale } = look;
  const easing = look.getPropertyValue('--ov-ease-out');
  const box = el.getBoundingClientRect();
  const scrolled = [surface, ...surface.querySelectorAll('*')].filter((n) => n.scrollTop > 0).map((n) => [n, n.scrollTop] as const);
  const turn = relays;
  queueMicrotask(() => {
    // Sigue ahí, lo relevó otro, o su ventana ya no está.
    if (el.isConnected || !host.isConnected || turn !== relays) return;
    el.inert = true;
    el.dataset['gone'] = '';
    el.style.cssText = `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
    // Si aún estaba entrando, se apaga con el tamaño que llevaba.
    surface.style.scale = scale;
    host.append(el);
    el.showPopover();
    for (const [n, top] of scrolled) n.scrollTop = top;
    const gone = () => el.remove();
    surface.animate({ opacity: [opacity, '0'] }, { duration: ms, easing, fill: 'forwards' }).finished.then(gone, gone);
    if (from) leaving.set(from, el);
  });
}

/** Se reabre lo que aún se estaba yendo: sigue desde donde iba, sin repetir la entrada. */
export function takeOver(el: HTMLElement, from: Element | null): void {
  const old = from && leaving.get(from);
  if (!old?.isConnected) return;
  // Antes de leer ningún estilo: leerlo ya pondría en marcha la entrada de este.
  el.dataset['instant'] = '';
  const { opacity } = styleOf(surfaceOf(old));
  old.remove();
  surfaceOf(el).animate({ opacity: [opacity, '1'] }, 100);
}
