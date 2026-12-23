/**
 * Qué cierra Esc y qué cierra un clic, decidido sobre datos: sin DOM.
 * La pila va de abajo (0) a arriba. Quien la lleva y escucha es `host.ts`.
 */

export type OverlayKind = 'menu' | 'popover' | 'panel' | 'dialog';

/** Por qué se cierra: `toggle` es su propio botón; `program`, el código. */
export type CloseReason = 'select' | 'escape' | 'outside' | 'toggle' | 'blur' | 'program';

export interface Layer {
  id: number;
  kind: OverlayKind;
  /** La capa de la que cuelga (un submenú, de su menú), o null. */
  parent: number | null;
  /**
   * `always`: aunque el foco esté fuera (menús, y paneles con cambios sin
   * aplicar, que Esc cancela). `inside`: solo con el foco dentro, para que el
   * panel del Autotune no le quite el Esc al editor en el que estás.
   */
  escape: 'always' | 'inside' | 'never';
  /** Un clic fuera lo cierra. */
  outside: boolean;
}

export interface Press {
  /** Capa donde cayó, o null si fue fuera de todas. */
  inside: number | null;
  /** Capa cuyo propio botón se pulsó, o null. */
  trigger: number | null;
  /** `canvas`: un lienzo. `control`: botón, campo o perilla. `ground`: el resto. */
  on: 'canvas' | 'control' | 'ground';
  /** Botón izquierdo, dedo o lápiz. */
  primary: boolean;
}

export interface Verdict {
  /** De arriba abajo. */
  close: number[];
  /** El gesto entero se queda aquí: nadie más lo ve. */
  consume: boolean;
}

/** Esc cierra UNA capa: la de más arriba que lo acepte. `focus` = la capa que tiene el foco. */
export function escapeCloses(stack: readonly Layer[], focus: number | null): number | null {
  for (let i = stack.length - 1; i >= 0; i--) {
    const layer = stack[i]!;
    if (layer.escape === 'always' || (layer.escape === 'inside' && layer.id === focus)) return layer.id;
  }
  return null;
}

/** ¿`layer` cuelga de `root`, directamente o por otro submenú? */
export function hangsFrom(stack: readonly Layer[], layer: Layer, root: number): boolean {
  for (let up = layer.parent; up !== null; up = stack.find((l) => l.id === up)?.parent ?? null) {
    if (up === root) return true;
  }
  return false;
}

export function pressCloses(stack: readonly Layer[], press: Press): Verdict {
  const closable = (layers: readonly Layer[]) => layers.filter((l) => l.outside).map((l) => l.id).reverse();

  // Su botón lo cierra, y se queda el gesto: si no, el mismo clic lo volvería
  // a abrir (hay botones que abren al pulsar, al soltar y que alternan). Vale
  // también para un panel, que con un clic fuera no se va.
  if (press.primary && press.trigger !== null) {
    const at = stack.findIndex((l) => l.id === press.trigger);
    if (at >= 0) return { close: [...closable(stack.slice(at + 1)), press.trigger], consume: true };
  }

  let close: number[];
  if (press.inside !== null) {
    // Dentro de una capa se va lo que tenga encima, menos sus propios submenús.
    const root = press.inside;
    const at = stack.findIndex((l) => l.id === root);
    close = closable(stack.slice(at + 1).filter((l) => !hangsFrom(stack, l, root)));
  } else {
    // Un diálogo es una frontera: el clic en su velo cierra lo que tenga
    // encima y, si no hay nada, el diálogo. Nunca lo que quedó debajo.
    const wall = stack.map((l) => l.kind).lastIndexOf('dialog');
    close = closable(stack.slice(wall + 1));
    if (close.length === 0 && wall >= 0 && stack[wall]!.outside) close = [stack[wall]!.id];
  }

  // El clic que cierra no puede además pintar un clip, borrar una nota o soltar
  // la selección. En un botón o una perilla sí: cierra y actúa, de una vez. Y el
  // derecho sobre el fondo pasa, para abrir el menú de lo que señala.
  const lands = press.on === 'control' || (press.on === 'ground' && !press.primary);
  return { close, consume: close.length > 0 && !lands };
}

/** Desde aquí el ratón se ha movido. */
export const DRAG_PX = 6;
/** Más corto que esto es un clic, y un clic a la carrera se corre un poco. */
const CLICK_MS = 250;
const SLIP_PX = 24;

/** Cómo se soltó el botón con el que se abrió un menú. `trigger`: encima de un botón con su menú abierto. */
export interface Drop {
  ms: number;
  px: number;
  on: 'row' | 'menu' | 'trigger' | 'outside';
}

/** Qué pasa al soltar: se elige esa fila, se cierra todo o el menú se queda abierto. */
export function dropped({ ms, px, on }: Drop): 'pick' | 'close' | 'stay' {
  if (px < (ms < CLICK_MS ? SLIP_PX : DRAG_PX)) return 'stay';
  return on === 'row' ? 'pick' : on === 'outside' ? 'close' : 'stay';
}
