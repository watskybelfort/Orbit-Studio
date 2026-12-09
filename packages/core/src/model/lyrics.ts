/**
 * Letra y teleprompter: de las palabras de Whisper (segundos DEL SAMPLE) a la
 * línea de tiempo de la canción (beats), y las ediciones de letra.
 *
 * La regla que gobierna todo el archivo: **la palabra se pinta donde suena**. El
 * teleprompter que resalta una sílaba un cuarto de beat antes o después de que se
 * oiga no sirve para cantar encima, así que la conversión no es "beats = segundos
 * × tempo / 60" sino la MISMA relación con la que el motor lee el audio de un clip
 * (`packages/engine/src/kernel-core.ts`, bloque «Clips de audio», y
 * `packages/engine/src/compile.ts` para el mapa de tempo). Core no puede importar
 * el motor (regla 6 del repo), así que esa relación se replica aquí, y los tests
 * de este módulo fijan los casos (desplazado, recortado, estirado).
 *
 * Lo que el motor hace con un clip de audio, reducido a tiempo:
 *
 * - El clip ocupa los beats `[start, start + length)`. Sus segundos REALES salen
 *   del mapa de tempo de la canción (tempo del proyecto + marcadores con tempo),
 *   no de `beat × 60 / tempo`: con un marcador por medio, esa cuenta apunta a
 *   otro sitio.
 * - Sin stretch, la fuente avanza a tiempo real: el segundo `e` desde el arranque
 *   del clip lee el sample en `audioOffset + e`.
 * - Con stretch (`audioStretch`), la fuente avanza a `ratio = srcSec / clipSec`,
 *   donde `srcSec = audioSourceLength ?? (duración − audioOffset)` y `clipSec` es
 *   la duración real del clip. `audioGrainOffset` solo cambia la FASE de los
 *   grains (el motor la suma y la resta y se cancela en la posición media), y
 *   `audioPitch` solo la velocidad DENTRO del grain: ninguno de los dos mueve
 *   dónde cae una palabra.
 *
 * Lo que NO se replica, a sabiendas: la automatización de tempo (un clip de
 * automatización sobre `transport.tempo`). El motor la integra en vivo; aquí se
 * usa el mapa estático de marcadores, que es el mismo que exporta
 * `engine/src/tempo.ts` para el resto de la app. Con tempo automatizado la letra
 * se desviaría lo que se desvíe esa curva del mapa.
 *
 * Módulo puro: sin DOM, sin motor, sin mutar lo que recibe.
 */

import type { Clip, Id, Project, Transcript, TranscriptWord } from './types';
import { MAX_TRANSCRIPT_WORD_CHARS, MAX_TRANSCRIPT_WORDS } from './types';
import { entityProblem } from './entity-schema';
import { nullPool } from './entity-id';

// ── Teleprompter ─────────────────────────────────────────────────────────────

export interface PrompterWord {
  text: string;
  /** BEATS absolutos de la canción (ya recortados a la ventana del clip). */
  start: number;
  end: number;
  clipId: Id;
  sampleId: Id;
  /** Índice en `transcript.words`: es lo que necesita la edición para volver. */
  index: number;
}

export interface PrompterLine {
  clipId: Id;
  /** Beats absolutos: inicio de la primera palabra y fin de la última. */
  start: number;
  end: number;
  words: PrompterWord[];
}

/** Un tramo del mapa de tempo: desde `beat`, `tempo` BPM. */
interface TempoTramo {
  beat: number;
  tempo: number;
}

/**
 * El mapa de tempo de la canción, con la MISMA regla que `compile.ts` en modo
 * canción: el tempo del proyecto en el 0, un marcador en el 0 (o antes) lo
 * redefine, y cada marcador posterior con tempo abre un tramo si cambia algo.
 */
function songTempoMap(project: Project): TempoTramo[] {
  const map: TempoTramo[] = [{ beat: 0, tempo: project.tempo }];
  const markers = Object.values(project.markers ?? {}).sort((a, b) => a.time - b.time);
  for (const marker of markers) {
    const tempo = marker.tempo;
    if (!tempo || tempo <= 0) continue;
    if (marker.time <= 0) {
      map[0]!.tempo = tempo;
      continue;
    }
    if (tempo !== map[map.length - 1]!.tempo) map.push({ beat: marker.time, tempo });
  }
  return map;
}

