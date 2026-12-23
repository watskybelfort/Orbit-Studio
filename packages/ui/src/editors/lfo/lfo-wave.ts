/** El dibujo de la onda de un LFO. Sin React. */

export const WAVE_W = 160;
export const WAVE_H = 44;

/** Cuántos ciclos se enseñan: uno, menos la aleatoria, que en uno solo es una raya. */
export const waveSpan = (shape: number): number => (shape === 4 ? 8 : 1);

/** `value` da −1..1 en cada ciclo; con los escalones verticales, no en rampa. */
export function wavePath(value: (cycles: number) => number, from: number, span: number): string {
  const steps = WAVE_W / 2;
  let d = '';
  let last = 0;
  for (let i = 0; i <= steps; i++) {
    // El final es el último instante de la ventana, no el principio de la siguiente.
    const y = WAVE_H / 2 - value(from + (Math.min(i, steps - 1e-3) / steps) * span) * (WAVE_H / 2 - 3);
    const x = (i / steps) * WAVE_W;
    if (i > 0 && Math.abs(y - last) > WAVE_H / 5) d += `H${x}`;
    d += `${i === 0 ? 'M' : 'L'}${x} ${Math.round(y * 100) / 100}`;
    last = y;
  }
  return d;
}
