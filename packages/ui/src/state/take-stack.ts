/**
 * Tomas apiladas de una pista (comping de voz): cuántos carriles hay, qué alto
 * necesita la pista para que se lean, y qué `patchClips` deja sonando UNA.
 *
 * Vive aquí y no en `Playlist.tsx` porque hay dos consumidores que tienen que
 * estar de acuerdo y no pueden derivar: el grabador, que decide en qué carril
 * cae la toma nueva y cuánto crece la pista (`state/recorder.ts`), y el editor,
 * que dibuja los carriles y ofrece elegir cuál suena. Si cada uno calculara el
 * alto a su manera, la toma recién grabada podría nacer en un carril que el
 * dibujo recorta —justo el fallo que esta pieza viene a cerrar—.
 *
 * La regla de comping: una toma que es OTRA VERSIÓN (modo «Nueva toma
 * encima», una vuelta de loop o, en modo cursor, un solape de al menos la
 * mitad) se apila encima de la anterior y calla a las que pisa, porque la
 * buena es la última; un solape pequeño es una continuación y no apila ni
 * calla nada (ver `classifyOverlap` al final del archivo). Lo que cambia
 * es que ahora la pista crece para que cada carril conserve altura legible, y
 * que elegir una toma es una acción visible (menú de la cabecera) en vez de un
 * clic central que nadie descubre.
 */

import { tr, type Clip, type Id, type Project } from '@orbit/core';

/**
 * Alto mínimo de un carril de toma, en píxeles.
 *
 * 30 y no 26: la franja del nombre mide hasta 13 px y el clip reserva 4 px de
 * marco y 5 px de aire, así que por debajo de 22 px no queda ni un píxel para
 * la forma de onda (`ah > 4`). Con 26 justos el carril quedaba en 4 px de onda
 * y el guard la saltaba; 30 deja 8 px de onda y coincide con la altura mínima
 * que la Playlist ya permite arrastrar.
 */
export const TAKE_LANE_MIN_H = 30;

/** Cuántos carriles necesita una pista para sus tomas (mínimo 1). */
export function takeLaneCount(clips: Iterable<Clip>): number {
  let max = 0;
  for (const clip of clips) {
    // Un clip de patrón o de automatización no es una toma: puede vivir en la
    // misma pista y no debe contar carriles, ni salir en el menú de tomas.
    if (clip.kind !== 'audio') continue;
    max = Math.max(max, Math.max(0, Math.floor(clip.lane ?? 0)));
  }
  return max + 1;
}

/**
 * Carriles que quedan DESPUÉS de compactar (huecos cerrados).
 *
 * `takeLaneCount` devuelve max+1, que tras borrar un carril intermedio miente:
 * carriles {0,2} dan 3 cuando la compactación los deja en {0,1}. La altura se
 * calculaba con el número viejo y la pista se quedaba con un carril de más.
 */
export function takeLaneCountCompact(clips: Iterable<Clip>): number {
  const lanes = new Set<number>();
  for (const clip of clips) {
    if (clip.kind !== 'audio') continue;
    lanes.add(Math.max(0, Math.floor(clip.lane ?? 0)));
  }
  return Math.max(1, lanes.size);
}

/** Alto que necesita una pista para que `lanes` carriles sean legibles. */
export function heightForTakeLanes(height: number, lanes: number): number {
  if (!Number.isFinite(lanes)) return height;
  const safeLanes = Math.max(1, Math.ceil(lanes));
  return Math.max(height, safeLanes * TAKE_LANE_MIN_H);
}

/**
 * Franja vertical de un carril dentro de su pista, en píxeles relativos al
 * `top` de la fila.
 *
 * Existe porque el dibujo, el hit-test y la marquesina tienen que coincidir
 * EXACTAMENTE: si la marquesina siguiera seleccionando por fila entera, un
 * rectángulo dibujado sobre la toma 2 se llevaría también las tomas 1 y 3, que
 * el usuario no tocó. `lanes` se acota a 1 y `lane` a [0, lanes-1] para que un
 * `lane` viejo (una toma movida de una pista con menos carriles) no salga de
 * su pista.
 */
export function laneBand(
  trackHeight: number,
  lanes: number,
  lane: number,
): { top: number; height: number } {
  const count = Math.max(1, Math.ceil(Number.isFinite(lanes) ? lanes : 1));
  const h = Math.max(0, Number.isFinite(trackHeight) ? trackHeight : 0) / count;
  const index = Math.min(count - 1, Math.max(0, Math.floor(Number.isFinite(lane) ? lane : 0)));
  return { top: index * h, height: h };
}

