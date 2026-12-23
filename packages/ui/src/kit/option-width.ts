/**
 * Cuánto mide, en `ch`, el botón de un selector para que quepa su opción más larga.
 *
 * Un `ch` es lo que ocupa un cero. Contar uno por letra dejaba el botón de «Micro del
 * sistema» un cuarto más ancho que su texto; aquí va lo que mide cada clase de letra en
 * Inter 500, medido en la app. Es un mínimo: con otra letra, o si alguna se escapa, el
 * botón crece lo que haga falta.
 */

/** Con más de esto se corta: un micro puede llamarse de cualquier manera. */
export const MAX_CH = 26;

export function widestLabel(labels: readonly string[]): number {
  const widest = Math.max(1, ...labels.map((label) => [...label].reduce((sum, letter) => sum + widthOf(letter), 0)));
  return Math.min(MAX_CH, Math.ceil(widest * 10) / 10);
}

function widthOf(letter: string): number {
  if (/[iljtfíI.,:;'’|·\s]/.test(letter)) return 0.5;
  if (/[r1()/\-[\]]/.test(letter)) return 0.65;
  if (/[mwMW%—]/.test(letter)) return 1.45;
  if (/[A-Z]/.test(letter)) return 1.15;
  return 0.97;
}
