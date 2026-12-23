/**
 * Dónde y en qué pista cae la PRÓXIMA toma — la decisión entera, pura.
 *
 * Antes la toma arrancaba siempre en el caret, y Stop lo devuelve a 0: grabar
 * la línea 1, parar y darle otra vez a Rec dejaba la línea 2 encima de la 1, en
 * otro carril y con la 1 muteada. Y la pista la elegía «la primera libre en
 * ese tramo», que podía ser la de la batería o una distinta en cada toma.
 *
 * Aquí viven las dos preguntas, sin store ni motor delante, para que el
 * grabador (`recorder.ts`, al arrancar y al guardar) y la Playlist (la marca de
 * «próxima toma») respondan con la MISMA función y no haya dos verdades:
 *
 * - `resolveRecordTarget`: en qué pista cae la toma de una entrada.
 * - `planRecordStart`: en qué beat empieza, desde dónde suena el pre-roll y si
 *   la toma se apila como versión alternativa o continúa la pista.
 *
 * Tres modos, y el de por defecto es el que pide el flujo de voz sobre beat:
 *
 * - **continuar**: la toma entra en el siguiente borde de rejilla después de lo
 *   último que haya en la pista. Si el caret está en un hueco a propósito,
 *   manda el caret. Nunca mutea nada.
 * - **toma**: otra versión encima del último tramo (o de la región de loop, o
 *   del clip bajo el caret), en un carril nuevo, con punch-out al final de la
 *   región. Es el comping de siempre, pero pedido, no por accidente.
 * - **cursor**: donde está el caret, como antes, pero un solape pequeño ya no
 *   convierte la toma en comping (ver `classifyOverlap` en `take-stack.ts`).
 */

import {
  beatsInBar,
  createPlaylistTrack,
  hasInputEffects,
  isDefaultPlaylistTrackName,
  pickColor,
  type Clip,
  type Command,
  type Id,
  type Project,
  type ResolvedInputRoute,
  type TimeSig,
  tr,
} from '@orbit/core';
import type { OverlapPolicy } from './take-stack';
import { localizedDefaultName } from '../i18n/default-names';

// ── Preferencias del grabador ───────────────────────────────────────────

export type RecordMode = 'continuar' | 'toma' | 'cursor';
export type RecordGrid = 'compas' | 'beat' | 'libre';

export const RECORD_MODES: readonly RecordMode[] = ['continuar', 'toma', 'cursor'];
export const RECORD_GRIDS: readonly RecordGrid[] = ['compas', 'beat', 'libre'];

/** Textos del selector de modo (menú del botón de grabar). */
export const RECORD_MODE_LABELS: Record<RecordMode, { label: string; hint: string }> = {
  continuar: {
    label: tr('Seguir después de lo último', 'Continue after the last take'),
    hint: tr('La toma entra en el siguiente compás tras lo último de la pista.', 'The take starts on the next bar after the last thing on the track.'),
  },
  toma: {
    label: tr('Nueva toma encima', 'New take on top'),
    hint: tr('Graba otra versión del último tramo en un carril aparte.', 'Records another version of the last section on a separate lane.'),
  },
  cursor: {
    label: tr('Desde el cursor', 'From the cursor'),
    hint: tr('La toma empieza donde está el cursor.', 'The take starts where the cursor is.'),
  },
};

export const RECORD_GRID_LABELS: Record<RecordGrid, string> = {
  compas: tr('Compás', 'Bar'),
  beat: 'Beat',
  libre: tr('Libre', 'Free'),
};

export interface RecordPrefs {
  mode: RecordMode;
  grid: RecordGrid;
  /** Compases de pre-roll (cuenta atrás) antes de la toma: 0, 1 o 2. */
  countInBars: number;
  /** ¿El metrónomo suena durante el pre-roll? Sin clic, solo suena el proyecto. */
  clickInCountIn: boolean;
  /** Recortar la cola de silencio hasta que se pulsó Stop (no destructivo). */
  trimSilence: boolean;
}

export const DEFAULT_RECORD_PREFS: RecordPrefs = {
  mode: 'continuar',
  grid: 'compas',
  countInBars: 1,
  clickInCountIn: true,
  trimSilence: true,
};

/** Clave en `window.orbit.settings`. */
export const RECORD_PREFS_KEY = 'recorder';

/**
 * Lo que se puede fiar de lo guardado. Devuelve SOLO las claves válidas: lo
 * ausente o corrupto no pisa el valor actual del store (ni el que haya puesto
 * un test, ni el que el usuario cambió mientras se leía el archivo).
 */
