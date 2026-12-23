/** El dibujo del dial de la perilla, sin DOM: 270° que empiezan abajo a la izquierda. */

/** Grados del dial en su mínimo; el máximo queda enfrente, a +135°. */
const START = -135;
const SWEEP = 270;

/** Ángulo de la aguja (0° arriba) para una posición 0..1. */
export function knobAngle(position: number): number {
  return START + position * SWEEP;
}

/**
 * ¿Hay arco que pintar? Por debajo de medio grado de recorrido (1/540 del
 * total) el trazo es un punto: el `stroke-linecap: round` lo convierte en una
 * bolita suelta en el arranque del dial (C-24).
 */
export function knobArcVisible(position: number): boolean {
  return position * SWEEP >= 0.5;
}

/** Un arco de circunferencia entre dos ángulos, en `d` de SVG. */
export function arcPath(cx: number, cy: number, r: number, fromDeg: number, toDeg: number): string {
  const a0 = ((fromDeg - 90) * Math.PI) / 180;
  const a1 = ((toDeg - 90) * Math.PI) / 180;
  const large = Math.abs(toDeg - fromDeg) > 180 ? 1 : 0;
  return `M ${cx + r * Math.cos(a0)} ${cy + r * Math.sin(a0)} A ${r} ${r} 0 ${large} 1 ${cx + r * Math.cos(a1)} ${cy + r * Math.sin(a1)}`;
}