/** Segundos de la canción hasta `beat`: la integral de `engine/src/tempo.ts`. */
function secondsAt(map: readonly TempoTramo[], beat: number): number {
  if (beat <= map[0]!.beat) return ((beat - map[0]!.beat) * 60) / map[0]!.tempo;
  let sec = 0;
  for (let i = 0; i < map.length; i++) {
    const segStart = map[i]!.beat;
    if (beat <= segStart) break;
    const segEnd = i + 1 < map.length ? map[i + 1]!.beat : Infinity;
    sec += ((Math.min(beat, segEnd) - segStart) * 60) / map[i]!.tempo;
    if (beat <= segEnd) break;
  }
  return sec;
}

/** El inverso exacto de `secondsAt`: tramo a tramo, lineal dentro de cada uno. */
function beatAt(map: readonly TempoTramo[], seconds: number): number {
  if (seconds <= 0) return map[0]!.beat + (seconds * map[0]!.tempo) / 60;
  let acc = 0;
  for (let i = 0; i < map.length; i++) {
    const segStart = map[i]!.beat;
    const segEnd = i + 1 < map.length ? map[i + 1]!.beat : Infinity;
    const segSec = ((segEnd - segStart) * 60) / map[i]!.tempo;
    if (seconds <= acc + segSec) return segStart + ((seconds - acc) * map[i]!.tempo) / 60;
    acc += segSec;
  }
  return map[map.length - 1]!.beat; // inalcanzable: el último tramo es infinito
}

/**
 * Cómo lee el motor la fuente de un clip: desde qué segundo del sample, hasta
 * cuál, y a qué velocidad. `null` si el clip no suena (longitud nula).
 */
function clipReading(
  project: Project,
  clip: Clip,
  map: readonly TempoTramo[],
): { secStart: number; offset: number; ratio: number; srcFrom: number; srcTo: number } | null {
  if (!(clip.length > 0)) return null;
  const secStart = secondsAt(map, clip.start);
  const clipSec = secondsAt(map, clip.start + clip.length) - secStart;
  const offset = clip.audioOffset ?? 0;
  const duration = project.samples[clip.sampleId!]?.duration;
  const durationKnown = typeof duration === 'number' && Number.isFinite(duration) && duration > 0;
  // `kernel-core.ts`: srcSec = sourceLength ?? (frames / rate − offset). Core no
  // tiene los frames, tiene la duración del SampleRef, que sale de ellos.
  const srcSec = clip.audioSourceLength ?? (durationKnown ? duration - offset : NaN);
  // Mismo umbral que el kernel: un clip antiguo (sin ventana de fuente) no se
  // estira por debajo de 10 ms; una pieza cortada conserva su modo siempre.
  const minSpan = clip.audioSourceLength === undefined ? 0.01 : 0;
  const doStretch = clip.audioStretch === true && srcSec > minSpan && clipSec > minSpan;
  const ratio = doStretch ? srcSec / clipSec : 1;
  // Lo que se oye de la fuente: desde el offset, lo que dure el clip a esa
  // velocidad, y nunca más allá del final del sample (el kernel lee silencio).
  let srcTo = offset + clipSec * ratio;
  if (durationKnown) srcTo = Math.min(srcTo, duration);
  return { secStart, offset, ratio, srcFrom: offset, srcTo };
}

/**
 * Segundo del SAMPLE de un clip de audio → beat absoluto de la canción, con la
 * misma relación que el motor (la de las palabras del teleprompter). Es lo que
 * necesita el afinador para saber qué acorde suena debajo de cada nota de la
 * voz. `null` si el clip no suena (sin sample o de longitud nula). El resultado
 * NO se recorta a la ventana del clip: quien llame decide qué hace fuera.
 */
export function clipSourceToSongBeat(
  project: Project,
  clip: Clip,
): ((sourceSec: number) => number) | null {
  if (clip.kind !== 'audio' || clip.sampleId === undefined) return null;
  const map = songTempoMap(project);
  const reading = clipReading(project, clip, map);
  if (!reading) return null;
  const { secStart, offset, ratio } = reading;
  return (s: number) => beatAt(map, secStart + (s - offset) / ratio);
}

/**
 * Líneas que lee el teleprompter de una pista: todas las palabras de los clips de
 * audio de esa pista (solo la toma que suena, sin muteados), recortadas a la
 * ventana visible de cada clip y convertidas a beats con la misma relación que
 * usa el motor para reproducir ese clip. Ordenadas por tiempo. Una línea se corta
 * en cada `br` y también al cambiar de clip.
 *
 * "La toma que suena" es la regla del repo para el comping: elegir una toma
 * MUTEA a las que se pisan con ella (`ui/src/state/take-stack.ts`,
 * `chooseTakePatches`) y el compilador salta los clips muteados; el `lane` solo
 * dice en qué fila se pinta. Así que basta con saltar los muteados: un carril sin
 * mutear es, por definición, el que se oye.
 *
 * El mute de la PISTA no se mira: el caso típico es silenciar la voz guía para
 * grabar encima leyendo su letra, y ahí el teleprompter tiene que seguir.
 */
