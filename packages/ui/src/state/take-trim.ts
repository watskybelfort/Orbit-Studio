/**
 * Dónde hay VOZ en una toma: el final de lo cantado (para no contar como toma
 * los segundos de silencio hasta que se pulsa Stop) y el ataque de una
 * anacrusa cantada en el pre-roll (el «y-yo» que en rap entra antes del 1).
 *
 * Puro y sin Web Audio: corre en `saveRecordedTakes` sobre los Float32Array
 * que ya están en memoria. No toca el worklet ni el WAV —que se guarda entero—
 * y solo decide la longitud y el inicio del CLIP: es no destructivo, lo
 * recortado se recupera estirando el asa. No cambia el sonido de nada, así que
 * el golden no se mueve.
 *
 * El detector es RMS por bloques de 10 ms, el máximo de los dos lados: un
 * estéreo con un solo canal activo (micro en la entrada 1 de una interfaz) se
 * detecta igual.
 */

export interface VoiceDetectOptions {
  /** Umbral de voz en dBFS RMS. -45: el ruido de fondo de un micro a -60 es silencio. */
  thresholdDb?: number;
  /** Silencio final mínimo para que merezca recortar. */
  holdMs?: number;
  /** Margen que se conserva tras la última voz (colas de reverb, respiración). */
  releaseMs?: number;
  /** Tamaño del bloque de análisis. */
  blockMs?: number;
}

export const DEFAULT_VOICE_THRESHOLD_DB = -45;
export const DEFAULT_HOLD_MS = 250;
export const DEFAULT_RELEASE_MS = 200;
const DEFAULT_BLOCK_MS = 10;

interface Resolved {
  threshold: number;
  hold: number;
  release: number;
  block: number;
}

function resolve(sampleRate: number, opts: VoiceDetectOptions = {}): Resolved {
  const rate = sampleRate > 0 ? sampleRate : 48_000;
  const db = opts.thresholdDb ?? DEFAULT_VOICE_THRESHOLD_DB;
  return {
    threshold: Math.pow(10, db / 20),
    hold: Math.round(((opts.holdMs ?? DEFAULT_HOLD_MS) / 1000) * rate),
    release: Math.round(((opts.releaseMs ?? DEFAULT_RELEASE_MS) / 1000) * rate),
    block: Math.max(1, Math.round(((opts.blockMs ?? DEFAULT_BLOCK_MS) / 1000) * rate)),
  };
}

/** RMS del bloque [from, to) — el mayor de los dos lados. */
function blockRms(left: Float32Array, right: Float32Array, from: number, to: number): number {
  let l = 0;
  let r = 0;
  for (let i = from; i < to; i++) {
    const a = left[i] ?? 0;
    const b = right[i] ?? 0;
    l += a * a;
    r += b * b;
  }
  const n = Math.max(1, to - from);
  return Math.sqrt(Math.max(l, r) / n);
}

/**
 * Frame (exclusivo) donde acaba lo cantado, más el `release`. Si la toma no
 * tiene voz en ningún sitio, o la cola de silencio es más corta que `hold`,
 * devuelve la longitud entera: una toma muda no se recorta a cero.
 */
export function voicedEndFrames(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  opts?: VoiceDetectOptions,
): number {
  const length = Math.min(left.length, right.length);
  if (length === 0) return 0;
  const { threshold, hold, release, block } = resolve(sampleRate, opts);
  let end = -1;
  for (let to = length; to > 0; to -= block) {
    const from = Math.max(0, to - block);
    if (blockRms(left, right, from, to) >= threshold) {
      end = to;
      break;
    }
  }
  if (end < 0) return length;
  if (length - end < hold) return length;
  return Math.min(length, end + release);
}

/**
 * Inicio de la voz que llega CANTANDO a `toFrame` (el downbeat de la toma),
 * buscando hacia atrás hasta `fromFrame` (un beat antes). Null si:
 *
 * - justo antes de `toFrame` hay silencio (no hay anacrusa), o
 * - la voz llena la ventana entera sin un silencio delante: eso no es un
 *   ataque sino ruido continuo (el beat sangrando por los altavoces) o una
 *   frase anterior, y adelantar el clip ahí metería basura.
 *
 * Un hueco de menos de `gapMs` (consonantes, «y-yo») no corta la anacrusa.
 */
export function voicedOnsetFrame(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  fromFrame: number,
  toFrame: number,
  opts?: VoiceDetectOptions & { gapMs?: number },
): number | null {
  const length = Math.min(left.length, right.length);
  const to = Math.min(length, Math.max(0, Math.round(toFrame)));
  const from = Math.max(0, Math.min(to, Math.round(fromFrame)));
  if (to - from <= 0) return null;
  const { threshold, block } = resolve(sampleRate, opts);
  const rate = sampleRate > 0 ? sampleRate : 48_000;
  const gap = Math.round((((opts?.gapMs ?? 60) / 1000) * rate));
  let onset: number | null = null;
  let silentRun = 0;
  for (let end = to; end > from; end -= block) {
    const start = Math.max(from, end - block);
    const voiced = blockRms(left, right, start, end) >= threshold;
    if (voiced) {
      onset = start;
      silentRun = 0;
    } else {
      if (onset === null) return null;
      silentRun += end - start;
      if (silentRun >= gap) return onset;
    }
  }
  // Se llegó al principio de la ventana: si lo último visto fue voz, no hubo
  // silencio delante y no es un ataque. Si fue un silencio corto, sí lo es.
  return silentRun > 0 ? onset : null;
}