export function parseRecordPrefs(raw: unknown): Partial<RecordPrefs> {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: Partial<RecordPrefs> = {};
  if (typeof src['mode'] === 'string' && (RECORD_MODES as readonly string[]).includes(src['mode'])) {
    out.mode = src['mode'] as RecordMode;
  }
  if (typeof src['grid'] === 'string' && (RECORD_GRIDS as readonly string[]).includes(src['grid'])) {
    out.grid = src['grid'] as RecordGrid;
  }
  const bars = src['countInBars'];
  if (typeof bars === 'number' && Number.isFinite(bars)) {
    out.countInBars = Math.min(2, Math.max(0, Math.round(bars)));
  }
  if (typeof src['clickInCountIn'] === 'boolean') out.clickInCountIn = src['clickInCountIn'];
  if (typeof src['trimSilence'] === 'boolean') out.trimSilence = src['trimSilence'];
  return out;
}

/** El modo siguiente del ciclo (atajo de teclado / clic en el glifo). */
export function nextRecordMode(mode: RecordMode): RecordMode {
  const at = RECORD_MODES.indexOf(mode);
  return RECORD_MODES[(at + 1) % RECORD_MODES.length]!;
}

// ── Rejilla ─────────────────────────────────────────────────────────────

const EPS = 1e-3;

/** Paso de la rejilla de entrada, en beats (0 = libre). */
export function gridStep(grid: RecordGrid, timeSig: TimeSig): number {
  if (grid === 'compas') return beatsInBar(timeSig);
  if (grid === 'beat') return 1;
  return 0;
}

/**
 * El primer borde de rejilla en o después de `beat`. Un final que cae justo en
 * un compás (con tolerancia de 1e-3: el clip de 7.9995 beats es de 8) se queda
 * en ese compás, no salta al siguiente.
 */
export function snapUp(beat: number, grid: RecordGrid, timeSig: TimeSig): number {
  const step = gridStep(grid, timeSig);
  if (!(step > 0)) return Math.max(0, beat);
  return Math.max(0, Math.ceil((beat - EPS) / step) * step);
}

/** «compás 9» o «compás 9, beat 3» — 1-based, como lo cuenta el músico. */
export function barLabel(beat: number, timeSig: TimeSig): string {
  const bar = beatsInBar(timeSig);
  const index = Math.floor((beat + EPS) / bar);
  const inBar = beat - index * bar;
  if (inBar < EPS) return tr(`compás ${index + 1}`, `bar ${index + 1}`);
  return tr(`compás ${index + 1}, beat ${Math.floor(inBar + EPS) + 1}`, `bar ${index + 1}, beat ${Math.floor(inBar + EPS) + 1}`);
}

// ── Lo que hay en la pista ──────────────────────────────────────────────

/** Los clips de AUDIO de una pista, en cualquier carril, por orden de inicio. */
export function trackAudioClips(project: Project, trackId: Id | null): Clip[] {
  if (!trackId) return [];
  return Object.values(project.clips)
    .filter((clip) => clip.playlistTrackId === trackId && clip.kind === 'audio')
    .sort((a, b) => a.start - b.start);
}

/** Final del último clip de audio de la pista (cualquier carril); null si no hay. */
export function trackAudioEnd(project: Project, trackId: Id | null): number | null {
  let end: number | null = null;
  for (const clip of trackAudioClips(project, trackId)) {
    const e = clip.start + clip.length;
    if (end === null || e > end) end = e;
  }
  return end;
}

const contains = (clip: Clip, beat: number) => beat >= clip.start - EPS && beat < clip.start + clip.length - EPS;

export interface Span {
  start: number;
  end: number;
}

type Loop = { start: number; end: number } | null | undefined;
const loopOk = (loop: Loop): loop is Span => !!loop && loop.end > loop.start;

/**
 * La región que re-graba el modo TOMA, por prioridad: la selección de tiempo
 * (si la Playlist la pasa), la región de loop, el clip bajo el caret (salvo
 * en 0), el último clip de la pista. Null si la pista no tiene nada que re-grabar.
 */
export function resolvePunchRegion(
  project: Project,
  opts: { trackId: Id | null; caret: number; loop?: Loop; selection?: Span | null },
): Span | null {
  const sel = opts.selection;
  if (sel && sel.end > sel.start) return { start: Math.max(0, sel.start), end: sel.end };
  if (loopOk(opts.loop)) return { start: opts.loop.start, end: opts.loop.end };
  const clips = trackAudioClips(project, opts.trackId);
  // El caret en 0 es lo que deja Stop, no una elección: cuenta como «el último».
  const under = opts.caret > EPS ? clips.filter((clip) => contains(clip, opts.caret)) : [];
  const pick = under.length > 0
    ? under.reduce((a, b) => (b.start > a.start ? b : a))
    : clips.reduce<Clip | null>((a, b) => (!a || b.start + b.length > a.start + a.length ? b : a), null);
  return pick ? { start: pick.start, end: pick.start + pick.length } : null;
}

