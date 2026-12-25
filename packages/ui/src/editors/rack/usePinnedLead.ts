import { useLayoutEffect, type RefObject } from 'react';

/** Más estrecho que esto, fijar los nombres taparía los pasos. */
const ROOM = 520;

/**
 * Con 32 o 64 pasos el rack se desplaza de lado: dice al CSS si hay sitio para
 * dejar fijos nombres, perillas y barra (`data-pinned`) y si ya se ha desplazado
 * (`data-scrolled`), que es cuando lo fijo necesita fondo. Directo al elemento:
 * desplazarse no repinta el rack.
 *
 * Cuánto se ve lo mide el CSS (`cqw`), con la ventana de contenedor. Antes era una
 * variable en el rack: la heredaban sus 1700 elementos y estirar la ventana los
 * recalculaba todos en cada cuadro.
 */
export function usePinnedLead(ref: RefObject<HTMLElement | null>, ready: boolean): void {
  useLayoutEffect(() => {
    const rack = ref.current;
    const view = rack?.closest<HTMLElement>('.iw-body, .detached-fill');
    if (!ready || !rack || !view) return undefined;
    const onScroll = () => rack.toggleAttribute('data-scrolled', view.scrollLeft > 0);
    const measure = () => {
      rack.toggleAttribute('data-pinned', view.clientWidth >= ROOM);
      onScroll();
    };
    view.style.containerType = 'inline-size';
    measure();
    const size = new (rack.ownerDocument.defaultView ?? window).ResizeObserver(measure);
    size.observe(view);
    view.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      view.style.containerType = '';
      size.disconnect();
      view.removeEventListener('scroll', onScroll);
    };
  }, [ref, ready]);
}