export function prompterLines(project: Project, trackId: Id): PrompterLine[] {
  if (!project.playlistTracks[trackId]) return [];
  const transcripts = project.transcripts ?? {};
  const map = songTempoMap(project);
  const clips = Object.values(project.clips)
    .filter(
      (c) =>
        c.playlistTrackId === trackId &&
        c.kind === 'audio' &&
        !c.muted &&
        c.sampleId !== undefined &&
        transcripts[c.sampleId] !== undefined,
    )
    // Orden determinista antes de ordenar líneas: dos clips en el mismo beat
    // salen siempre igual, se carguen en el orden que se carguen.
    .sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const lines: PrompterLine[] = [];
  for (const clip of clips) {
    const sampleId = clip.sampleId!;
    const transcript = transcripts[sampleId]!;
    const reading = clipReading(project, clip, map);
    if (!reading) continue;
    const { secStart, offset, ratio, srcFrom, srcTo } = reading;
    const clipEnd = clip.start + clip.length;
    const toBeat = (s: number): number => {
      const b = beatAt(map, secStart + (s - offset) / ratio);
      // El redondeo de ida y vuelta por el mapa no puede sacar una palabra del clip.
      return Math.min(clipEnd, Math.max(clip.start, b));
    };

    let current: PrompterWord[] = [];
    const cerrar = (): void => {
      if (current.length === 0) return;
      lines.push({
        clipId: clip.id,
        start: current[0]!.start,
        end: current[current.length - 1]!.end,
        words: current,
      });
      current = [];
    };
    for (const [index, word] of transcript.words.entries()) {
      // Visible si se pisa con la ventana; una palabra de duración cero (Whisper
      // las da en las muletillas) cuenta si su instante cae dentro.
      const visible =
        word.end > word.start
          ? word.start < srcTo && word.end > srcFrom
          : word.start >= srcFrom && word.start < srcTo;
      if (visible) {
        current.push({
          text: word.text,
          start: toBeat(Math.max(word.start, srcFrom)),
          end: toBeat(Math.min(word.end, srcTo)),
          clipId: clip.id,
          sampleId,
          index,
        });
        if (word.br === true) cerrar();
      }
      // Sin `break` al salir de la ventana: una transcripción editada a mano
      // puede no venir ordenada, y recorrerla entera cuesta poco (tope de palabras).
    }
    cerrar();
  }
  // `sort` es estable: a igual inicio, manda el orden de clips de arriba.
  lines.sort((a, b) => a.start - b.start);
  return lines;
}

/**
 * Índice de línea y de palabra activas en `beat` (para resaltar). Búsqueda
 * binaria sobre las líneas y sobre las palabras de la línea.
 *
 * Una línea está activa en `[start, end)`. Dentro, la palabra activa es la
 * última que ya EMPEZÓ: en el hueco entre dos palabras sigue encendida la
 * anterior, que es lo que se lee mejor cantando (no parpadea en cada respiro).
 * Fuera de toda línea, `null`. Si dos líneas se pisan (dos tomas sin mutear en
 * el mismo compás), gana la que empezó más tarde.
 */
export function activeWordAt(
  lines: readonly PrompterLine[],
  beat: number,
): { line: number; word: number } | null {
  if (!Number.isFinite(beat)) return null;
  const line = lastStartedAt(lines, beat);
  if (line < 0) return null;
  const l = lines[line]!;
  const dentro = beat < l.end || (l.end === l.start && beat === l.start);
  if (!dentro) return null;
  const word = lastStartedAt(l.words, beat);
  return word < 0 ? null : { line, word };
}

/** Último índice con `start <= beat` en una lista ordenada por `start`, o -1. */
function lastStartedAt(items: readonly { start: number }[], beat: number): number {
  let lo = 0;
  let hi = items.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid]!.start <= beat) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

// ── Edición de letra (puras: devuelven un Transcript NUEVO) ─────────────────

/** Transcripción nueva con estas palabras (los llamantes ya copian cada palabra). */
function cloneTranscript(t: Transcript, words: TranscriptWord[]): Transcript {
  return { ...t, words };
}

function copyWord(w: TranscriptWord): TranscriptWord {
  return { ...w };
}

/**
 * Primer inicio y último fin de las palabras `[from, to)`, con un bucle y no con
 * `Math.min(...lista)`: con miles de palabras el spread choca con el tope de
 * argumentos del motor de JS.
 */