// ── Dónde empieza ───────────────────────────────────────────────────────

export interface RecordStartOptions {
  mode: RecordMode;
  /** Pista donde caerá la toma (la de `resolveRecordTarget`); null = aún no existe. */
  trackId: Id | null;
  /** Caret del transporte parado. */
  caret: number;
  playing: boolean;
  /** Beat actual extrapolado con el transporte en marcha. */
  currentBeat?: number;
  loop?: Loop;
  grid: RecordGrid;
  /** Compases de pre-roll antes de la toma. */
  prerollBars: number;
  timeSig: TimeSig;
  /** Selección de tiempo de la Playlist (para la región del modo toma). */
  selection?: Span | null;
  /** «Otra vez»: el beat donde empezó la línea que se repite. */
  again?: number;
}

export type RecordStartReason =
  /** «Otra vez»: donde empezó la última línea, apilando y sin final. */
  | 'otra-vez'
  /** El transporte ya rodaba: se pincha en vivo en el beat actual. */
  | 'vivo'
  /** Con loop activo, la toma vive dentro de la región. */
  | 'loop'
  /** La pista no tiene audio: caret (o 0). */
  | 'pista-vacia'
  /** Siguiente borde de rejilla tras lo último de la pista. */
  | 'tras-lo-ultimo'
  /** El caret estaba dentro de un clip: después de ese clip. */
  | 'tras-el-clip'
  /** El caret en un hueco vacío ENTRE clips: manda el caret. */
  | 'hueco'
  /**
   * El caret después de TODO lo de la pista (lo que deja Pausa justo al acabar
   * una línea): el siguiente borde de rejilla desde el caret.
   */
  | 'tras-el-cursor'
  /** Modo cursor. */
  | 'cursor'
  /** Modo toma: el inicio de la región que se re-graba. */
  | 'toma';

export interface RecordStartPlan {
  /** Beat donde entra la toma. */
  start: number;
  /** Beat desde el que suena el pre-roll (== start si no hay sitio o se rueda). */
  prerollFrom: number;
  /** La toma se apila como versión alternativa (carril nuevo, mutea lo que pisa). */
  stack: boolean;
  /** Regla de solapes para `classifyOverlap` al guardar. */
  policy: OverlapPolicy;
  reason: RecordStartReason;
  /** Solo con una selección de tiempo: la captura se para sola al llegar a `punch.end`. */
  punch: Span | null;
  /** El clip tras el que entra (para el aviso «tras “Toma 14.03”»). */
  afterClipId: Id | null;
}

/**
 * Dónde empieza la próxima toma. Ver la cabecera del módulo para los modos;
 * la regla común es que con el transporte rodando (pinchar en vivo) manda el
 * beat actual, en todos los modos, como siempre.
 */
