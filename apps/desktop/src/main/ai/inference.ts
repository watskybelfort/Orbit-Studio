/**
 * Inferencia de IA local: Whisper (transcripción con tiempo por palabra) y
 * HT-Demucs (separación en 4 stems).
 *
 * Corre en Node con onnxruntime-node (CPU nativo, multihilo), NO en el
 * renderer: el WASM del navegador sin aislamiento de origen va en un solo hilo
 * y un tema de 3 minutos por Demucs pasaba de un minuto a más de diez. Este
 * módulo no importa Electron: lo carga el worker (`ai-worker.ts`) dentro de la
 * app y los scripts de QA directamente.
 *
 * Todo entra y sale como PCM en Float32Array: decodificar y remuestrear lo
 * hace el renderer, que ya tiene `decodeAudioData` para cualquier formato.
 */

import { join } from 'node:path';
import { AI_MODELS, type AiModelId } from './model-catalog';

// ─── Whisper ─────────────────────────────────────────────────────────────────

/** Frecuencia a la que Whisper espera el audio. */
export const WHISPER_RATE = 16000;
/**
 * Ventana máxima por pasada. Whisper ve 30 s; se corta un poco antes y en un
 * silencio para no partir una palabra (el troceo propio de transformers.js
 * con `chunk_length_s` devuelve los tiempos por palabra rotos, ver
 * huggingface/transformers.js#1358).
 */
const WINDOW_S = 28;
/** Margen en el que se busca el silencio más hondo antes del corte. */
const SEARCH_S = 6;

export interface WordStamp {
  text: string;
  start: number;
  end: number;
}

export interface TranscribeResult {
  language: string | null;
  model: AiModelId;
  words: WordStamp[];
}

export interface TranscribeOptions {
  /** Código ISO ('es', 'en'…) o null para detección automática. */
  language: string | null;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** Nombre que Whisper usa para cada código (el pipeline pide el nombre). */
const WHISPER_LANGS: Record<string, string> = {
  es: 'spanish', en: 'english', pt: 'portuguese', fr: 'french', it: 'italian', de: 'german',
};

type AsrPipeline = (
  audio: Float32Array,
  opts: Record<string, unknown>,
) => Promise<{ text: string; chunks?: { text: string; timestamp: [number, number | null] }[] }>;

const asrCache = new Map<string, Promise<AsrPipeline>>();

async function loadWhisper(modelRoot: string, model: AiModelId): Promise<AsrPipeline> {
  const key = `${modelRoot}|${model}`;
  let p = asrCache.get(key);
  if (!p) {
    p = (async () => {
      const tf = await import('@huggingface/transformers');
      tf.env.localModelPath = modelRoot.endsWith('/') || modelRoot.endsWith('\\') ? modelRoot : `${modelRoot}/`;
      tf.env.allowRemoteModels = false;
      tf.env.allowLocalModels = true;
      const asr = await tf.pipeline('automatic-speech-recognition', AI_MODELS[model].repo, {
        device: 'cpu',
        dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
      });
      return asr as unknown as AsrPipeline;
    })();
    p.catch(() => asrCache.delete(key));
    asrCache.set(key, p);
  }
  return p;
}

/**
 * Cortes de ventana para un audio largo: cada uno cae en el tramo más callado
 * (energía RMS en bloques de 20 ms) de los últimos `SEARCH_S` segundos antes
 * del límite. Puro, exportado para test.
 */
export function windowCuts(pcm: Float32Array, rate: number, windowS = WINDOW_S, searchS = SEARCH_S): number[] {
  const cuts = [0];
  const block = Math.max(1, Math.round(rate * 0.02));
  const max = Math.round(windowS * rate);
  const search = Math.round(searchS * rate);
  let start = 0;
  while (pcm.length - start > max) {
    const hi = start + max;
    const lo = Math.max(start + Math.round(max / 2), hi - search);
    let best = hi;
    let bestEnergy = Infinity;
    for (let b = lo; b + block <= hi; b += block) {
      let e = 0;
      for (let i = b; i < b + block; i++) e += pcm[i]! * pcm[i]!;
      if (e < bestEnergy) {
        bestEnergy = e;
        best = b + (block >> 1);
      }
    }
    cuts.push(best);
    start = best;
  }
  cuts.push(pcm.length);
  return cuts;
}

/**
 * Limpia las palabras de una ventana y las pasa a tiempo absoluto: quita los
 * vacíos, garantiza end ≥ start y que nada retroceda respecto a la anterior
 * (Whisper a veces devuelve una palabra con fin null o pegada a la siguiente).
 */
export function normalizeWords(
  chunks: readonly { text: string; timestamp: readonly [number, number | null] }[],
  offset: number,
  limit: number,
  prevEnd: number,
): WordStamp[] {
  const out: WordStamp[] = [];
  let last = prevEnd;
  for (const c of chunks) {
    const text = c.text.trim();
    if (!text) continue;
    let start = offset + (Number.isFinite(c.timestamp[0]) ? c.timestamp[0] : 0);
    let end = offset + (c.timestamp[1] !== null && Number.isFinite(c.timestamp[1]) ? c.timestamp[1] : c.timestamp[0]);
    start = Math.min(Math.max(start, last), limit);
    end = Math.min(Math.max(end, start), limit);
    out.push({ text, start, end });
    last = start;
  }
  return out;
}

/**
 * RMS por debajo del cual una ventana se da por silencio y NO se manda a
 * Whisper. Con silencio el modelo alucina frases enteras («buena idea. de
 * la…», medido con 2 s de ceros en la app empaquetada): es un defecto
 * conocido de Whisper, y en una toma de voz los tramos sin cantar son
 * justo los que más hay. -50 dBFS deja pasar un susurro y corta el ruido de
 * fondo de una habitación.
 */
export const SILENCE_RMS = 10 ** (-50 / 20);

/** RMS de un tramo. Exportada para test. */
export function rmsOf(pcm: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) sum += pcm[i]! * pcm[i]!;
  return Math.sqrt(sum / Math.max(1, pcm.length));
}