function extent(words: readonly TranscriptWord[], from: number, to: number): [number, number] {
  let first = Infinity;
  let last = -Infinity;
  for (let i = from; i < to; i++) {
    first = Math.min(first, words[i]!.start);
    last = Math.max(last, words[i]!.end);
  }
  return [first, last];
}

/** Acota un rango de palabras a la lista, con `from <= to`. */
function clampRange(length: number, from: number, to: number): [number, number] {
  const f = Math.max(0, Math.min(length, Math.trunc(Number.isFinite(from) ? from : 0)));
  const t = Math.max(f, Math.min(length, Math.trunc(Number.isFinite(to) ? to : f)));
  return [f, t];
}

/**
 * Reemplaza el texto de una línea (palabras `[from, to)` del transcript) por
 * `text`. Las palabras nuevas reparten el tramo de tiempo
 * `[words[from].start, words[to-1].end]` proporcional a su número de caracteres:
 * sin volver a pasar Whisper es la mejor estimación, y una palabra larga dura
 * más que un monosílabo. Conserva el `br` de la última palabra de la línea. Texto
 * vacío = borra esas palabras.
 *
 * Un salto de línea DENTRO de `text` pone un `br` tras la palabra que lo
 * precede: es como se parte una línea escribiendo. Con `from === to` las
 * palabras se INSERTAN en ese punto, de duración cero (no hay tramo que repartir).
 */
export function replaceTranscriptRange(
  t: Transcript,
  from: number,
  to: number,
  text: string,
): Transcript {
  const words = t.words;
  const [f, e] = clampRange(words.length, from, to);
  // Palabras nuevas: separadas por espacios; el `\n` marca un fin de línea.
  const tokens: { text: string; br: boolean }[] = [];
  for (const linea of text.split(/\r?\n/)) {
    const partes = linea.split(/\s+/).filter((p) => p.length > 0);
    for (const parte of partes) {
      tokens.push({ text: parte.slice(0, MAX_TRANSCRIPT_WORD_CHARS), br: false });
    }
    if (partes.length > 0) tokens[tokens.length - 1]!.br = true;
  }
  // El `br` del último trozo no es del usuario sino del final del texto: el de
  // la última palabra lo decide la línea que se reemplaza.
  if (tokens.length > 0) tokens[tokens.length - 1]!.br = false;
  // Tope: lo que no cabe en la transcripción se cae por el final, en vez de
  // devolver algo que el bus rechazaría entero.
  const cabe = Math.max(0, MAX_TRANSCRIPT_WORDS - (words.length - (e - f)));
  tokens.length = Math.min(tokens.length, cabe);

  let spanStart: number;
  let spanEnd: number;
  if (e > f) {
    [spanStart, spanEnd] = extent(words, f, e);
  } else {
    spanStart = words[f - 1]?.end ?? words[f]?.start ?? 0;
    spanEnd = spanStart;
  }
  const keepBr = e > f && words[e - 1]!.br === true;
  const total = tokens.reduce((n, tk) => n + Math.max(1, [...tk.text].length), 0);
  const dur = spanEnd - spanStart;
  const nuevas: TranscriptWord[] = [];
  let acc = 0;
  for (const [i, tk] of tokens.entries()) {
    const start = spanStart + (dur * acc) / total;
    acc += Math.max(1, [...tk.text].length);
    // La última cierra EXACTAMENTE en el fin del tramo: acumular divisiones deja
    // un residuo de coma flotante que la solaparía con la vecina.
    const end = i === tokens.length - 1 ? spanEnd : spanStart + (dur * acc) / total;
    const word: TranscriptWord = { text: tk.text, start, end };
    const br = i === tokens.length - 1 ? keepBr : tk.br;
    if (br) word.br = true;
    nuevas.push(word);
  }
  return cloneTranscript(t, [
    ...words.slice(0, f).map(copyWord),
    ...nuevas,
    ...words.slice(e).map(copyWord),
  ]);
}

/**
 * Pone/quita el salto de línea tras la palabra `index`. Fuera de rango devuelve
 * una copia igual. Quitar BORRA la clave en vez de guardar `false`: ausente es
 * "sin salto", y así el .orbit no se llena de `br: false`.
 */
export function toggleLineBreak(t: Transcript, index: number): Transcript {
  const words = t.words.map(copyWord);
  const word = Number.isInteger(index) ? words[index] : undefined;
  if (word) {
    if (word.br === true) delete word.br;
    else word.br = true;
  }
  return cloneTranscript(t, words);
}

