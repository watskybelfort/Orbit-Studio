/**
 * El audio que el hilo de la UI retiene para calcular planes de stretch
 * (`stretch-plan.ts`), acotado a lo que de verdad lo necesita.
 *
 * **Por qué.** El plan se calcula con las MISMAS muestras que tiene el kernel.
 * La v3.21 guardaba el `AudioBuffer` decodificado de TODOS los samples en uso:
 * con temas enteros en el proyecto, decenas de MB duplicados en la UI para
 * samples que nunca se estiran (un one-shot del sampler, una toma sin tocar).
 * Ahora solo se retiene el de los samples que usa algún clip estirado o
 * transpuesto (`stretchedSampleIds`), y se suelta en cuanto deja de usarlo.
 *
 * **Cuando hace falta otra vez.** Si un clip pasa a estirarse después de
 * decodificar su sample (lo normal: se suelta el loop y luego se cuadra), la
 * UI ya no tiene el audio. Se lo pide al KERNEL, que es quien lo tiene, a
 * trozos (`stretchSourceRead` → `stretchSourceChunk`): copiar un tema entero
 * de golpe serían ~20 ms del hilo de audio, y un trozo de 2^17 muestras es
 * ~1 MB, del orden de una décima de milisegundo entre dos bloques. Lo que
 * llega es bit a bit lo que suena, ataques incluidos. Mientras tanto el clip
 * se calcula en línea: cuesta más, y tras un salto lejos del ataque suena
 * aproximado hasta que llega el plan (ver «Respaldo» en `stretch-plan.ts`).
 *
 * Módulo puro (sin AudioContext): `engine.ts` lo cablea, y los tests lo
 * ejercitan con un `KernelCore` de verdad al otro lado.
 */

import type { CompiledProject } from '../protocol';
import type { StretchSource } from './stretch-plan';

/** Muestras por trozo al traer el audio del kernel. */
export const STRETCH_SOURCE_CHUNK = 1 << 17;

/** Un trozo del audio de un sample, tal como lo tiene el kernel. */
export interface StretchSourceChunk {
  sampleId: string;
  /** Eco de la petición: descarta trozos de una lectura ya abandonada. */
  token: number;
  /** Muestras totales del sample (-1: el kernel no lo tiene cargado). */
  total: number;
  rate: number;
  from: number;
  left: Float32Array;
  right: Float32Array;
  /** Solo en el primer trozo (`from === 0`). */
  transients?: Float64Array;
}

/**
 * Los samples que leen clips estirados o transpuestos en este proyecto
 * compilado: los únicos para los que el kernel puede pedir un plan. Es un
 * superconjunto a propósito (un clip «estirado» de menos de 10 ms el kernel
 * lo lee directo): retener de más cuesta memoria; de menos, un viaje al kernel.
 */
export function stretchedSampleIds(p: CompiledProject | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!p) return out;
  for (const clip of p.audioClips) {
    if (clip.stretch || (clip.pitch ?? 0) !== 0) out.add(clip.sampleId);
  }
  return out;
}

interface Fetch {
  token: number;
  total: number;
  rate: number;
  filled: number;
  left: Float32Array | null;
  right: Float32Array | null;
  transients: Float64Array | null;
}

export class StretchSourceStore {
  private sources = new Map<string, StretchSource>();
  private fetches = new Map<string, Fetch>();
  private needCurrent = new Set<string>();
  private needQueued = new Set<string>();
  /** El loop que se escucha en el Navegador, que aún no está en el proyecto. */
  private previewing: string | null = null;
  private nextToken = 1;

  /**
   * @param read pide al kernel `frames` muestras de `sampleId` desde `from`.
   * @param dropped avisa de que el audio de un sample se soltó o cambió (el
   *   planificador tira lo calculado con él).
   * @param ready avisa de que el audio de un sample ya está (el planificador
   *   retoma lo que esperaba por él).
   */
  constructor(
    private readonly read: (sampleId: string, token: number, from: number, frames: number) => void,
    private readonly dropped: (sampleId: string) => void = () => undefined,
    private readonly ready: (sampleId: string) => void = () => undefined,
  ) {}