export async function transcribe(
  modelRoot: string,
  model: AiModelId,
  pcm: Float32Array,
  opts: TranscribeOptions,
): Promise<TranscribeResult> {
  // Perezoso: un audio todo en silencio no paga los ~600 MB de cargar Whisper.
  let asr: AsrPipeline | null = null;
  const cuts = windowCuts(pcm, WHISPER_RATE);
  const total = pcm.length / WHISPER_RATE;
  const words: WordStamp[] = [];
  const language = opts.language && WHISPER_LANGS[opts.language] ? opts.language : null;
  for (let i = 0; i + 1 < cuts.length; i++) {
    if (opts.signal?.aborted) throw new Error('Transcripción cancelada');
    const from = cuts[i]!;
    const to = cuts[i + 1]!;
    const slice = pcm.subarray(from, to);
    if (rmsOf(slice) < SILENCE_RMS) {
      opts.onProgress?.(to / pcm.length);
      continue;
    }
    asr ??= await loadWhisper(modelRoot, model);
    const out = await asr(slice, {
      return_timestamps: 'word',
      task: 'transcribe',
      ...(language ? { language: WHISPER_LANGS[language] } : {}),
    });
    const prevEnd = words.length ? words[words.length - 1]!.end : 0;
    words.push(...normalizeWords(out.chunks ?? [], from / WHISPER_RATE, Math.min(total, to / WHISPER_RATE), prevEnd));
    opts.onProgress?.(to / pcm.length);
  }
  return { language, model, words };
}

// ─── HT-Demucs ───────────────────────────────────────────────────────────────

export const DEMUCS_RATE = 44100;
/** Segmento fijo que el export ONNX acepta (7.8 s a 44.1 kHz). */
const DEMUCS_SEGMENT = 343980;
export const DEMUCS_SOURCES = ['drums', 'bass', 'other', 'vocals'] as const;
export type DemucsSource = (typeof DEMUCS_SOURCES)[number];

export type StemSet = Record<DemucsSource, [Float32Array, Float32Array]>;

export interface SeparateOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Hilos de CPU para onnxruntime (def.: los que decida él). */
  threads?: number;
}

type OrtModule = typeof import('onnxruntime-node');
type OrtSession = Awaited<ReturnType<OrtModule['InferenceSession']['create']>>;