export function planRecordStart(project: Project, opts: RecordStartOptions): RecordStartPlan {
  const bar = beatsInBar(opts.timeSig);
  const preroll = (start: number) => Math.max(0, start - Math.max(0, opts.prerollBars) * bar);
  const base = { punch: null, afterClipId: null } as const;

  if (opts.again !== undefined && (!loopOk(opts.loop) || (opts.again >= opts.loop.start && opts.again < opts.loop.end))) {
    return { ...base, start: opts.again, prerollFrom: preroll(opts.again), stack: true, policy: 'toma', reason: 'otra-vez' };
  }

  if (opts.playing) {
    const start = Math.max(0, opts.currentBeat ?? opts.caret);
    const stack = opts.mode === 'toma';
    return { ...base, start, prerollFrom: start, stack, policy: stack ? 'toma' : 'cursor', reason: 'vivo' };
  }

  // Con loop, el kernel envuelve: una toma que empezara fuera de la región
  // nacería en un beat que nunca se alcanza. Cada vuelta es una toma (carril).
  if (loopOk(opts.loop)) {
    const caret = opts.caret;
    const start = caret >= opts.loop.start && caret < opts.loop.end ? caret : opts.loop.start;
    return { ...base, start, prerollFrom: preroll(start), stack: true, policy: 'toma', reason: 'loop' };
  }

  const caret = Math.max(0, opts.caret);
  const clips = trackAudioClips(project, opts.trackId);

  if (opts.mode === 'cursor') {
    return { ...base, start: caret, prerollFrom: preroll(caret), stack: false, policy: 'cursor', reason: 'cursor' };
  }

  if (opts.mode === 'toma') {
    const region = resolvePunchRegion(project, {
      trackId: opts.trackId, caret, loop: null, selection: opts.selection ?? null,
    });
    if (!region) {
      return { ...base, start: caret, prerollFrom: preroll(caret), stack: false, policy: 'cursor', reason: 'pista-vacia' };
    }
    return {
      ...base, start: region.start, prerollFrom: preroll(region.start), stack: true, policy: 'toma',
      reason: 'toma',
      // Un final marcado a mano se respeta. El de la toma anterior no es un final:
      // tras un arranque en falso de un segundo, la nueva duraba un segundo.
      punch: opts.selection && opts.selection.end > opts.selection.start ? region : null,
    };
  }

  // CONTINUAR.
  if (clips.length === 0) {
    return { ...base, start: caret, prerollFrom: preroll(caret), stack: false, policy: 'continuar', reason: 'pista-vacia' };
  }
  const lastEnd = (list: Clip[]) => list.reduce<Clip>((a, b) => (b.start + b.length > a.start + a.length ? b : a), list[0]!);

  if (caret > EPS) {
    const under = clips.filter((clip) => contains(clip, caret));
    if (under.length === 0) {
      const end = trackAudioEnd(project, opts.trackId) ?? 0;
      if (caret >= end - EPS) {
        // Pausa deja el caret justo detrás de la última línea (a un pelo del
        // final, nunca en el compás): sin redondear, la toma entraba fuera de
        // tiempo. Después de TODO lo de la pista no hay hueco que respetar, así
        // que manda la rejilla, igual que tras Stop.
        const start = snapUp(caret, opts.grid, opts.timeSig);
        return { ...base, start, prerollFrom: preroll(start), stack: false, policy: 'continuar', reason: 'tras-el-cursor' };
      }
      // Un hueco puesto a propósito (rellenar entre dos líneas): manda el caret.
      return { ...base, start: caret, prerollFrom: preroll(caret), stack: false, policy: 'continuar', reason: 'hueco' };
    }
    // Dentro de un clip: después de ESE clip, encadenando si el borde de
    // rejilla cae dentro de otro.
    let after = lastEnd(under);
    let start = snapUp(after.start + after.length, opts.grid, opts.timeSig);
    for (let guard = 0; guard < clips.length; guard++) {
      const inside = clips.filter((clip) => contains(clip, start));
      if (inside.length === 0) break;
      after = lastEnd(inside);
      start = snapUp(after.start + after.length, opts.grid, opts.timeSig);
    }
    return {
      ...base, start, prerollFrom: preroll(start), stack: false, policy: 'continuar',
      reason: 'tras-el-clip', afterClipId: after.id,
    };
  }

  // Caret en 0 (lo que deja Stop): después de lo último de la pista.
  const last = lastEnd(clips);
  const start = snapUp(last.start + last.length, opts.grid, opts.timeSig);
  return {
    ...base, start, prerollFrom: preroll(start), stack: false, policy: 'continuar',
    reason: 'tras-lo-ultimo', afterClipId: last.id,
  };
}

// ── En qué pista ────────────────────────────────────────────────────────

export type RecordTargetSource =
  /** La ruta declara su pista: manda ella. */
  | 'declarada'
  /** La pista «Voz» del proyecto. */
  | 'voz'
  /** La última pista donde cayó una toma de esta entrada (esta sesión). */
  | 'memoria'
  /** Una pista que ya tiene tomas grabadas (al reabrir el proyecto). */
  | 'tomas'
  /** Una «Pista N» vacía de fábrica, renombrada con el nombre de la entrada. */
  | 'libre'
  /** Una pista nueva con el nombre de la entrada. */
  | 'nueva'
  /** Sin enrutado declarado: el plan de «preparar pista de voz». */
  | 'plan-voz';

export interface RecordTarget {
  trackId: Id;
  trackName: string;
  /** ¿La pista existe ya en el proyecto? (si no, nace en el batch de la toma). */
  exists: boolean;
  source: RecordTargetSource;
  /**
   * Lo que hay que despachar EN EL BATCH DE LA TOMA para que la pista exista,
   * se llame como la entrada y quede enlazada a la ruta (así la siguiente toma
   * ya es «declarada» y el armado se ve en la cabecera).
   */
  commands: Command[];
}

/**
 * El plan de voz que se aplica a la entrada implícita (inyectado: `vocal.ts`).
 * `mixerTrack` pide conservar el canal de mixer por el que ya entra el micro.
 */
