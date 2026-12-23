/**
 * La pila viva de lo que flota, y quien escucha por todos: UN clic y UN Esc por
 * ventana, puestos al arrancar y en captura, no al abrir cada menú. De ahí sale
 * lo demás: el clic que abre un menú nunca lo cierra, el que lo cierra se puede
 * quedar aquí en vez de pintar un clip, y cada ventana (la principal o un editor
 * sacado a la suya) mira solo lo que tiene encima.
 *
 * Qué se cierra lo decide `stack.ts`; esto traduce el evento y obedece.
 */

import { elementsAt } from '../elements-at';
import { installTips } from '../tip-host';
import { DRAG_PX, dropped, escapeCloses, hangsFrom, pressCloses, type CloseReason, type Layer, type Press } from './stack';

export interface Live extends Layer {
  el: HTMLElement;
  /** De quién cuelga: su botón, su fila o lo que se señaló. */
  anchor: Element | null;
  /** El botón que lo alterna, o null. */
  trigger: Element | null;
  /** Quién tenía el foco: a él vuelve al cerrar. Null, a la app. */
  back: Element | null;
  close: (reason: CloseReason) => void;
}

const live: Live[] = [];
let ids = 0;
export const nextLayerId = (): number => ++ids;

const viewOf = (l: Live): Window | null => l.el.ownerDocument.defaultView;
const layersOf = (view: Window): Live[] => live.filter((l) => viewOf(l) === view);
/** La capa de más arriba que cumple algo. */
const topmost = (layers: readonly Live[], test: (l: Live) => boolean): Live | undefined => [...layers].reverse().find(test);

/** Apila una capa; devuelve cómo quitarla. */
export function pushLayer(layer: Live): () => void {
  const view = viewOf(layer);
  // Un menú a la vez: se quedan solo aquellos de los que cuelga, uno de otro.
  // Con el ratón los demás ya los cerró el clic; con el teclado, no.
  if (layer.kind === 'menu') {
    const kept = new Set<Live>();
    for (let at = layer.anchor, l; (l = live.find((x) => !kept.has(x) && x.el.contains(at))); at = l.anchor) kept.add(l);
    for (const l of [...live].reverse()) if (l.kind === 'menu' && viewOf(l) === view && !kept.has(l)) l.close('program');
  }
  live.push(layer);
  // Con algo abierto, la rueda no mueve lo de debajo: lo que señalaste sigue
  // donde estaba. Solo mientras dura, porque una escucha que puede frenar la
  // rueda obliga al navegador a preguntar antes de cada desplazamiento.
  if (layer.kind === 'menu') view?.addEventListener('wheel', holdWheel, { capture: true, passive: false });
  return () => {
    const at = live.indexOf(layer);
    if (at >= 0) live.splice(at, 1);
    if (view && !layersOf(view).some((l) => l.kind === 'menu')) view.removeEventListener('wheel', holdWheel, true);
  };
}