/**
 * Desplaza en el tiempo (segundos) las palabras `[from, to)`, sin salirse de 0
 * ni solaparse con la vecina: el desplazamiento se ACOTA al hueco que hay (no se
 * rechaza), que es lo que se espera al arrastrar una línea contra la siguiente.
 * Si las vecinas ya se pisaban, el tramo no se mueve hacia ellas, pero tampoco
 * salta hacia el otro lado.
 */
export function shiftTranscriptRange(
  t: Transcript,
  from: number,
  to: number,
  deltaSeconds: number,
): Transcript {
  const words = t.words.map(copyWord);
  const [f, e] = clampRange(words.length, from, to);
  if (e <= f || !Number.isFinite(deltaSeconds) || deltaSeconds === 0) {
    return cloneTranscript(t, words);
  }
  const tramo = words.slice(f, e);
  const [first, last] = extent(words, f, e);
  let lo = -first;
  if (f > 0) lo = Math.max(lo, words[f - 1]!.end - first);
  const hi = e < words.length ? words[e]!.start - last : Infinity;
  const d = Math.min(Math.max(0, hi), Math.max(Math.min(0, lo), deltaSeconds));
  for (const w of tramo) {
    w.start = Math.max(0, w.start + d);
    w.end = Math.max(w.start, w.end + d);
  }
  return cloneTranscript(t, words);
}

/** Puntuación que cierra una frase, aunque detrás vengan comillas o un paréntesis. */
const FIN_DE_FRASE = /[.?!…]["'”’»)\]]*$/;

/**
 * Agrupa en líneas automáticamente una transcripción cruda de Whisper: corta en
 * pausas > `gapSeconds` (def. 0.6), al llegar a `maxWords` (def. 8) y en
 * puntuación final (. ? ! …). Pone los `br` desde cero —los que hubiera se
 * descartan—, y nunca tras la última palabra (no separa nada).
 *
 * 0.6 s es más que la respiración entre dos palabras de una misma frase cantada
 * y menos que el silencio entre dos frases; 8 palabras es lo que se lee de un
 * vistazo en una línea de teleprompter sin mover los ojos.
 */
export function autoLineBreaks(
  t: Transcript,
  opts?: { gapSeconds?: number; maxWords?: number },
): Transcript {
  const gap =
    opts?.gapSeconds !== undefined && Number.isFinite(opts.gapSeconds) && opts.gapSeconds >= 0
      ? opts.gapSeconds
      : 0.6;
  const maxWords =
    opts?.maxWords !== undefined && Number.isFinite(opts.maxWords) && opts.maxWords >= 1
      ? Math.floor(opts.maxWords)
      : 8;
  const words = t.words.map(copyWord);
  let count = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    delete word.br;
    count++;
    const next = words[i + 1];
    if (!next) break;
    const corta =
      FIN_DE_FRASE.test(word.text.trim()) || next.start - word.end > gap || count >= maxWords;
    if (corta) {
      word.br = true;
      count = 0;
    }
  }
  return cloneTranscript(t, words);
}

// ── Normalización al cargar ─────────────────────────────────────────────────

/**
 * Sanea lo que el formato trae de letra, una vez, en `parseProject`:
 *
 * - Una transcripción mal formada (no cumple la tabla de `entity-schema`, pasa de
 *   los topes, tiempos del revés) se CAE, ella sola: es dato del usuario y no
 *   puede dejar sin abrir la canción. Ver `POOLS_SANEADOS` en `project-validate`.
 * - Una huérfana (su sample ya no existe) se poda: no hay audio que leer y
 *   viajaría en cada .orbit sin que nada la pinte.
 * - La clave del pool manda: si `sampleId` no coincide, se alinea a la clave, que
 *   es por donde la buscan el bus y el teleprompter.
 * - `prompterTrackId` que no sea una pista que exista se quita (ausente = ninguna).
 *
 * Va DESPUÉS de adoptar los pools y de rellenar `samples`/`playlistTracks`.
 */
export function normalizeProjectTranscripts(project: Partial<Project>): void {
  const raw = (project.transcripts ?? {}) as Record<string, unknown>;
  const clean = nullPool<Transcript>();
  for (const [sampleId, value] of Object.entries(raw)) {
    if (entityProblem(value, 'transcript', `transcripts.${sampleId}`) !== null) continue;
    if (project.samples?.[sampleId] === undefined) continue;
    const t = value as Transcript;
    if (t.sampleId !== sampleId) t.sampleId = sampleId;
    clean[sampleId] = t;
  }
  project.transcripts = clean;

  const prompter = project.prompterTrackId as unknown;
  if (
    prompter !== undefined &&
    (typeof prompter !== 'string' || project.playlistTracks?.[prompter] === undefined)
  ) {
    delete project.prompterTrackId;
  }
}