export type VocalPlanFn = (
  project: Project,
  opts?: { mixerTrack?: number },
) => { trackId: Id; trackName: string; commands: Command[] };

/**
 * El canal de mixer de la entrada implícita que hay que RESPETAR al convertirla
 * en la ruta de «Voz», o undefined si se puede elegir uno libre.
 *
 * Se respeta cuando el usuario ya lo está usando de verdad: el monitor de
 * entrada está encendido (se está oyendo por ese canal, con su cadena) o ese
 * canal ya tiene efectos puestos, en inserts o en la entrada. Sin ninguna de las dos, el canal 1 que trae
 * la implícita de fábrica no es una elección y la voz va a su canal propio.
 */
export function implicitMixerToKeep(project: Project, route: ResolvedInputRoute): number | undefined {
  const index = route.mixerTrack;
  if (!(index > 0) || index >= project.mixer.length) return undefined;
  const track = project.mixer[index];
  if (!track) return undefined;
  // Los efectos de ENTRADA también cuentan (v3.20): con «Grabar con autotune»
  // el Autotune vive en la entrada de este canal, y mudar la voz a otro la
  // grabaría sin él. Esos son de la voz, así que ganan siempre.
  if (hasInputEffects(track)) return index;
  // N-01: si por ese canal ya suena el beat (el kick de «Nuevo beat» en el 1),
  // ni el monitor ni sus inserts son de la voz: el monitor encendido por el
  // canal 1 de fábrica no es una elección, y los efectos son del bombo. Quedarse
  // ahí sumaba voz y bombo en el mismo insert.
  if (insertCarriesOtherSound(project, index)) return undefined;
  const chain = track.slots.some((slot) => slot !== null);
  return route.monitor || chain ? index : undefined;
}

/**
 * ¿Al insert `index` ya le llega otro sonido? Un canal del rack, un carril de
 * la Playlist (salvo `exceptTrackId`, la propia pista de la voz), otra pista
 * del mixer o un envío. Es la parte de «ocupado» de `isMixerTrackFree`
 * (sound-library) que importa para no mezclar la voz con el beat: el nombre o
 * los inserts puestos no la hacen de otro, una fuente sí.
 */
export function insertCarriesOtherSound(project: Project, index: number, exceptTrackId?: Id | null): boolean {
  for (const id of project.channelOrder) if (project.channels[id]?.mixerTrack === index) return true;
  for (const lane of Object.values(project.playlistTracks)) {
    if (lane.id !== exceptTrackId && (lane.mixerTrack ?? 0) === index) return true;
  }
  for (const [j, t] of project.mixer.entries()) {
    if (j !== index && (t.routeTo === index || t.sends.some((s) => s.target === index))) return true;
  }
  return false;
}

export interface RecordTargetContext {
  arrangementId: Id;
  /** Pistas que ya se llevó otra entrada de ESTA grabación. */
  claimed: ReadonlySet<Id>;
  /** Última pista por entrada (clave: id de ruta, '' la implícita). */
  memory: ReadonlyMap<string, Id>;
  /** ¿Es la primera entrada armada? (la «voz» de la grabación). */
  primary: boolean;
  /** Cuántas entradas graban a la vez. */
  armedCount: number;
  vocalPlan: VocalPlanFn;
}

const norm = (value: string) => value.trim().toLocaleLowerCase();
const VOICE = /voz|mic|vocal/;

/** Clave de memoria de una ruta: su id, o '' la implícita. */
export const routeKey = (route: Pick<ResolvedInputRoute, 'routeId'>): string => route.routeId ?? '';

/**
 * En qué pista cae la toma de una entrada. Orden:
 *
 * 1. La pista que declara la ruta (la eligió el usuario: siempre gana).
 * 2. Sin enrutado declarado (la implícita): el plan de «Voz», el mismo que el
 *    botón Voz — Rec y Voz convergen en el mismo destino.
 * 3. La pista «Voz», si la entrada es de voz o es la única que graba.
 * 4. La última pista donde cayó una toma de esa entrada, aunque no haya solape.
 * 5. Para la entrada principal, la pista que ya tiene tomas grabadas.
 * 6. Una «Pista N» vacía de fábrica, renombrada con el nombre de la entrada.
 * 7. Una pista nueva con el nombre de la entrada (nunca «Grabaciones»).
 *
 * Nunca, salvo declarada, una pista con clips de patrón: la toma no puede
 * acabar en la pista de la batería. Lo que no es la declarada se enlaza a la
 * ruta en el mismo batch.
 */