function holdWheel(e: WheelEvent): void {
  const path = e.composedPath();
  if (layersOf(e.currentTarget as Window).some((l) => path.includes(l.el))) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

/** ¿El foco está dentro de la capa, o en un submenú suyo? */
export function hasFocus(id: number, el: HTMLElement): boolean {
  const active = el.ownerDocument.activeElement;
  return el.contains(active) || live.some((l) => hangsFrom(live, l, id) && l.el.contains(active));
}

// ── Con qué se abrió ─────────────────────────────────────────────────────────

/** Lo que actúa al pulsarlo. Un lienzo no está: ahí el clic que cierra no hace nada más. */
const CONTROL = [
  'a', 'button', 'input', 'select', 'textarea', 'label', 'summary', 'option',
  '[contenteditable]:not([contenteditable=false])',
  ...['button', 'checkbox', 'combobox', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio',
    'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'textbox'].map((role) => `[role=${role}]`),
].join(',');

const FIELD = 'input:not([type=button],[type=checkbox],[type=color],[type=radio],[type=range],[type=reset],[type=submit]),textarea,[contenteditable]:not([contenteditable=false])';

/** ¿Se está escribiendo ahí? */
export const isField = (el: Element | null): boolean => el?.matches(FIELD) ?? false;

interface Gesture {
  by: 'mouse' | 'key';
  /** El botón pulsado; null con el botón derecho o dentro de un menú. */
  control: Element | null;
  /** Quién tenía el foco ANTES del gesto. */
  focus: Element | null;
  at: number;
  /** Con él se abrió algo. */
  opened?: boolean;
  /** Dónde y cuándo se pulsó; `held`, si el botón izquierdo sigue abajo. */
  press?: { x: number; y: number; at: number; held: boolean };
}

const gestures = new WeakMap<Window, Gesture>();
/** Pasado este tiempo desde el último gesto, lo que se abre lo abre el código. */
const GESTURE_MS = 1500;
/** El doble clic de Windows. */
const DOUBLE_MS = 500;

export interface Opener {
  /** `null`: no viene de un gesto reciente. */
  by: 'mouse' | 'key' | null;
  control: Element | null;
  /**
   * Adónde vuelve el foco al cerrar: a quien lo tenía antes del gesto. Con el
   * teclado es el botón; con el ratón no, y así el espacio sigue siendo Play en
   * vez de «abrir el menú otra vez». A un campo de texto que se dejó al pulsar
   * en otro sitio no se vuelve.
   */
  back: Element | null;
}

export function opener(view: Window): Opener {
  const g = gestures.get(view);
  if (!g || performance.now() - g.at > GESTURE_MS) {
    return { by: null, control: null, back: ownerOfFocus(layersOf(view), view.document.activeElement) };
  }
  g.opened = true;
  return { by: g.by, control: g.control?.isConnected ? g.control : null, back: g.by === 'mouse' && isField(g.focus) ? null : g.focus };
}

/** Devuelve el foco. Si ya no hay a quién, lo suelta: la tecla siguiente es de la app. */
export function giveBack(to: Element | null, el: HTMLElement): void {
  if (to?.isConnected && !el.contains(to)) (to as HTMLElement).focus?.({ preventScroll: true });
  const active = el.ownerDocument.activeElement as HTMLElement | null;
  if (active && active !== to) active.blur();
}

/** Quien tenía el foco, saltándose los menús abiertos: esos lo tienen prestado. */
function ownerOfFocus(layers: readonly Live[], active: Element | null): Element | null {
  let owner = active;
  for (const l of [...layers].reverse()) if (l.kind === 'menu' && l.el.contains(owner)) owner = l.back;
  return owner;
}

// ── Las escuchas, una vez por ventana ────────────────────────────────────────

const installed = new WeakSet<Window>();

/** Se llama al arrancar cada ventana, antes de que nadie más escuche en ella. */
export function installOverlays(view: Window): void {
  if (installed.has(view)) return;
  installed.add(view);
  const doc = view.document;
  // Antes que nadie: el clic que se queda un menú también quita el globo.
  installTips(view, (target) => {
    const menus = layersOf(view).filter((l) => l.kind === 'menu');
    return menus.length > 0 && !menus.some((l) => l.el.contains(target));
  });

  // El clic que cierra se queda aquí ENTERO: soltar, clic y clic derecho también.
  let eating = false;
  let timer = 0;
  const eat = (e: Event): void => {
    if (!eating) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // El clic y el menú contextual llegan justo después de soltar.
    if (e.type === 'pointerup' || e.type === 'pointercancel') timer = view.setTimeout(() => { eating = false; }, 30);
  };
  for (const type of ['pointerup', 'pointercancel', 'mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu']) {
    view.addEventListener(type, eat, true);
  }

  // Un menú que se abrió al BAJAR el botón se recorre sin soltarlo, y donde se
  // suelta se elige.
  view.addEventListener('pointerup', (e) => {
    const g = gestures.get(view);
    if (!g) return;
    g.at = performance.now();
    const { press } = g;
    if (!press?.held) return;
    press.held = false;
    const menus = layersOf(view).filter((l) => l.kind === 'menu');
    if (!g.opened || menus.length === 0) return;
    const at = elementsAt(doc, e.clientX, e.clientY)[0] ?? null;
    const within = menus.some((l) => l.el.contains(at));
    const row = within ? at!.closest(CONTROL) : null;
    const on = row ? 'row' : within ? 'menu' : menus.some((l) => l.trigger?.contains(at)) ? 'trigger' : 'outside';
    const verdict = dropped({ ms: g.at - press.at, px: Math.hypot(e.clientX - press.x, e.clientY - press.y), on });
    if (verdict === 'pick') row!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    else if (verdict === 'close') dismiss('outside');
    else return;
    // Falta el clic del navegador, que sería para lo que haya debajo.
    eating = true;
    timer = view.setTimeout(() => { eating = false; }, 30);
  }, true);

  // Lo que se abre al BAJAR el botón ya tiene el foco cuando llega este evento,
  // y el navegador se lo quitaría para dárselo a lo pulsado.
  view.addEventListener('mousedown', (e) => {
    if (gestures.get(view)?.opened) e.preventDefault();
  }, true);

  view.addEventListener('pointerdown', (e) => {
    view.clearTimeout(timer);
    eating = false;
    const path = e.composedPath();
    // Sin `instanceof`: en una ventana suelta los nodos son de otro mundo.
    const target = path.find((n) => (n as Node).nodeType === 1) as Element | undefined;
    const control = target?.closest(CONTROL) ?? null;
    const primary = e.button === 0;
    const layers = layersOf(view);
    const inside = topmost(layers, (l) => path.includes(l.el));
    const now = performance.now();
    const last = gestures.get(view);
    // El segundo clic de un doble clic cae en la fila que acaba de salir ahí debajo.
    // Nadie la ha elegido.
    if (inside?.kind === 'menu' && last?.opened && last.press && now - last.press.at < DOUBLE_MS && Math.hypot(e.clientX - last.press.x, e.clientY - last.press.y) < DRAG_PX) {
      eating = true;
      return eat(e);
    }
    gestures.set(view, {
      by: 'mouse',
      control: primary && inside?.kind !== 'menu' ? control : null,
      focus: ownerOfFocus(layers, doc.activeElement),
      at: now,
      press: { x: e.clientX, y: e.clientY, at: now, held: primary },
    });
    if (layers.length === 0) return;

    const pressed = topmost(layers, (l) => l.trigger !== null && path.includes(l.trigger));
    const press: Press = {
      inside: inside?.id ?? null,
      trigger: pressed?.id ?? null,
      on: control ? 'control' : target?.tagName === 'CANVAS' ? 'canvas' : 'ground',
      primary,
    };
    const { close, consume } = pressCloses(layers, press);
    for (const id of close) layers.find((l) => l.id === id)?.close(primary && id === press.trigger ? 'toggle' : 'outside');
    if (consume) {
      eating = true;
      eat(e);
    }
  }, true);

  /** Un Esc que se quedó un campo de dentro: no puede seguir hasta el editor. */
  let spent: Event | null = null;

  view.addEventListener('keydown', (e) => {
    // Las teclas de una ventana suelta llegan reenviadas a la principal: allí
    // ya se decidió qué cerraban (ver `bridgeKeys`).
    if (!e.isTrusted) return;
    eating = false;
    const active = doc.activeElement;
    const layers = layersOf(view);
    const holder = topmost(layers, (l) => l.el.contains(active));
    const presses = e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp';
    gestures.set(view, {
      by: 'key',
      control: presses && holder?.kind !== 'menu' ? active?.closest('button,[role=button]') ?? null : null,
      focus: ownerOfFocus(layers, active),
      at: performance.now(),
    });
    if (layers.length === 0 || e.isComposing) return;

    if ((e.key === 'Enter' || e.key === ' ') && active) {
      const own = topmost(layers, (l) => l.trigger === active);
      if (!own) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      own.close('toggle');
      return;
    }

    // Una lista de valores abierta se cierra ella.
    if (e.key !== 'Escape' || doc.querySelector('select:open')) return;
    // Con una hoja modal delante, lo que quedó detrás no cuenta: es de ella.
    const reach = doc.querySelector('dialog:modal') ? layers.filter((l) => l.el.closest('dialog:modal')) : layers;
    const layer = reach.find((l) => l.id === escapeCloses(reach, holder?.id ?? null));
    if (!layer) return;
    const typing = isField(active);
    // El Esc de un campo que no es de aquí (el tempo, un nombre) es del campo.
    if (typing && !holder && layer.kind !== 'menu') return;
    if (layer === holder && (active?.matches('[data-escape=own]') || (typing && layer.kind === 'panel'))) {
      // Escribiendo en un panel, o cambiando un nombre dentro de un menú, el
      // primer Esc deja el campo, que puede deshacer lo escrito; el segundo cierra.
      spent = e;
      view.setTimeout(() => {
        const now = doc.activeElement;
        if (layer.el.isConnected && (now === active || now === doc.body)) focusSurface(layer.el);
      }, 0);
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    layer.close('escape');
  }, true);

  // En burbuja y la primera de la ventana: después del campo, antes que nadie.
  view.addEventListener('keydown', (e) => {
    if (e === spent) e.stopImmediatePropagation();
  });

  const dismiss = (reason: CloseReason): void => {
    for (const l of layersOf(view).reverse()) if (l.kind === 'menu') l.close(reason);
  };
  view.addEventListener('blur', () => {
    // El selector de color o de archivo del sistema también se lleva el foco:
    // cerrar el menú que lo abrió lo mataría a él.
    if (doc.activeElement?.matches('input[type=color],input[type=file],select')) return;
    dismiss('blur');
  });
  view.addEventListener('resize', () => dismiss('program'));
}

/** Lleva el foco a la superficie de una capa: ninguna fila queda resaltada. */
export function focusSurface(el: HTMLElement): void {
  const surface = el.matches('[tabindex]') ? el : el.querySelector<HTMLElement>('[tabindex]');
  surface?.focus({ preventScroll: true });
}
