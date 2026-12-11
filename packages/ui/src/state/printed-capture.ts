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
 *   tarda la cadena: el Autotune en modo Formantes mira hacia delante). Se descartan
 *   esas primeras muestras y se rellena con silencio al final para igualar la
 *   duración. Así las dos tomas caen en el mismo beat y conmutar entre ellas no
 *   corre la voz.
 * - **La cadena** que se guarda con la toma: copia de los efectos de entrada
 *   ENCENDIDOS de la pista al empezar a grabar (lo que de verdad se imprimió),
 *   para devolverlos como inserts si se elige la cruda.
 * - **Los comandos** que registran la toma (`setPrintedTake`, uno por clip),
 *   que van en el MISMO batch que la toma: un solo paso de undo.
 *
 * - **El respaldo en disco** (diario de toma): la impresa se escribe al diario
 *   mientras se canta, ya alineada (`PrintedJournalStream`), y la recuperación
 *   la devuelve a la duración de la cruda (`restoreJournaledPrinted`). Las dos
 *   juntas dan, muestra a muestra, lo mismo que `assemblePrinted`.
 *
 * Sin store, sin motor y sin DOM: lo prueban `test/printed-capture.test.ts` y
 * `test/printed-journal.test.ts`.
 */

import { EFFECT_LABELS, type Command, type EffectKind, type EffectSlot, type Id, type MixerTrack, type PrintedTake, tr } from '@orbit/core';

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
    writeJoinedChunk(left, right, at, cl, rawR[i] ?? cl, printed[i] ?? null);
    at += cl.length;
  }
  return { left, right };
}

/** Un trozo de la impresa contra su cruda, escrito en `left/right` desde `at`. */
function writeJoinedChunk(
  left: Float32Array,
  right: Float32Array,
  at: number,
  cl: Float32Array,
  cr: Float32Array,
  p: PrintedPart | null,
): void {
  const n = cl.length;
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

// ── Respaldo en disco (diario de toma) ──────────────────────────────────────

/**
 * La impresa de UNA ruta camino del diario, trozo a trozo y ya alineada: lo que
 * `push` devuelve, concatenado, es `joinPrinted(…)` sin sus primeras
 * `latency` muestras —`alignPrinted` sin el silencio del final, que la
 * recuperación pone (`restoreJournaledPrinted`)—.
 *
 * Mientras no llega ningún paquete impreso no se escribe nada: una toma sin
 * cadena no deja archivos de impresa. Los trozos crudos de antes se guardan
 * (son referencias a los mismos arrays de la toma, no copias) y salen con el
 * primer paquete impreso, igual que `joinPrinted` los rellena con la cruda.
 * La latencia es la del PRIMER paquete impreso, la misma que usa el grabador.
 */
export class PrintedJournalStream {
  private held: { left: Float32Array; right: Float32Array }[] = [];
  private started = false;
  /** Muestras que faltan por descartar del principio. */
  private skip = 0;

  /** ¿Ya llegó impresa? (entonces la toma tiene respaldo de las dos). */
  get active(): boolean {
    return this.started;
  }

  push(
    rawL: Float32Array,
    rawR: Float32Array,
    printed: PrintedPart | null,
    latency: number,
  ): StereoTake | null {
    if (!this.started) {
      if (!printed) {
        this.held.push({ left: rawL, right: rawR });
        return null;
      }
      this.started = true;
      this.skip = Number.isFinite(latency) ? Math.max(0, Math.round(latency)) : 0;
    }
    const held = this.held;
    this.held = [];
    let total = rawL.length;
    for (const h of held) total += h.left.length;
    const left = new Float32Array(total);
    const right = new Float32Array(total);
    let at = 0;
    for (const h of held) {
      writeJoinedChunk(left, right, at, h.left, h.right, null);
      at += h.left.length;
    }
    writeJoinedChunk(left, right, at, rawL, rawR, printed);
    if (this.skip === 0) return { left, right };
    const drop = Math.min(this.skip, total);
    this.skip -= drop;
    if (drop === total) return null;
    return { left: left.subarray(drop), right: right.subarray(drop) };
  }
}

/**
 * La impresa leída del diario, a la duración de su cruda (`frames`): lo que
 * falte al final (el retardo descartado, o un trozo que el crash no llegó a
 * escribir) es silencio, y lo que sobre se corta. Es `alignPrinted`
 * reconstruido desde el disco.
 */
export function restoreJournaledPrinted(
  printedL: Float32Array,
  printedR: Float32Array,
  frames: number,
): StereoTake {
  const n = Math.max(0, Math.floor(frames));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const m = Math.min(n, printedL.length, printedR.length);
  left.set(printedL.subarray(0, m));
  right.set(printedR.subarray(0, m));
  return { left, right };
}

function isEffectKind(kind: unknown): kind is EffectKind {
  return typeof kind === 'string' && Object.hasOwn(EFFECT_LABELS, kind);
}

/**
 * La cadena impresa tal como volvió del diario (JSON opaco del disco), o null
 * si no se puede reconstruir: entonces la recuperación mete la impresa como
 * clip y la cruda como sample suelto, y lo dice. Se exige la forma entera de
 * un `EffectSlot`; un slot que no la tenga invalida la cadena (devolver media
 * cadena como si fuera la que sonó sería peor que no devolver ninguna).
 */
export function journaledChain(value: unknown): EffectSlot[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const out: EffectSlot[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) return null;
    const s = raw as Record<string, unknown>;
    if (typeof s['id'] !== 'string' || s['id'].length === 0) return null;
    if (!isEffectKind(s['kind'])) return null;
    if (typeof s['enabled'] !== 'boolean') return null;
    if (typeof s['mix'] !== 'number' || !Number.isFinite(s['mix'])) return null;
    const paramsRaw = s['params'];
    if (typeof paramsRaw !== 'object' || paramsRaw === null || Array.isArray(paramsRaw)) return null;
    const params: Record<string, number> = {};
    for (const [k, v] of Object.entries(paramsRaw as Record<string, unknown>)) {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      params[k] = v;
    }
    const slot: EffectSlot = { id: s['id'], kind: s['kind'], enabled: s['enabled'], mix: s['mix'], params };
    if (typeof s['midiSource'] === 'string') slot.midiSource = s['midiSource'];
    if (typeof s['pluginId'] === 'string') slot.pluginId = s['pluginId'];
    if (typeof s['sidechainSource'] === 'number' && Number.isInteger(s['sidechainSource'])) {
      slot.sidechainSource = s['sidechainSource'];
    }
    out.push(slot);
  }
  return out;
}