export function resolveRecordTarget(
  project: Project,
  route: ResolvedInputRoute,
  ctx: RecordTargetContext,
): RecordTarget {
  const tracks = Object.values(project.playlistTracks)
    .filter((track) => track.arrangementId === ctx.arrangementId)
    .sort((a, b) => a.order - b.order);
  const clips = Object.values(project.clips);
  const hasPattern = (id: Id) => clips.some((c) => c.playlistTrackId === id && c.kind !== 'audio');
  const isEmpty = (id: Id) => !clips.some((c) => c.playlistTrackId === id);
  const usable = (id: Id | null | undefined) => {
    if (!id) return undefined;
    const track = project.playlistTracks[id];
    if (!track || track.arrangementId !== ctx.arrangementId) return undefined;
    if (ctx.claimed.has(id) || hasPattern(id)) return undefined;
    return track;
  };
  const link = (trackId: Id): Command[] =>
    route.routeId ? [{ type: 'patchInputRoute', routeId: route.routeId, patch: { playlistTrackId: trackId } }] : [];
  const found = (trackId: Id, source: RecordTargetSource, extra: Command[] = []): RecordTarget => ({
    trackId,
    trackName: project.playlistTracks[trackId]!.name,
    exists: true,
    source,
    commands: [...extra, ...link(trackId)],
  });

  // 1. Declarada.
  if (route.playlistTrackId) {
    const declared = project.playlistTracks[route.playlistTrackId];
    if (declared && declared.arrangementId === ctx.arrangementId) {
      return { trackId: declared.id, trackName: declared.name, exists: true, source: 'declarada', commands: [] };
    }
  }

  // 2. La implícita: el plan de voz (pista «Voz» + ruta armada y enlazada).
  //    La ruta que nace aquí SUSTITUYE a la implícita, que llevaba el monitor
  //    y la ganancia del monitor de entrada: si naciera con los de fábrica
  //    (monitor apagado, ganancia 1), quien grababa oyéndose dejaría de oírse
  //    al empezar la segunda toma. Misma regla que `addInputRoute` de
  //    `input-monitor.ts` al materializar la implícita.
  //    Y si el micro ya entraba por un canal de mixer en uso (monitor
  //    encendido o cadena puesta), la voz se queda en ESE canal: mudarla al
  //    «Voz» la dejaría sin la cadena con la que se estaba oyendo.
  if (!route.routeId) {
    const keep = implicitMixerToKeep(project, route);
    const plan = ctx.vocalPlan(project, keep !== undefined ? { mixerTrack: keep } : undefined);
    const commands = plan.commands.map((cmd): Command =>
      cmd.type === 'addInputRoute'
        ? { ...cmd, route: { ...cmd.route, monitor: route.monitor, gain: route.gain } }
        : cmd,
    );
    return {
      trackId: plan.trackId,
      trackName: plan.trackName,
      exists: !!project.playlistTracks[plan.trackId],
      source: 'plan-voz',
      commands,
    };
  }

  // 3. La pista Voz.
  if (ctx.armedCount === 1 || VOICE.test(norm(route.name))) {
    const voz = tracks.find((track) => norm(track.name) === 'voz' && usable(track.id));
    if (voz) return found(voz.id, 'voz');
  }

  // 4. Memoria de la sesión.
  const remembered = usable(ctx.memory.get(routeKey(route)));
  if (remembered) return found(remembered.id, 'memoria');

  // 5. Una pista con tomas grabadas (proyecto reabierto).
  if (ctx.primary) {
    let best: { id: Id; end: number } | null = null;
    for (const clip of clips) {
      if (clip.kind !== 'audio' || !clip.sampleId) continue;
      if (!project.samples[clip.sampleId]?.path.startsWith('recording:')) continue;
      if (!usable(clip.playlistTrackId)) continue;
      const end = clip.start + clip.length;
      if (!best || end > best.end) best = { id: clip.playlistTrackId, end };
    }
    if (best) return found(best.id, 'tomas');
  }

  // 6. Una «Pista N» vacía de fábrica.
  const spare = tracks.find((track) => isDefaultPlaylistTrackName(track.name) && isEmpty(track.id) && usable(track.id));
  if (spare) {
    const rename: Command[] = [{ type: 'patchPlaylistTrack', trackId: spare.id, patch: { name: route.name } }];
    return { ...found(spare.id, 'libre', rename), trackName: route.name };
  }

  // 7. Nueva.
  const track = createPlaylistTrack(ctx.arrangementId, tracks.length + ctx.claimed.size, route.name);
  track.color = pickColor(tracks.length + ctx.claimed.size);
  return {
    trackId: track.id,
    trackName: track.name,
    exists: false,
    source: 'nueva',
    commands: [{ type: 'addPlaylistTrack', track }, ...link(track.id)],
  };
}