/** ¿Los dos intervalos [start, start+length) se pisan? */
export function clipsOverlap(
  a: Pick<Clip, 'start' | 'length'>,
  b: Pick<Clip, 'start' | 'length'>,
): boolean {
  return a.start < b.start + b.length && b.start < a.start + a.length;
}

/**
 * Parches que dejan sonando `targetId` y callan las tomas que pisa.
 *
 * Devuelve `null` si la toma no está en la lista: quien llama puede entonces
 * distinguir "no hay nada que hacer" de "hay un patch vacío". Los clips que no
 * se pisan no se tocan —elegir una toma no puede mutear una segunda voz que
 * suena en otro compás de la misma pista—, y el objetivo se desmutea siempre:
 * una toma elegida dos veces tiene que sonar, no alternar.
 */
export function chooseTakePatches(
  clips: readonly Clip[],
  targetId: Id,
): { id: Id; muted: boolean }[] | null {
  const target = clips.find((clip) => clip.id === targetId);
  if (!target) return null;
  const patches: { id: Id; muted: boolean }[] = [];
  for (const clip of clips) {
    // Solo las tomas de audio se mutean entre sí: un patrón que suena encima
    // de la voz no es una toma y no puede desaparecer al elegir un compás.
    if (clip.kind !== 'audio') continue;
    if (!clipsOverlap(clip, target)) continue;
    const muted = clip.id !== target.id;
    // Solo se emite lo que cambia: un patch redundante ensucia el undo.
    if (clip.muted !== muted) patches.push({ id: clip.id, muted });
  }
  return patches;
}

const laneOf = (clip: Clip) => Math.max(0, Math.floor(clip.lane ?? 0));

/**
 * Las tomas calladas que pasan a sonar al borrar `removed`: sin esto, borrar la
 * que suena dejaba el tramo en silencio con sus otras versiones debajo. Entra la
 * anterior (el carril de debajo más cercano) y, si no hay, la siguiente; nunca
 * encima de otro audio de la pista que ya suene.
 */
export function takesAfterRemoval(clips: readonly Clip[], removed: ReadonlySet<Id>): Clip[] {
  const kept = clips.filter((clip) => clip.kind === 'audio' && !removed.has(clip.id));
  const now: Clip[] = [];
  for (const gone of clips) {
    if (gone.kind !== 'audio' || gone.muted || !removed.has(gone.id)) continue;
    const heard = [...kept.filter((clip) => !clip.muted), ...now].filter((clip) => clip.playlistTrackId === gone.playlistTrackId);
    const free = kept.filter(
      (clip) =>
        clip.muted &&
        clip.playlistTrackId === gone.playlistTrackId &&
        laneOf(clip) !== laneOf(gone) &&
        clipsOverlap(clip, gone) &&
        !heard.some((other) => clipsOverlap(other, clip)),
    );
    const lanes = free.map(laneOf);
    const below = lanes.filter((lane) => lane < laneOf(gone));
    const lane = below.length > 0 ? Math.max(...below) : Math.min(...lanes);
    // Una vuelta de loop puede ser varios clips del mismo carril: entran todos.
    for (const clip of free) if (laneOf(clip) === lane && !now.some((other) => clipsOverlap(other, clip))) now.push(clip);
  }
  return now;
}

export interface TakeSegment {
  /** Beat absoluto donde empieza esta pieza. */
  start: number;
  /** Cuántos beats de audio caen en esta pieza. */
  length: number;
  /** Segundos de la toma que hay que saltar para llegar a esta pieza. */
  offsetBeats: number;
}

/**
 * Parte una toma en las piezas que el LOOP hizo sonar en sitios distintos.
 *
 * Con el loop activo el transporte vuelve a `loop.start` a mitad de la toma: un
 * solo clip con toda la duración pondría el audio de la segunda vuelta sobre el
 * timeline de la primera. Aquí se corta en el mismo sitio en que el kernel
 * vuelve, y cada pieza conserva su `offsetBeats` dentro de la toma.
 *
 * Sin región (o con una inválida) devuelve la toma entera: el camino de
 * siempre no cambia.
 */
