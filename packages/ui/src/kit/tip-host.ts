/**
 * Los globos, enseñados: uno por ventana, delegado, para todos los `title` de la app.
 *
 * Mientras el puntero está sobre un control se le vacía el `title`, para que no salga
 * además el del sistema, y se le devuelve al salir. Vacío y no quitado: sin él, el
 * navegador enseñaría el de la caja que lo contiene. Si el control no tiene otro nombre,
 * mientras tanto lo lleva en `aria-label`.
 *
 * En Clásico no hace nada: salen los del sistema, como siempre.
 */

import { placeTip, saysMore, splitTip, tipWait } from './tips';
import './tip.css';

interface Held {
  el: HTMLElement;
  title: string;
  /** Se le puso `aria-label` porque no tenía otro nombre. */
  named: boolean;
}

const held = new WeakMap<Document, Held>();

/** El `title` de un control, lo tenga puesto o esté ahora en el globo. */
export function titleOf(el: Element | null): string | null {
  if (!el) return null;
  const now = held.get(el.ownerDocument);
  return now?.el === el ? now.title : el.getAttribute('title');
}

/** `blocked`: hay un menú abierto y ese control no es suyo. */
export function installTips(view: Window, blocked: (target: Element) => boolean): void {
  const doc = view.document;
  const at = { x: 0, y: 0 };
  let timer = 0;
  let goneAt = -Infinity;
  let bubble: HTMLElement | null = null;

  // React puede cambiar el `title` con el puntero encima: es el nuevo el que vale.
  const watch = new MutationObserver(() => {
    const now = held.get(doc);
    const title = now?.el.getAttribute('title');
    if (!now || !title) return;
    now.title = title;
    if (now.named) now.el.setAttribute('aria-label', title);
    now.el.setAttribute('title', '');
    if (bubble?.matches(':popover-open')) show();
  });

  const hide = (): void => {
    view.clearTimeout(timer);
    if (!bubble?.matches(':popover-open')) return;
    bubble.hidePopover();
    goneAt = performance.now();
  };

  const release = (): void => {
    hide();
    watch.disconnect();
    const now = held.get(doc);
    if (!now) return;
    held.delete(doc);
    // Si ya trae otro, lo acaba de poner React.
    if (!now.el.getAttribute('title')) now.el.setAttribute('title', now.title);
    if (now.named) now.el.removeAttribute('aria-label');
  };

  const show = (): void => {
    const now = held.get(doc);
    if (!now?.el.isConnected) return release();
    if (!saysMore(now.title, now.el.textContent ?? '', now.el.scrollWidth > now.el.clientWidth)) return hide();
    if (!bubble?.isConnected) {
      bubble = doc.createElement('div');
      bubble.className = 'popup tip';
      bubble.popover = 'manual';
      bubble.setAttribute('aria-hidden', 'true');
      doc.body.append(bubble);
    }
    const { text, key } = splitTip(now.title);
    bubble.replaceChildren(text);
    if (key) {
      const tail = doc.createElement('span');
      tail.className = 'tip__key';
      tail.textContent = key;
      bubble.append(tail);
    }
    if (!bubble.matches(':popover-open')) bubble.showPopover();
    const { x, y } = placeTip(
      now.el.getBoundingClientRect(),
      at,
      { w: bubble.offsetWidth, h: bubble.offsetHeight },
      { w: view.innerWidth, h: view.innerHeight },
      now.el.matches('[role^=menuitem], [role=option]'),
    );
    bubble.style.translate = `${x}px ${y}px`;
  };

  const take = (el: HTMLElement): void => {
    const title = el.getAttribute('title') ?? '';
    const named = !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !el.textContent?.trim();
    held.set(doc, { el, title, named });
    if (named) el.setAttribute('aria-label', title);
    el.setAttribute('title', '');
    watch.observe(el, { attributes: true, attributeFilter: ['title'] });
    timer = view.setTimeout(show, tipWait(performance.now() - goneAt));
  };

  view.addEventListener('pointerover', (e) => {
    const target = e.target as Element | null;
    if (e.pointerType === 'touch' || !target?.closest) return;
    at.x = e.clientX;
    at.y = e.clientY;
    const now = held.get(doc);
    const el = target.closest<HTMLElement>('[title]');
    if (now && now.el === el) return;
    if (now) release();
    if (!el?.title || !(el instanceof (view as Window & typeof globalThis).HTMLElement)) return;
    if (e.buttons !== 0 || doc.documentElement.dataset['style'] === 'classic' || blocked(el)) return;
    take(el);
  }, true);

  view.addEventListener('pointermove', (e) => {
    at.x = e.clientX;
    at.y = e.clientY;
  }, { capture: true, passive: true });

  // Pulsar, teclear o rodar lo quita, y no vuelve hasta salir y entrar.
  for (const type of ['pointerdown', 'keydown', 'wheel', 'dragstart'] as const) view.addEventListener(type, hide, { capture: true, passive: true });
  doc.documentElement.addEventListener('pointerleave', release);
  view.addEventListener('blur', release);
}