/** Una ruta tal como la devuelve `journal.read` (lo que hace falta de ella). */
export interface JournaledRoute {
  left: ArrayBuffer;
  right: ArrayBuffer;
  printedLeft?: ArrayBuffer;
  printedRight?: ArrayBuffer;
  chain?: unknown;
}

export interface RecoveredVersions {
  /** La cruda (lo que el diario guardó siempre). */
  raw: StereoTake;
  /** La impresa a la duración de la cruda, o null si la ruta no la tuvo. */
  printed: StereoTake | null;
  /** La cadena que imprimió, o null si no se puede reconstruir (o no hay impresa). */
  chain: EffectSlot[] | null;
}

/**
 * Las versiones de una ruta del diario para recuperarla: la cruda tal cual (a
 * frames enteros en los dos canales), la impresa igualada a ella y la cadena.
 */
export function recoveredVersions(route: JournaledRoute): RecoveredVersions {
  const l = new Float32Array(route.left);
  const r = new Float32Array(route.right);
  const frames = Math.min(l.length, r.length);
  const raw: StereoTake = { left: l.subarray(0, frames), right: r.subarray(0, frames) };
  if (!route.printedLeft || !route.printedRight || frames === 0) return { raw, printed: null, chain: null };
  const pl = new Float32Array(route.printedLeft);
  const pr = new Float32Array(route.printedRight);
  if (pl.length === 0 || pr.length === 0) return { raw, printed: null, chain: null };
  return {
    raw,
    printed: restoreJournaledPrinted(pl, pr, frames),
    chain: journaledChain(route.chain),
  };
}

/**
 * La frase que añade el aviso cuando la toma se grabó con efectos de entrada.
 * La usa `recording-recovery.ts`; la prueba `test/printed-journal.test.ts`.
 */
export function recoveryPrintedNote(
  inserted: boolean,
  printedRoutes: number,
  withChain: number,
  noChain: readonly string[],
): string {
  if (printedRoutes === 0) return '';
  if (!inserted) {
    return tr(
      ' Van las dos versiones de la voz: la impresa (con el efecto) y la cruda.',
      ' Both versions of the vocal are kept: the printed one (with the effect) and the raw one.',
    );
  }
  let note = '';
  if (withChain > 0) {
    note += tr(
      ' Suena la impresa; «Usar la voz cruda» en el clip vuelve a la del micro.',
      ' The printed one plays; “Use the raw vocal” on the clip goes back to the mic signal.',
    );
  }
  if (noChain.length > 0) {
    note += tr(
      ` Suena la impresa, pero su cadena de entrada no se pudo reconstruir: la cruda está en el proyecto como ${noChain
        .map((n) => `«${n}»`)
        .join(', ')}.`,
      ` The printed one plays, but its input chain couldn’t be rebuilt: the raw one is in the project as ${noChain
        .map((n) => `“${n}”`)
        .join(', ')}.`,
    );
  }
  return note;
}