export function recordedTakeSegments(
  startBeat: number,
  totalBeats: number,
  loop?: { start: number; end: number } | null,
): TakeSegment[] {
  if (!(totalBeats > 0)) return [{ start: Math.max(0, startBeat), length: 0.25, offsetBeats: 0 }];
  const loopOk = loop !== undefined && loop !== null && loop.end > loop.start;
  // Empezar fuera de la región no es un wrap: se graba lineal y ya.
  if (!loopOk || startBeat < loop.start || startBeat >= loop.end) {
    return [{ start: Math.max(0, startBeat), length: totalBeats, offsetBeats: 0 }];
  }
  const out: TakeSegment[] = [];
  let at = startBeat;
  let consumed = 0;
  for (let guard = 0; guard < 256 && consumed < totalBeats - 1e-9; guard++) {
    const room = Math.max(0, loop.end - at);
    const length = Math.min(room, totalBeats - consumed);
    if (length <= 1e-9) break;
    out.push({ start: at, length, offsetBeats: consumed });
    consumed += length;
    at = loop.start;
  }
  if (out.length === 0) {
    return [{ start: Math.max(0, startBeat), length: totalBeats, offsetBeats: 0 }];
  }
  return out;
}

export interface TakeRow {
  clip: Clip;
  /** Carril 1-based, el que ve el usuario. */
  number: number;
  /** ¿Es la que está sonando? (no muteada) */
  active: boolean;
}

/**
 * Las tomas de una pista en orden de carril y luego de tiempo, con su número
 * visible y si están activas. Es lo que pinta el menú de la cabecera.
 */
export function takeRows(clips: readonly Clip[]): TakeRow[] {
  return clips
    .filter((clip) => clip.kind === 'audio')
    .slice()
    .sort((a, b) => (a.lane ?? 0) - (b.lane ?? 0) || a.start - b.start)
    .map((clip) => ({
      clip,
      number: Math.max(0, Math.floor(clip.lane ?? 0)) + 1,
      active: !clip.muted,
    }));
}

/**
 * Lo que se lee en un carril de comping: «Toma 2 de 3 · Sonando» o «Toma 1 de
 * 3 · Callada». Antes era «T1 · Toma 14.03.22», y nadie sabía qué era T1 ni
 * por qué un clip se veía apagado. Con una sola toma no se apila nada: «Toma».
 *
 * `lane` es el puesto 0-based del clip en su pila y `total` las tomas de esa
 * pila (`takeStacks`), no los carriles de la pista.
 */
export function takeLaneLabel(lane: number, total: number, muted: boolean): string {
  const count = Math.max(1, Math.floor(total));
  const number = Math.min(count, Math.max(0, Math.floor(lane)) + 1);
  if (count <= 1) return tr('Toma', 'Take');
  return muted
    ? tr(`Toma ${number} de ${count} · Callada`, `Take ${number} of ${count} · Muted`)
    : tr(`Toma ${number} de ${count} · Sonando`, `Take ${number} of ${count} · Playing`);
}

// ── Pilas: qué tomas son versiones de lo MISMO ───────────────────────────

/** Dónde está un clip dentro de su pila (solo clips que se solapan con otros). */
export interface TakeStackSlot {
  /** Puesto 0-based dentro de la pila (por carril y luego por inicio). */
  lane: number;
  /** Cuántas tomas tiene la pila. */
  total: number;
  /** Id estable de la pila (el del primer clip): mismo valor = misma pila. */
  stackId: Id;
  /** Tramo que cubre la pila entera, en beats. */
  start: number;
  end: number;
}

/**
 * Agrupa las tomas de AUDIO de una pista en pilas: clips que se solapan en el
 * tiempo (directamente o encadenados). Solo salen las pilas de 2 o más; una
 * toma suelta no lleva «Toma X de N».
 *
 * Antes la cuenta era por carril de la PISTA: con una pila de dos tomas en el
 * compás 9, el clip suelto del compás 109 se rotulaba «Toma 1 de 2 · Sonando»
 * y no se sabía de qué pila era. Ahora cada clip cuenta solo con los que pisa.
 */
