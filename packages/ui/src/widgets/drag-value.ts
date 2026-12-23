/**
 * La cuenta de un arrastre, sin DOM: la comparten la perilla, el fader y el
 * número (IOS-01 e IOS-02 de la auditoría 2026-12-23).
 *
 * Cada evento SUMA lo que se movió desde el anterior, a la velocidad que toca
 * en ese momento. Antes se recalculaba el arrastre entero con el divisor nuevo:
 * con el pan en 0,600, pulsar Mayús y mover un píxel lo dejaba en 0,102. Así,
 * entrar y salir del modo fino cambia la velocidad, nunca el valor.
 *
 * Lo que se acumula (`raw`) va en crudo. El imán y el redondeo al paso se
 * aplican a lo que sale, no a lo acumulado: si no, un movimiento lento se
 * quedaría pegado para siempre.
 */

/** Píxeles de una perilla para ir de su mínimo a su máximo. */
export const KNOB_TRAVEL = 200;

/** Cuántas veces más despacio va el arrastre en fino. */
export const FINE_FACTOR = 6;

/** Radio del imán del valor neutro, en píxeles de arrastre. */
export const MAGNET_PX = 3;

/** Margen alrededor del pulgar que también lo agarra. */
export const THUMB_SLOP = 4;

export interface DragRule {
  /** Píxeles para recorrer una unidad de posición. */
  travel: number;
  /** `x`: se arrastra de lado, y a la derecha sube. Sin decirlo, en vertical. */
  axis?: 'x';
  /** Cuántas veces más despacio en fino (por defecto, `FINE_FACTOR`). */
  fine?: number;
  /** Límites de la posición: 0..1 si no se dicen. */
  min?: number;
  max?: number;
  /** Posición neutra que atrae (0 dB, el centro del pan). Sin ella no hay imán. */
  magnet?: number;
  /**
   * El control va pegado al puntero (el pulgar bajo el dedo): lo que se pasa
   * del tope hay que desandarlo. Sin esto, volver responde en el acto.
   */
  follow?: boolean;
}

export interface DragState {
  /** Posición acumulada, sin imán ni redondeo. */
  raw: number;
  /**
   * ¿Tira el imán? No mientras el valor esté dentro de su zona porque alguien
   * lo puso ahí a propósito (en fino, o ya estaba): ese valor no se le roba.
   */
  armed: boolean;
}

/** Ctrl, como en FL, o Mayús: el arrastre va fino. */
export function isFine(e: { shiftKey: boolean; ctrlKey: boolean }): boolean {
  return e.shiftKey || e.ctrlKey;
}

/** Alt y clic, o el botón central: valor de fábrica, como en FL. */
export function isFactoryClick(e: { button: number; altKey: boolean }): boolean {
  return e.button === 1 || (e.button === 0 && e.altKey);
}

const clampTo = (v: number, rule: DragRule): number => Math.min(rule.max ?? 1, Math.max(rule.min ?? 0, v));

function inMagnet(raw: number, rule: DragRule): boolean {
  return rule.magnet !== undefined && Math.abs(raw - rule.magnet) * rule.travel <= MAGNET_PX + 1e-6;
}

/** Fuera de la zona del imán, o clavado en el neutro: ahí sí puede tirar. */
function canArm(raw: number, rule: DragRule): boolean {
  return !inMagnet(raw, rule) || Math.abs(raw - rule.magnet!) < 1e-6;
}

/** El arrastre recién empezado, con el control donde está. */
export function beginDrag(position: number, rule: DragRule): DragState {
  return { raw: position, armed: canArm(position, rule) };
}

/** Suma un movimiento de `up` píxeles hacia donde crece el valor. */
export function dragBy(state: DragState, up: number, fine: boolean, rule: DragRule): DragState {
  const next = state.raw + up / (rule.travel * (fine ? (rule.fine ?? FINE_FACTOR) : 1));
  const raw = rule.follow ? next : clampTo(next, rule);
  return { raw, armed: fine ? canArm(raw, rule) : state.armed || canArm(raw, rule) };
}

/** Dónde queda el control: dentro de sus topes y, si toca, en el neutro. */
export function dragPosition(state: DragState, fine: boolean, rule: DragRule): number {
  if (!fine && state.armed && inMagnet(state.raw, rule)) return rule.magnet!;
  return clampTo(state.raw, rule);
}

// ── El fader ────────────────────────────────────────────────────────────────

export interface FaderBox {
  /** Posición del pulgar, 0..1 desde abajo. */
  position: number;
  /** Alto del carril y del pulgar, en píxeles. */
  height: number;
  thumb: number;
}

/**
 * ¿Cae `y` (desde arriba del carril) en el pulgar, con su margen?
 *
 * Se decide por geometría y no por a quién le llegó el clic: el pulgar llevaba
 * `pointer-events: none` en el CSS, así que preguntar por él no acertaba nunca y
 * el volumen saltaba +1,11 dB al agarrarlo por arriba.
 */
export function thumbHit(y: number, position: number, height: number, thumb: number): boolean {
  return Math.abs(y - (1 - position) * height) <= thumb / 2 + THUMB_SLOP;
}

/** Pulsar el fader: agarrar el pulgar lo deja donde estaba; el carril lo lleva ahí. */
export function faderPress(y: number, box: FaderBox): { grabbed: boolean; position: number } {
  if (thumbHit(y, box.position, box.height, box.thumb)) return { grabbed: true, position: box.position };
  return { grabbed: false, position: Math.min(1, Math.max(0, 1 - y / box.height)) };
}