// ── La próxima toma, de una vez ─────────────────────────────────────────

export interface NextTakeInput {
  project: Project;
  /** Entradas armadas (con su índice en la lista resuelta). */
  armed: readonly { index: number; route: ResolvedInputRoute }[];
  memory: ReadonlyMap<string, Id>;
  vocalPlan: VocalPlanFn;
  prefs: Pick<RecordPrefs, 'mode' | 'grid' | 'countInBars'>;
  caret: number;
  playing: boolean;
  currentBeat?: number;
  loop?: Loop;
  selection?: Span | null;
  /** «Otra vez» (ver `RecordStartOptions.again`). */
  again?: number;
}

export interface NextTake extends RecordStartPlan {
  mode: RecordMode;
  /** Pista de la entrada principal. */
  target: RecordTarget;
  /** Texto corto para la marca y el aviso: «Próxima toma · compás 9». */
  label: string;
  /**
   * Aviso cuando la toma cae donde ya no suena nada (después del final del
   * beat), con la salida: «Desde el cursor». Null si no hay nada que avisar.
   */
  warning: string | null;
}

/**
 * Dónde se acaba lo que suena en las DEMÁS pistas del arreglo (el beat), o
 * null si no hay nada. Los clips muteados no suenan y no cuentan.
 */
export function beatEnd(project: Project, arrangementId: Id, exceptTrackId: Id | null): number | null {
  let end: number | null = null;
  for (const clip of Object.values(project.clips)) {
    if (clip.muted || clip.playlistTrackId === exceptTrackId) continue;
    const track = project.playlistTracks[clip.playlistTrackId];
    if (!track || track.arrangementId !== arrangementId) continue;
    const e = clip.start + clip.length;
    if (end === null || e > end) end = e;
  }
  return end;
}

/**
 * «La próxima toma cae después del final del beat…»: en modo «Seguir después
 * de lo último», tras varias tomas la siguiente entra donde el beat ya se
 * acabó (la toma del compás 121 sobre un beat de 120), y grabar ahí es
 * grabar sin música. El aviso nombra la salida: «Desde el cursor».
 */
export function takeStartWarning(
  project: Project,
  plan: Pick<RecordStartPlan, 'start' | 'reason'>,
  mode: RecordMode,
  arrangementId: Id,
  targetTrackId: Id | null,
): string | null {
  if (plan.reason === 'vivo' || plan.reason === 'loop' || plan.reason === 'otra-vez' || mode === 'cursor') return null;
  const end = beatEnd(project, arrangementId, targetTrackId);
  if (end === null || end <= EPS || plan.start < end - EPS) return null;
  const lastBar = Math.floor(Math.max(0, end - EPS) / beatsInBar(project.timeSig)) + 1;
  return tr(
    `La próxima toma cae después del final del beat (el beat acaba en el compás ${lastBar}): no sonará nada debajo. Para grabar sobre el beat, pon el cursor donde quieras y elige «${RECORD_MODE_LABELS.cursor.label}».`,
    `The next take lands after the end of the beat (the beat ends at bar ${lastBar}): nothing will play underneath. To record over the beat, put the cursor where you want and choose “${RECORD_MODE_LABELS.cursor.label}”.`,
  );
}

/**
 * La próxima toma: pista de la entrada principal y dónde empieza. Es lo que
 * pinta la Playlist antes de grabar y lo que `startRecording` usa al arrancar.
 * Null si no hay ninguna entrada armada.
 */
export function planNextTake(input: NextTakeInput): NextTake | null {
  const primary = input.armed[0];
  if (!primary) return null;
  const project = input.project;
  const target = resolveRecordTarget(project, primary.route, {
    arrangementId: project.activeArrangementId,
    claimed: new Set(),
    memory: input.memory,
    primary: true,
    armedCount: input.armed.length,
    vocalPlan: input.vocalPlan,
  });
  const plan = planRecordStart(project, {
    mode: input.prefs.mode,
    trackId: target.exists ? target.trackId : null,
    caret: input.caret,
    playing: input.playing,
    ...(input.currentBeat !== undefined ? { currentBeat: input.currentBeat } : null),
    loop: input.loop ?? null,
    grid: input.prefs.grid,
    prerollBars: input.prefs.countInBars,
    timeSig: project.timeSig,
    selection: input.selection ?? null,
    ...(input.again !== undefined ? { again: input.again } : null),
  });
  return {
    ...plan,
    mode: input.prefs.mode,
    target,
    label: tr(`Próxima toma · ${barLabel(plan.start, project.timeSig)}`, `Next take · ${barLabel(plan.start, project.timeSig)}`),
    warning: takeStartWarning(
      project, plan, input.prefs.mode, project.activeArrangementId, target.exists ? target.trackId : null,
    ),
  };
}