export function takeStacks(clips: Iterable<Clip>): Map<Id, TakeStackSlot> {
  const audio = [...clips]
    .filter((clip) => clip.kind === 'audio' && clip.length > 0)
    .sort((a, b) => a.start - b.start || (a.lane ?? 0) - (b.lane ?? 0));
  const out = new Map<Id, TakeStackSlot>();
  let group: Clip[] = [];
  let groupEnd = -Infinity;
  const close = () => {
    if (group.length > 1) {
      const ordered = group
        .slice()
        .sort((a, b) => (a.lane ?? 0) - (b.lane ?? 0) || a.start - b.start);
      const start = Math.min(...group.map((clip) => clip.start));
      const stackId = ordered[0]!.id;
      ordered.forEach((clip, index) => {
        out.set(clip.id, { lane: index, total: ordered.length, stackId, start, end: groupEnd });
      });
    }
    group = [];
    groupEnd = -Infinity;
  };
  for (const clip of audio) {
    // Tocarse en el borde (uno acaba donde empieza el otro) no es apilar.
    if (group.length > 0 && clip.start >= groupEnd - 1e-6) close();
    group.push(clip);
    groupEnd = Math.max(groupEnd, clip.start + clip.length);
  }
  close();
  return out;
}

/**
 * Número de la próxima toma grabada en la pista: las tomas que ya tiene (un
 * sample grabado = una toma, aunque el loop lo parta en varios clips) + 1, y
 * nunca por debajo del mayor «· toma N» que ya exista (tras borrar la toma 2
 * de 3 la siguiente es la 4, no otra «toma 3»).
 */