  /** Lo que usa el snapshot puesto (`queued: false`) o el que va en cola. */
  setNeeded(ids: ReadonlySet<string>, queued = false): void {
    if (queued) this.needQueued = new Set(ids);
    else {
      // Un snapshot directo cancela la cola en el kernel: lo de la cola ya no cuenta.
      this.needCurrent = new Set(ids);
      this.needQueued = new Set();
    }
    this.prune();
  }

  /** Lo que se escucha a tempo o en tono, o null al callar. */
  setPreview(sampleId: string | null): void {
    this.previewing = sampleId;
    this.prune();
  }

  /** ¿Algún clip estirado o transpuesto usa este sample, o se escucha así? */
  needs(sampleId: string): boolean {
    return this.needCurrent.has(sampleId) || this.needQueued.has(sampleId) || this.previewing === sampleId;
  }

  /**
   * Un sample se acaba de decodificar: se guarda SOLO si algún clip lo estira.
   * Sea como sea, lo anterior de ese id (audio, lectura a medias) deja de valer.
   */
  decoded(sampleId: string, source: StretchSource): void {
    this.forget(sampleId);
    if (this.needs(sampleId)) this.sources.set(sampleId, source);
  }

  /**
   * El audio de `sampleId`, si se tiene. Si hace falta y no se tiene, empieza
   * a traerlo del kernel (una vez) y devuelve undefined: `ready` avisará.
   */
  get(sampleId: string): StretchSource | undefined {
    const have = this.sources.get(sampleId);
    if (have) return have;
    if (this.needs(sampleId) && !this.fetches.has(sampleId)) {
      const token = this.nextToken++;
      this.fetches.set(sampleId, { token, total: 0, rate: 0, filled: 0, left: null, right: null, transients: null });
      this.read(sampleId, token, 0, STRETCH_SOURCE_CHUNK);
    }
    return undefined;
  }

  /** Llega un trozo del kernel. */
  chunk(c: StretchSourceChunk): void {
    const f = this.fetches.get(c.sampleId);
    if (!f || f.token !== c.token) return; // de una lectura abandonada
    if (c.total < 0 || !this.needs(c.sampleId)) {
      this.fetches.delete(c.sampleId);
      return;
    }
    if (c.from === 0) {
      f.total = c.total;
      f.rate = c.rate;
      f.left = new Float32Array(c.total);
      f.right = new Float32Array(c.total);
      f.transients = c.transients ?? new Float64Array(0);
      f.filled = 0;
    }
    if (!f.left || !f.right || c.total !== f.total || c.from !== f.filled || c.left.length !== c.right.length) {
      // Fuera de orden o el sample cambió de tamaño a medias: se abandona.
      this.fetches.delete(c.sampleId);
      return;
    }
    f.left.set(c.left, c.from);
    f.right.set(c.right, c.from);
    f.filled += c.left.length;
    if (f.filled < f.total && c.left.length > 0) {
      this.read(c.sampleId, f.token, f.filled, STRETCH_SOURCE_CHUNK);
      return;
    }
    this.fetches.delete(c.sampleId);
    this.sources.set(c.sampleId, { left: f.left, right: f.right, rate: f.rate, transients: f.transients! });
    this.ready(c.sampleId);
  }

  /** Olvida el audio (y la lectura a medias) de `sampleId`. */
  forget(sampleId: string): void {
    const had = this.sources.delete(sampleId);
    const fetching = this.fetches.delete(sampleId);
    if (had || fetching) this.dropped(sampleId);
  }

  /** Olvida todo. */
  clear(): void {
    for (const id of [...this.sources.keys(), ...this.fetches.keys()]) this.dropped(id);
    this.sources.clear();
    this.fetches.clear();
    this.needCurrent.clear();
    this.needQueued.clear();
    this.previewing = null;
  }

  /** Bytes retenidos (tests y diagnóstico). */
  get retainedBytes(): number {
    let n = 0;
    const seen = new Set<ArrayBufferLike>();
    for (const s of this.sources.values()) {
      for (const a of [s.left, s.right, s.transients]) {
        if (seen.has(a.buffer)) continue;
        seen.add(a.buffer);
        n += a.buffer.byteLength;
      }
    }
    return n;
  }

  /** Ids con audio retenido (tests). */
  get retained(): string[] {
    return [...this.sources.keys()];
  }

  private prune(): void {
    for (const id of [...this.sources.keys(), ...this.fetches.keys()]) {
      if (!this.needs(id)) this.forget(id);
    }
  }
}