/**
 * El aviso al arrancar cuando la toma NO entra donde está el caret: «Toma en
 * compás 9, tras «Toma 14.03».». Null cuando no hay nada que explicar.
 */
export function describeTakeStart(project: Project, plan: RecordStartPlan, caret: number): string | null {
  if (Math.abs(plan.start - caret) < EPS) return null;
  const where = barLabel(plan.start, project.timeSig);
  if (plan.reason === 'tras-lo-ultimo' || plan.reason === 'tras-el-clip') {
    const clip = plan.afterClipId ? project.clips[plan.afterClipId] : undefined;
    const name = clip?.sampleId ? project.samples[clip.sampleId]?.name : undefined;
    return name
      ? tr(`Toma en ${where}, tras «${name}».`, `Take at ${where}, after “${name}”.`)
      : tr(`Toma en ${where}, después de lo último de la pista.`, `Take at ${where}, after the last thing on the track.`);
  }
  if (plan.reason === 'tras-el-cursor') {
    return tr(`Toma en ${where}, el siguiente borde de rejilla tras el cursor.`, `Take at ${where}, the next grid line after the cursor.`);
  }
  if (plan.reason === 'otra-vez') return tr(`Otra vez desde el ${where}.`, `Again from ${where}.`);
  if (plan.reason === 'toma') return tr(`Nueva toma encima desde el ${where}.`, `New take on top from ${where}.`);
  return null;
}

/**
 * La línea corta junto al botón de grabar: «Próxima toma · compás 9 · Voz».
 * Rodando, la toma entra donde suena (en vivo); sin entrada armada, lo dice.
 */
export function nextTakeCaption(plan: NextTake | null): string {
  if (!plan) return tr('Sin entrada armada', 'No input armed');
  // «Voz» es un nombre de fábrica: en inglés se lee «Vocal» (C-14); un nombre
  // puesto por el usuario sale tal cual.
  const name = localizedDefaultName(plan.target.trackName);
  const where = plan.target.exists ? name : tr(`${name} (nueva)`, `${name} (new)`);
  if (plan.reason === 'vivo') return tr(`Graba en vivo · ${where}`, `Recording live · ${where}`);
  // En «Nueva toma encima» la marca no sigue a lo último: que el texto lo diga,
  // o quien grabó así la sesión anterior cree que su siguiente línea pisará el
  // compás 9 por un fallo (el modo se recuerda entre sesiones).
  const label = plan.stack
    ? plan.label.replace(/^Próxima toma/, 'Toma encima').replace(/^Next take/, 'Take on top')
    : plan.label;
  return `${label} · ${where}${plan.warning ? tr(' · después del final del beat', ' · after the end of the beat') : ''}`;
}

// ── ¿Se enseña la próxima toma? (C-30) ──────────────────────────────────────

/** Nombres de pista que son voz (sin acentos ni mayúsculas): «Voz», «Vocal», «Vox»… */
const VOICE_TRACK = /^(voz|vox|vocal|vocals|voice|lead vocal|ad-?libs?|dobles|coros?)\b/;

function plainName(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
}

/**
 * ¿Hay intención de grabar? Solo entonces el transporte enseña «Próxima toma ·
 * compás 1 · Voz» y la Playlist su línea roja: en un proyecto de beat, sin voz
 * ni nada armado, eran ruido visual siempre a la vista (C-30).
 *
 * Cuenta como intención:
 * - una toma en marcha (cuenta atrás, grabando o guardando);
 * - el micro abierto (preparando la voz o escuchándose);
 * - una entrada armada A MANO (`project.inputRoutes`; la implícita del
 *   sistema no cuenta: existe siempre);
 * - una pista de voz en el arreglo activo.
 *
 * Pura: la usan el transporte (`RecordMenu.tsx`) y la Playlist.
 */
export function recordingInView(
  project: Pick<Project, 'inputRoutes' | 'playlistTracks' | 'activeArrangementId'>,
  live: { listening: boolean; phase: 'idle' | 'countin' | 'recording' | 'saving' },
): boolean {
  if (live.phase !== 'idle' || live.listening) return true;
  for (const route of Object.values(project.inputRoutes ?? {})) {
    if (route?.armed) return true;
  }
  for (const track of Object.values(project.playlistTracks)) {
    if (track && track.arrangementId === project.activeArrangementId && VOICE_TRACK.test(plainName(track.name))) return true;
  }
  return false;
}
