/**
 * Cuándo creerse una medida de basura.
 *
 * V8 compila en otro hilo: con el PC cargado, el código optimizado llega después del calentamiento, y hasta entonces todo
 * número con decimales es basura. Por eso estas pruebas pasaban sueltas y fallaban en la batería entera. (Obligar a V8 a
 * compilar en el acto desde dentro de la prueba no vale: el flag solo cuenta al arrancar el proceso.)
 *
 * Si la primera medida entra en el presupuesto, vale. Si no, se le da tiempo al compilador y se repite hasta ver DOS
 * limpias seguidas. Quedarse con la menor de varias, como antes, daba por buena una basura que va y viene: con el Slicer
 * salían 5 KB/s una vez de cada cuatro y 55 000 las demás. Una basura de régimen no da nunca dos limpias.
 */

const TRIES = 10;
/** Tope de reloj, dentro de los 30 s que tiene cada prueba. */
const MAX_MS = 15_000;

export async function settled<T extends { kbPerSec: number }>(
  measure: () => Promise<T>,
  /** Unos bloques más, sin medir. */
  play: (blocks: number) => void,
  budget: number,
): Promise<T> {
  const start = performance.now();
  const first = await measure();
  if (first.kbPerSec < budget) return first;
  let dirty = first;
  let clean: T | null = null;
  for (let t = 0; t < TRIES && performance.now() - start < MAX_MS; t++) {
    await new Promise((done) => setTimeout(done, 50));
    play(500);
    await new Promise((done) => setTimeout(done, 20));
    const next = await measure();
    if (next.kbPerSec >= budget) {
      dirty = next;
      clean = null;
    } else if (clean === null) clean = next;
    else return next.kbPerSec > clean.kbPerSec ? next : clean;
  }
  return dirty;
}