const demucsCache = new Map<string, Promise<{ ort: OrtModule; session: OrtSession }>>();

async function loadDemucs(modelRoot: string, threads?: number) {
  const spec = AI_MODELS.htdemucs;
  const path = join(modelRoot, ...spec.repo.split('/'), spec.files[0]!.path);
  const key = `${path}|${threads ?? 0}`;
  let p = demucsCache.get(key);
  if (!p) {
    p = (async () => {
      const ort = await import('onnxruntime-node');
      const session = await ort.InferenceSession.create(path, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
        ...(threads ? { intraOpNumThreads: threads } : {}),
      });
      return { ort, session };
    })();
    p.catch(() => demucsCache.delete(key));
    demucsCache.set(key, p);
  }
  return p;
}

/** Ventana de mezcla del overlap-add: rampas lineales en el solape. Exportada para test. */
export function overlapWindow(n: number, overlap: number): Float32Array {
  const w = new Float32Array(n).fill(1);
  for (let i = 0; i < overlap; i++) {
    const v = overlap > 1 ? i / (overlap - 1) : 1;
    w[i] = v;
    w[n - 1 - i] = v;
  }
  return w;
}

/**
 * Separa una mezcla estéreo a 44.1 kHz en batería / bajo / resto / voz.
 * Segmentos de 7.8 s con un cuarto de solape, mezclados con rampas: el mismo
 * troceo que la inferencia de referencia del export (infer.py de su repo).
 */
export async function separate(
  modelRoot: string,
  left: Float32Array,
  right: Float32Array,
  opts: SeparateOptions = {},
): Promise<StemSet> {
  const { ort, session } = await loadDemucs(modelRoot, opts.threads);
  const total = Math.min(left.length, right.length);
  const overlap = DEMUCS_SEGMENT >> 2;
  const stride = DEMUCS_SEGMENT - overlap;
  const chunks = Math.max(1, Math.ceil(total / stride));
  const window = overlapWindow(DEMUCS_SEGMENT, overlap);
  const stems = DEMUCS_SOURCES.map(() => [new Float32Array(total), new Float32Array(total)] as [Float32Array, Float32Array]);
  const weight = new Float32Array(total);
  const input = new Float32Array(2 * DEMUCS_SEGMENT);
  for (let c = 0; c < chunks; c++) {
    if (opts.signal?.aborted) throw new Error('Separación cancelada');
    const start = c * stride;
    if (start >= total) break;
    const end = Math.min(start + DEMUCS_SEGMENT, total);
    const len = end - start;
    input.fill(0);
    input.set(left.subarray(start, end), 0);
    input.set(right.subarray(start, end), DEMUCS_SEGMENT);
    const feeds = { mix: new ort.Tensor('float32', input, [1, 2, DEMUCS_SEGMENT]) };
    const result = await session.run(feeds);
    const data = (result['stems'] ?? Object.values(result)[0])!.data as Float32Array; // (1, 4, 2, N)
    // En los bordes del TEMA no hay vecino con el que fundir: ahí la rampa
    // solo dejaba a cero las primeras y últimas muestras (la referencia lo
    // hace así y se come el ataque del primer golpe).
    const first = c === 0;
    const last = end === total;
    const w = (i: number) => (first && i < overlap) || (last && i >= len - overlap) ? 1 : window[i]!;
    for (let s = 0; s < DEMUCS_SOURCES.length; s++) {
      for (let ch = 0; ch < 2; ch++) {
        const base = (s * 2 + ch) * DEMUCS_SEGMENT;
        const out = stems[s]![ch]!;
        for (let i = 0; i < len; i++) out[start + i]! += data[base + i]! * w(i);
      }
    }
    for (let i = 0; i < len; i++) weight[start + i]! += w(i);
    opts.onProgress?.(Math.min(1, end / total));
    if (last) break;
  }
  for (const pair of stems) {
    for (const ch of pair) {
      for (let i = 0; i < total; i++) ch[i] = ch[i]! / Math.max(weight[i]!, 1e-8);
    }
  }
  return Object.fromEntries(DEMUCS_SOURCES.map((s, i) => [s, stems[i]!])) as StemSet;
}