export function nextTakeNumber(project: Pick<Project, 'clips' | 'samples'>, trackId: Id): number {
  const samples = new Set<Id>();
  let highest = 0;
  for (const clip of Object.values(project.clips)) {
    if (clip.playlistTrackId !== trackId || clip.kind !== 'audio' || !clip.sampleId) continue;
    const sample = project.samples[clip.sampleId];
    if (!sample || !sample.path.startsWith('recording:')) continue;
    samples.add(sample.id);
    const match = / · toma (\d+)$/.exec(sample.name);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return Math.max(samples.size, highest) + 1;
}

/** «Voz · toma 3»: el nombre de una toma grabada (la hora va al tooltip). */
export function takeName(trackName: string, number: number): string {
  const base = trackName.trim() || 'Toma';
  return `${base} · toma ${Math.max(1, Math.floor(number))}`;
}

/**
 * La hora de grabación que lleva el ARCHIVO de una toma
 * («recording:Toma 15.51.51 Voz <sha1>.wav» → «15:51:51»), o null. El nombre
 * visible ya no la lleva; el tooltip sí.
 */
export function takeClockFromPath(path: string): string | null {
  const match = /(?:^|[:\\/])Toma (?:recuperada )?(\d{2})\.(\d{2})\.(\d{2})(?!\d)/.exec(path);
  return match ? `${match[1]}:${match[2]}:${match[3]}` : null;
}

/**
 * La insignia de tomas de la cabecera. Se ve SIEMPRE que haya más de un
 * carril, también en pistas bajas: antes solo salía con 52 px o más, justo
 * donde menos falta hacía. Compacta («3») cuando la pista no da para más.
 */
export function takeBadgeText(lanes: number, trackHeight: number): string | null {
  if (lanes <= 1) return null;
  return trackHeight >= 52 ? `${lanes} tomas` : String(lanes);
}

/**
 * Parches para renumerar los carriles 0..n-1 después de borrar una toma.
 *
 * Sin esto, borrar la toma 2 de 4 deja carriles 0, 2 y 3: el alto de la pista
 * sigue reservando cuatro y la numeración visible miente. La renumeración
 * conserva el ORDEN (no reordena tomas), solo cierra huecos. Devuelve `[]` si
 * ya está compacto, para no ensuciar el undo.
 */
export function compactTakeLanePatches(clips: readonly Clip[]): { id: Id; lane: number }[] {
  const lanes = [
    ...new Set(
      clips
        .filter((clip) => clip.kind === 'audio')
        .map((clip) => Math.max(0, Math.floor(clip.lane ?? 0))),
    ),
  ].sort((a, b) => a - b);
  const remap = new Map(lanes.map((lane, index) => [lane, index]));
  const patches: { id: Id; lane: number }[] = [];
  for (const clip of clips) {
    if (clip.kind !== 'audio') continue;
    const before = Math.max(0, Math.floor(clip.lane ?? 0));
    const after = remap.get(before)!;
    if (after !== before) patches.push({ id: clip.id, lane: after });
  }
  return patches;
}

// ── Solape de una toma nueva contra lo que ya hay en su pista ─────────────

/**
 * Cómo se trata un solape al guardar una toma:
 *
 * - `toma`: versión alternativa pedida (modo «Nueva toma encima», o loop):
 *   cualquier solape apila en un carril nuevo y calla lo que pisa.
 * - `cursor`: solo un solape GRANDE (≥ 50 % del clip más corto) es una toma
 *   alternativa; uno pequeño es una continuación.
 * - `continuar`: nunca se apila ni se mutea; la toma se ajusta al hueco.
 */
export type OverlapPolicy = 'toma' | 'cursor' | 'continuar';

/** Fracción del clip más corto a partir de la cual un solape es «otra toma». */
export const TAKE_OVERLAP_RATIO = 0.5;

export interface OverlapDecision {
  /** Va a un carril nuevo como versión alternativa. */
  stack: boolean;
  lane: number;
  /** Tomas de audio que hay que callar (solo si `stack`). */
  mute: Id[];
  /**
   * Beats que se recorta la CABEZA del clip nuevo para empezar donde acaba lo
   * anterior (el `audioOffset` avanza lo mismo: no se pierde audio, se
   * recupera con el asa izquierda).
   */
  headTrim: number;
  /** El clip nuevo no puede pasar de aquí (inicio del clip siguiente); null = libre. */
  tailLimit: number | null;
}

const MIN_PIECE = 0.25;

/**
 * Decide si la toma nueva (`span`) es una versión alternativa o una
 * continuación de lo que hay en la pista (`existing`, todos sus clips).
 *
 * Antes cualquier solape —un milisegundo— apilaba la toma y muteaba ENTERO el
 * clip anterior, y el filtro no miraba el tipo: también callaba patrones. Aquí
 * solo cuentan las tomas de AUDIO, y un patrón nunca se toca.
 */
export function classifyOverlap(
  span: { start: number; end: number },
  existing: readonly Clip[],
  policy: OverlapPolicy,
): OverlapDecision {
  const audio = existing.filter((clip) => clip.kind === 'audio');
  const length = span.end - span.start;
  const hits = audio.filter(
    (clip) => clip.start < span.end - 1e-9 && clip.start + clip.length > span.start + 1e-9,
  );
  const free: OverlapDecision = { stack: false, lane: 0, mute: [], headTrim: 0, tailLimit: null };
  if (hits.length === 0) return free;

  const stackOver = (): OverlapDecision => ({
    stack: true,
    lane: Math.max(...hits.map((clip) => Math.max(0, Math.floor(clip.lane ?? 0)))) + 1,
    mute: hits.filter((clip) => !clip.muted).map((clip) => clip.id),
    headTrim: 0,
    tailLimit: null,
  });
  if (policy === 'toma') return stackOver();

  if (policy === 'cursor') {
    const big = hits.some((clip) => {
      const amount = Math.min(span.end, clip.start + clip.length) - Math.max(span.start, clip.start);
      const shorter = Math.min(length, clip.length);
      return shorter > 0 && amount >= TAKE_OVERLAP_RATIO * shorter;
    });
    if (big) return stackOver();
  }

  // Continuación: empieza donde acaba lo que entra por delante y se corta
  // donde empieza lo siguiente.
  // Encadenado: lo que entra por delante puede solaparse con otro que acaba
  // aún más tarde.
  let from = span.start;
  for (let moved = true, guard = 0; moved && guard <= hits.length; guard++) {
    moved = false;
    for (const clip of hits) {
      const end = clip.start + clip.length;
      if (clip.start <= from + 1e-9 && end > from + 1e-9) {
        from = end;
        moved = true;
      }
    }
  }
  const headTrim = from - span.start;
  let tailLimit: number | null = null;
  for (const clip of hits) {
    if (clip.start > from + 1e-9) tailLimit = tailLimit === null ? clip.start : Math.min(tailLimit, clip.start);
  }
  const room = (tailLimit ?? span.end) - from;
  // Sin sitio para una pieza audible (todo pisado): en `cursor` es que era
  // otra toma; en `continuar` no se apila nunca, y se deja la pieza mínima.
  if (room < MIN_PIECE) {
    if (policy === 'cursor') return stackOver();
    return { ...free, headTrim, tailLimit: from + MIN_PIECE };
  }
  return { ...free, headTrim, tailLimit };
}
