/**
 * El dibujo del dial de la perilla, sin DOM: 270° que empiezan abajo a la
 * izquierda, y un arco que nace en el valor NEUTRO (IOS-04).
 *
 * Antes nacía siempre en el mínimo: con todos los paneos al centro, el
 * mezclador era una fila de medios arcos azules que no decían nada.
 */

/** Grados del dial en su mínimo; el máximo queda enfrente, a +135°. */
const START = -135;
const SWEEP = 270;

/** Ángulo de la aguja (0° arriba) para una posición 0..1. */
export function knobAngle(position: number): number {
  return START + position * SWEEP;
}

/**
 * El valor neutro: el que se pide o, si el recorrido va a los dos lados del
 * cero, el cero. `undefined` = no tiene, y el arco nace en el mínimo.
 */
export function neutralValue(
  min: number,
  max: number,
  neutral: number | undefined = min < 0 && max > 0 ? 0 : undefined,
): number | undefined {
  return neutral === undefined || neutral < min || neutral > max ? undefined : neutral;
}

/**
 * El arco, del neutro al valor, en grados y siempre de menor a mayor. `null` =
 * no hay arco: por debajo de medio grado, el extremo redondeado del trazo lo
 * convierte en una bolita suelta (C-24).
 */
export function knobSpan(position: number, neutral: number | undefined): { from: number; to: number } | null {
  const origin = neutral ?? 0;
  if (Math.abs(position - origin) * SWEEP < 0.5) return null;
  return { from: knobAngle(Math.min(position, origin)), to: knobAngle(Math.max(position, origin)) };
}

/** Un punto del círculo, a `deg` grados desde arriba. */
export function dialPoint(center: number, radius: number, deg: number): { x: number; y: number } {
  const a = ((deg - 90) * Math.PI) / 180;
  return { x: center + radius * Math.cos(a), y: center + radius * Math.sin(a) };
}

/** Un arco de circunferencia entre dos ángulos, en `d` de SVG. */
export function arcPath(center: number, radius: number, fromDeg: number, toDeg: number): string {
  const a = dialPoint(center, radius, fromDeg);
  const b = dialPoint(center, radius, toDeg);
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  return `M ${a.x} ${a.y} A ${radius} ${radius} 0 ${large} 1 ${b.x} ${b.y}`;
}

/** La pista entera. */
export function dialTrack(center: number, radius: number): string {
  return arcPath(center, radius, START, START + SWEEP);
}

/** Las medidas de perilla. Desde 36 cabe el valor debajo; la de 88 es la que manda en su ventana. */
export function dialSize(size: number): 22 | 28 | 36 | 44 | 88 {
  return size < 26 ? 22 : size < 30 ? 28 : size < 40 ? 36 : size < 60 ? 44 : 88;
}

export interface DialGeometry {
  /** Radio y grueso de la pista y del arco. */
  arc: number;
  stroke: number;
  /** Radio del cuerpo. */
  body: number;
  /** La aguja, medida desde el centro. */
  needleFrom: number;
  needleTo: number;
}

export function dialGeometry(size: number): DialGeometry {
  const stroke = size >= 60 ? 5 : size >= 32 ? 3 : 2.5;
  const arc = size / 2 - stroke / 2;
  const body = arc - stroke - 1;
  // En las pequeñas, la aguja casi entera: con la corta no se lee a dónde apunta.
  return size >= 32
    ? { arc, stroke, body, needleFrom: body * 0.42, needleTo: body - 2 }
    : { arc, stroke, body, needleFrom: body * 0.15, needleTo: body - 1 };
}
