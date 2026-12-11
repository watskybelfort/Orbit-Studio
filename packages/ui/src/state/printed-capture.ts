/**
 * La toma IMPRESA del grabador (docs/AUTOTUNE.md §3.3), en aritmética pura.
 *
 * Cuando la pista de una entrada tiene efectos de entrada encendidos (el
 * Autotune movido a la entrada con «Grabar con autotune»), el kernel manda en
 * cada paquete dos versiones del mismo audio: la CRUDA (el micro tal cual) y la
 * IMPRESA (después de la ganancia y de la cadena de entrada, lo que se oyó en
 * el monitor). El grabador guarda las dos: suena la impresa y la cruda queda
 * para volver a ella con «Usar la voz cruda».
 *
 * Lo que se puede romper sin que se oiga hasta mezclar, y por eso vive aquí:
 *
 * - **Juntar** los trozos de la impresa con los de la cruda, uno a uno. Un
 *   paquete sin impresa (la cadena estaba apagada en ese frame) se rellena con
 *   la cruda: la impresa tiene que medir EXACTAMENTE lo mismo que la cruda o el
 *   clip, el recorte de silencio y la compensación de latencia (que se calculan
 *   sobre la cruda) caerían en otro sitio.
 * - **Alinear**: la impresa llega retrasada `inputLatency` muestras (lo que
 *   tarda la cadena: el Autotune en Calidad mira hacia delante). Se descartan
 *   esas primeras muestras y se rellena con silencio al final para igualar la
 *   duración. Así las dos tomas caen en el mismo beat y conmutar entre ellas no
 *   corre la voz.
 * - **La cadena** que se guarda con la toma: copia de los efectos de entrada
 *   ENCENDIDOS de la pista al empezar a grabar (lo que de verdad se imprimió),
 *   para devolverlos como inserts si se elige la cruda.
 * - **Los comandos** que registran la toma (`setPrintedTake`, uno por clip),
 *   que van en el MISMO batch que la toma: un solo paso de undo.
 *
 * Sin store, sin motor y sin DOM: lo prueba `test/printed-capture.test.ts`.
 */

import type { Command, EffectSlot, Id, MixerTrack, PrintedTake } from '@orbit/core';

/** Un trozo de la impresa, del mismo tamaño que su trozo crudo. */
export interface PrintedPart {
  left: Float32Array;
  right: Float32Array;
}

export interface StereoTake {
  left: Float32Array;
  right: Float32Array;
}

/** ¿Llegó impresa en algún paquete? Sin ninguna, la toma es solo cruda. */
export function hasPrintedParts(parts: readonly (PrintedPart | null)[]): boolean {
  return parts.some((part) => part !== null);
}

/**
 * Concatena la impresa trozo a trozo contra la cruda. Cada trozo impreso ocupa
 * el sitio de su trozo crudo; uno que falte (o que venga de otro tamaño, que el
 * kernel no hace pero un fallo no puede convertir en una toma más corta) se
 * completa con la cruda. Devuelve null si no hubo impresa en ningún paquete.
 */
export function joinPrinted(
  rawL: readonly Float32Array[],
  rawR: readonly Float32Array[],
  printed: readonly (PrintedPart | null)[],
): StereoTake | null {
  if (!hasPrintedParts(printed)) return null;
  let total = 0;
  for (const part of rawL) total += part.length;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  let at = 0;
  for (let i = 0; i < rawL.length; i++) {
    const cl = rawL[i]!;
    const cr = rawR[i] ?? cl;
    const n = cl.length;
    const p = printed[i] ?? null;
    if (p) {
      const m = Math.min(n, p.left.length, p.right.length);
      left.set(p.left.subarray(0, m), at);
      right.set(p.right.subarray(0, m), at);
      if (m < n) {
        left.set(cl.subarray(m, n), at + m);
        right.set(cr.subarray(m, n), at + m);
      }
    } else {
      left.set(cl, at);
      right.set(cr.subarray(0, n), at);
    }
    at += n;
  }
  return { left, right };
}

/**
 * Quita el retardo de la cadena: descarta las primeras `latency` muestras y
 * rellena con silencio al final, de modo que la impresa mida lo mismo que la
 * cruda y la muestra `i` de las dos sea el mismo instante cantado. Una latencia
 * no válida (negativa, NaN) cuenta como 0; una mayor que la toma deja silencio.
 */
export function alignPrinted(take: StereoTake, latency: number): StereoTake {
  const n = take.left.length;
  const shift = Number.isFinite(latency) ? Math.min(n, Math.max(0, Math.round(latency))) : 0;
  if (shift === 0) return take;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  left.set(take.left.subarray(shift));
  right.set(take.right.subarray(shift));
  return { left, right };
}

/** Las dos cosas de arriba seguidas: lo que el grabador escribe como impresa. */
export function assemblePrinted(
  rawL: readonly Float32Array[],
  rawR: readonly Float32Array[],
  printed: readonly (PrintedPart | null)[],
  latency: number,
): StereoTake | null {
  const joined = joinPrinted(rawL, rawR, printed);
  return joined ? alignPrinted(joined, latency) : null;
}

/**
 * Copia de los efectos de entrada ENCENDIDOS de una pista (lo que imprime). Es
 * una copia honda: el proyecto sigue cambiando mientras se graba y la toma
 * tiene que recordar la cadena tal como sonó.
 */
export function activeInputChain(track: Pick<MixerTrack, 'inputSlots'> | undefined): EffectSlot[] {
  const out: EffectSlot[] = [];
  for (const slot of track?.inputSlots ?? []) {
    if (slot && slot.enabled) out.push({ ...slot, params: { ...slot.params } });
  }
  return out;
}

/**
 * `setPrintedTake` para cada clip de una toma impresa (con loop, una toma son
 * varios clips, uno por vuelta, y todos comparten las dos grabaciones). Van
 * DESPUÉS de `registerSample` de las dos tomas y del `addClips`: el comando
 * exige que el clip y los dos samples existan.
 */
export function printedTakeCommands(
  clipIds: readonly Id[],
  rawSampleId: Id,
  printedSampleId: Id,
  chain: readonly EffectSlot[],
): Command[] {
  return clipIds.map((clipId): Command => {
    const take: PrintedTake = {
      clipId,
      rawSampleId,
      printedSampleId,
      // Una copia por clip: el pool no puede compartir objetos entre entradas.
      chain: chain.map((slot) => ({ ...slot, params: { ...slot.params } })),
    };
    return { type: 'setPrintedTake', clipId, take };
  });
}

/** Nombre de la cruda junto al de la toma: «Voz · toma 3 (cruda)». */
export function rawTakeName(name: string): string {
  return `${name} (cruda)`;
}
