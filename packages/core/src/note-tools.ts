/**
 * Herramientas de composición del Piano Roll.
 *
 * Todas las funciones son puras: reciben `readonly Note[]` y devuelven un
 * array NUEVO sin mutar la entrada. Las notas transformadas conservan su `id`
 * salvo que se indique; las creadas usan `newId()`. El resultado siempre viene
 * ordenado por `start` y después `key` (determinismo).
 */

import type { Command, NotePatch } from './commands';
import { newId } from './ids';
import { sameRepeat } from './model/note-repeat';
import type { Id, Note } from './model/types';

/** Tolerancia para comparar tiempos en beats. */
const EPS = 1e-6;
/** Duración mínima de un trozo/nota generada. */
const MIN_DUR = 1e-3;

/**
 * Recorrido de las alturas del acorde.
 *
 * - `up` / `down`: de grave a aguda y al revés.
 * - `updown` / `downup`: ida y vuelta sin repetir los extremos.
 * - `alternate`: alterna extremos hacia el centro (grave, aguda, 2ª grave…),
 *   que es el patrón que en FL suena a "alternate".
 * - `random`: al azar, pero determinista por semilla (misma semilla = mismo
 *   arpegio, que es lo que permite deshacer y rehacer sin sorpresas).
 * - `chord`: no arpegia — repite el acorde entero en cada paso.
 */
export type ArpMode = 'up' | 'down' | 'updown' | 'downup' | 'alternate' | 'random' | 'chord';

/** Rampas que recorren el ciclo del arpegio (los "Levels" de FL). */
export interface ArpLevels {
  /** Semitonos que se suman de la primera nota a la última (±). */
  pitch?: number;
  /** Velocity que se suma de la primera a la última (±, se acota a 0.05..1). */
  velocity?: number;
  /** Pan que se suma de la primera a la última (±, se acota a -1..1). */
  pan?: number;
}

export interface ArpeggiateOptions {
  /** Duración base de cada paso, en beats (antes del `timeMul`). */
  rate: number;
  /** Recorrido de las alturas del acorde. */
  mode: ArpMode;
  /** Octavas del ciclo (1 = solo las alturas originales; N añade +12·k). */
  octaves?: number;
  /** 'reverse' recorre las octavas de arriba abajo. */
  octaveMode?: 'normal' | 'reverse';
  /** Multiplica el paso (FL: Time mul). 1 = el `rate` tal cual. */
  timeMul?: number;
  /**
   * Largo de cada nota como fracción del paso (FL: Gate). 1 = pegadas,
   * 0.5 = staccato, >1 = se solapan. Nunca se sale del hueco del acorde.
   */
  gate?: number;
  /**
   * Todas las notas cuentan como UN acorde aunque no se solapen (FL: Group
   * notes). Sin esto, dos acordes seguidos se arpegian por separado — que es
   * casi siempre lo que se quiere, y por eso es lo de fábrica.
   */
  group?: boolean;
  /** Rampas a lo largo del ciclo. */
  levels?: ArpLevels;
  /** Semilla del modo `random` (determinista). */
  seed?: number;
}

export interface StrumOptions {
  /** Duración total del abanico, en beats. */
  spread: number;
  /** 'up' = la grave primero; 'down' = la aguda primero. */
  direction: 'up' | 'down';
  /**
   * Cómo se reparte el tiempo, de -1 a 1. 0: todas a la misma distancia. Hacia 1
   * la mano acelera y las últimas salen juntas; hacia -1, las primeras.
   */
  tension?: number;
}

export interface HumanizeOptions {
  /** Desplazamiento máximo de start, ±beats. */
  timing: number;
  /** Desplazamiento máximo de velocity, ±. */
  velocity: number;
  /** Semilla del RNG determinista (mulberry32). */
  seed: number;
}

export interface ChopOptions {
  /** Tamaño de cada trozo, en beats. */
  grid: number;
  /**
   * Fuerza a lo largo de los trozos, de -1 a 1. Hacia 1 suben hasta la de la
   * nota; hacia -1 bajan desde ella. 0: todos con la de la nota.
   */
  ramp?: number;
}

export interface LegatoOptions {
  /** Cada tecla por su lado: en una batería, un hat no acaba el bombo. */
  perKey?: boolean;
}

export interface GlueOptions {
  /** Hueco, en beats, que todavía cuenta como tocarse (1/32 si no se dice). */
  gap?: number;
}

export interface FlamOptions {
  /** Cuánto antes va el golpe suave, en beats. En tiempo, de 10 a 30 ms. */
  ahead: number;
  /** Su fuerza respecto a la de la nota (0,6 si no se dice: un 40 % menos). */
  level?: number;
  /** Las notas que ya hay: la que tiene otra pegada en su tecla no gana una más. */
  existing?: readonly Note[];
}

export interface RotateOptions {
  /** Cuánto se gira, en beats; negativo, hacia la izquierda. */
  by: number;
  /** Largo del patrón, en beats. */
  length: number;
}

/** Carácter rítmico del riff (cómo caen las notas dentro del compás). */
export type RiffCharacter = 'sostenido' | 'sincopado' | 'puntillo';

export interface RiffOptions {
  /** Semilla del RNG determinista (mulberry32): misma semilla = mismo riff. */
  seed: number;
  /** Tónica en semitonos 0..11 (0 = C). */
  root: number;
  /** Escala: intervalos en semitonos desde la tónica (como SCALES). */
  scale: readonly number[];
  /** Longitud en compases (≥ 1). */
  bars: number;
  /** Pulsos por compás (4 = 4/4). Por defecto 4. */
  beatsPerBar?: number;
  /** Densidad: notas por compás (se redondea y se limita a 1..32). */
  density: number;
  /** Octava más grave del rango (convención FL: C5 = 60 → octava 5). */
  octaveLow: number;
  /** Cuántas octavas abarca el riff desde `octaveLow` (≥ 1). */
  octaves: number;
  /** Carácter rítmico. */
  character: RiffCharacter;
  /** Beat inicial dentro del patrón (por defecto 0). */
  start?: number;
  /** Velocity de referencia 0..1 (por defecto 0.8). */
  velocity?: number;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Orden canónico del resultado: start y después key (sort estable). */
function byStartThenKey(a: Note, b: Note): number {
  return a.start - b.start || a.key - b.key;
}

/**
 * Agrupa las notas que se solapan en el tiempo (transitividad: A∩B y B∩C
 * juntan A, B y C). Tocarse justo en el borde no cuenta como solape.
 */
function groupOverlapping(notes: readonly Note[]): Note[][] {
  const src = [...notes].sort(byStartThenKey);
  const groups: Note[][] = [];
  let current: Note[] = [];
  let currentEnd = -Infinity;
  for (const n of src) {
    if (current.length > 0 && n.start < currentEnd - EPS) {
      current.push(n);
      currentEnd = Math.max(currentEnd, n.start + n.duration);
    } else {
      if (current.length > 0) groups.push(current);
      current = [n];
      currentEnd = n.start + n.duration;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

/** Tope de densidad del riff (notas por compás) — más es ruido, no música. */
const RIFF_MAX_DENSITY = 32;

/**
 * Pasos del paseo melódico, en GRADOS de la escala. Los cortos aparecen
 * repetidos: el riff se mueve casi siempre por grados vecinos y solo de vez en
 * cuando pega un salto (así suena a motivo y no a arpegio aleatorio).
 */
const RIFF_STEPS = [0, 1, -1, 1, -1, 2, -2, 1, -1, 2, -2, 3, -3, 4, -4, 1];

/** RNG determinista mulberry32 → floats uniformes en [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Herramientas ─────────────────────────────────────────────────────────────

/** Ordena el pool de alturas según el recorrido pedido. */
function arpCycle<T extends { key: number }>(
  pool: readonly T[],
  mode: ArpMode,
  rand: () => number,
): T[] {
  if (pool.length <= 1) return [...pool];
  switch (mode) {
    case 'up':
    case 'chord':
      return [...pool];
    case 'down':
      return [...pool].reverse();
    case 'downup': {
      const rev = [...pool].reverse();
      return pool.length > 2 ? [...rev, ...pool.slice(1, -1)] : rev;
    }
    case 'alternate': {
      // Extremos hacia el centro: grave, aguda, 2ª grave, 2ª aguda…
      const out: T[] = [];
      let lo = 0;
      let hi = pool.length - 1;
      while (lo <= hi) {
        out.push(pool[lo]!);
        if (lo !== hi) out.push(pool[hi]!);
        lo++;
        hi--;
      }
      return out;
    }
    case 'random': {
      // Fisher-Yates con el RNG determinista: un ciclo barajado que se repite.
      const out = [...pool];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    }
    case 'updown':
    default:
      // [p0..pn-1, pn-2..p1] — sin repetir extremos.
      return pool.length > 2 ? [...pool, ...[...pool].reverse().slice(1, -1)] : [...pool];
  }
}

/**
 * Arpegia acordes: agrupa las notas que se solapan y cada grupo se convierte
 * en una secuencia que recorre sus alturas según `mode`, rellenando la ventana
 * del grupo de inicio a fin (la última nota se recorta al borde). Cada nota
 * generada hereda velocity y pan de la nota de origen de su altura; todas son
 * nuevas (newId) y sin slide.
 *
 * El paso dura `rate × timeMul` y la nota ocupa `gate` de ese paso (por debajo
 * de 1 queda staccato, por encima se solapan), sin salirse nunca del hueco del
 * acorde. `levels` mete rampas de tono, velocity y pan a lo largo del ciclo:
 * ahí está la diferencia entre un arpegio de máquina y uno que respira.
 *
 * `group` fuerza a tratar TODAS las notas como un solo acorde aunque no se
 * solapen; sin él, dos acordes seguidos se arpegian por separado (que es lo
 * que se quiere casi siempre, y por eso es lo de fábrica).
 */
export function arpeggiate(notes: readonly Note[], opts: ArpeggiateOptions): Note[] {
  if (!Number.isFinite(opts.rate) || opts.rate <= 0) throw new Error(`arpeggiate: rate debe ser > 0 (${opts.rate})`);
  if (opts.octaves !== undefined && !Number.isFinite(opts.octaves)) throw new Error(`arpeggiate: octaves debe ser un número finito (${opts.octaves})`);
  if (opts.timeMul !== undefined && !Number.isFinite(opts.timeMul)) throw new Error(`arpeggiate: timeMul debe ser un número finito (${opts.timeMul})`);
  if (opts.gate !== undefined && !Number.isFinite(opts.gate)) throw new Error(`arpeggiate: gate debe ser un número finito (${opts.gate})`);
  if (opts.seed !== undefined && !Number.isFinite(opts.seed)) throw new Error(`arpeggiate: seed debe ser un número finito (${opts.seed})`);
  const octaves = Math.max(1, Math.floor(opts.octaves ?? 1));
  const timeMul = opts.timeMul !== undefined && opts.timeMul > 0 ? opts.timeMul : 1;
  const step = opts.rate * timeMul;
  const gate = opts.gate !== undefined && opts.gate > 0 ? opts.gate : 1;
  const reverse = opts.octaveMode === 'reverse';
  const levels = opts.levels ?? {};
  for (const [key, value] of Object.entries(levels)) {
    if (value !== undefined && !Number.isFinite(value)) {
      throw new Error(`arpeggiate: levels.${key} debe ser un número finito (${String(value)})`);
    }
  }
  const rand = mulberry32(opts.seed ?? 1);
  const out: Note[] = [];

  const groups = opts.group === true && notes.length > 0 ? [[...notes]] : groupOverlapping(notes);

  for (const group of groups) {
    const start = Math.min(...group.map((n) => n.start));
    const end = Math.max(...group.map((n) => n.start + n.duration));

    // Pool de alturas: cada nota del grupo × octavas.
    const base = [...group].sort((a, b) => a.key - b.key);
    const pool: { key: number; src: Note }[] = [];
    for (let k = 0; k < octaves; k++) {
      const shift = 12 * (reverse ? octaves - 1 - k : k);
      for (const n of base) pool.push({ key: n.key + shift, src: n });
    }
    pool.sort((a, b) => (reverse ? b.key - a.key : a.key - b.key));

    const cycle = arpCycle(pool, opts.mode, rand);
    // Pasos que caben en la ventana del acorde: hace falta ANTES de generar
    // para saber cuánto avanza cada rampa en cada paso.
    const steps = Math.max(1, Math.ceil((end - start - EPS) / step));

    for (let i = 0, t = start; t < end - EPS; i++, t += step) {
      const ramp = steps <= 1 ? 0 : i / (steps - 1);
      const duration = Math.max(MIN_DUR, Math.min(step * gate, end - t));
      // 'chord' no arpegia: suelta el acorde entero en cada paso.
      const picks = opts.mode === 'chord' ? cycle : [cycle[i % cycle.length]!];
      for (const pick of picks) {
        const key = Math.round(pick.key + (levels.pitch ?? 0) * ramp);
        if (key < 0 || key > 127) continue;
        out.push({
          id: newId(),
          start: t,
          duration,
          key,
          velocity: clamp(pick.src.velocity + (levels.velocity ?? 0) * ramp, 0.05, 1),
          pan: clamp(pick.src.pan + (levels.pan ?? 0) * ramp, -1, 1),
          slide: false,
        });
      }
    }
  }
  return out.sort(byStartThenKey);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Rasguea acordes: para cada grupo de notas que empiezan en el mismo beat
 * (tolerancia 1e-6), escalona sus inicios en orden de altura ('up' = la grave
 * primero) repartiendo `spread` beats entre las n notas (la primera queda en
 * su sitio, la última a +spread) según la `tension`. El final de cada nota no
 * cambia: la duración se acorta (mínimo 1e-3). Conserva ids.
 */
export function strum(notes: readonly Note[], opts: StrumOptions): Note[] {
  if (!Number.isFinite(opts.spread) || opts.spread < 0) {
    throw new Error(`strum: spread debe ser un número >= 0 (${opts.spread})`);
  }
  const tension = opts.tension ?? 0;
  if (!Number.isFinite(tension)) throw new Error(`strum: tension debe ser un número finito (${tension})`);
  // Por debajo de 1 las primeras se separan más; por encima, las últimas.
  const curve = 4 ** -clamp(tension, -1, 1);
  const src = [...notes].sort(byStartThenKey);
  const out: Note[] = [];

  let i = 0;
  while (i < src.length) {
    const anchor = src[i]!.start;
    const group: Note[] = [];
    while (i < src.length && Math.abs(src[i]!.start - anchor) <= EPS) {
      group.push(src[i]!);
      i++;
    }
    if (group.length === 1) {
      out.push({ ...group[0]! });
      continue;
    }
    const ordered = [...group].sort((a, b) =>
      opts.direction === 'up' ? a.key - b.key : b.key - a.key,
    );
    ordered.forEach((n, idx) => {
      const start = n.start + opts.spread * (idx / (ordered.length - 1)) ** curve;
      const end = n.start + n.duration;
      out.push({ ...n, start, duration: Math.max(MIN_DUR, end - start) });
    });
  }
  return out.sort(byStartThenKey);
}

/**
 * Humaniza timing y dinámica: desplaza cada start en ±`timing` beats (clamp a
 * ≥0) y cada velocity en ±`velocity` (clamp a 0.05..1). RNG determinista por
 * `seed` (mulberry32): la misma semilla y entrada dan el mismo resultado.
 * Conserva ids y duraciones.
 */
export function humanize(notes: readonly Note[], opts: HumanizeOptions): Note[] {
  if (!Number.isFinite(opts.timing) || opts.timing < 0) {
    throw new Error(`humanize: timing debe ser un número >= 0 (${opts.timing})`);
  }
  if (!Number.isFinite(opts.velocity) || opts.velocity < 0) {
    throw new Error(`humanize: velocity debe ser un número >= 0 (${opts.velocity})`);
  }
  if (!Number.isFinite(opts.seed)) throw new Error(`humanize: seed debe ser un número finito (${opts.seed})`);
  const rand = mulberry32(opts.seed);
  const out = notes.map((n) => {
    const dt = (rand() * 2 - 1) * opts.timing;
    const dv = (rand() * 2 - 1) * opts.velocity;
    return {
      ...n,
      start: Math.max(0, n.start + dt),
      velocity: Math.min(1, Math.max(0.05, n.velocity + dv)),
    };
  });
  return out.sort(byStartThenKey);
}

/**
 * Trocea cada nota en trozos consecutivos de `grid` beats desde su start
 * hasta cubrir su duración. El último trozo puede ser más corto (mínimo
 * 1e-3: un resto menor se absorbe en el trozo anterior). El primer trozo
 * conserva el id, los demás usan newId(); key/pan se copian, la velocity sigue
 * la rampa y slide solo queda en el último trozo si la nota lo tenía. Un redoble
 * se va: los golpes pasan a ser los trozos.
 */
export function chop(notes: readonly Note[], opts: ChopOptions): Note[] {
  if (!Number.isFinite(opts.grid) || opts.grid <= 0) throw new Error(`chop: grid debe ser > 0 (${opts.grid})`);
  const ramp = opts.ramp ?? 0;
  if (!Number.isFinite(ramp)) throw new Error(`chop: ramp debe ser un número finito (${ramp})`);
  const depth = Math.min(1, Math.abs(ramp));
  const out: Note[] = [];

  for (const { repeat: _, ...n } of notes) {
    const pieces: number[] = [];
    let remaining = n.duration;
    while (remaining > opts.grid + MIN_DUR) {
      pieces.push(opts.grid);
      remaining -= opts.grid;
    }
    pieces.push(Math.max(MIN_DUR, remaining));

    let t = n.start;
    pieces.forEach((duration, idx) => {
      const along = pieces.length === 1 ? 0 : idx / (pieces.length - 1);
      const fall = pieces.length === 1 ? 0 : depth * (ramp > 0 ? 1 - along : along);
      out.push({
        ...n,
        id: idx === 0 ? n.id : newId(),
        start: t,
        duration,
        velocity: fall === 0 ? n.velocity : clamp(n.velocity * (1 - fall), 0.05, 1),
        slide: idx === pieces.length - 1 ? n.slide : false,
      });
      t += duration;
    });
  }
  return out.sort(byStartThenKey);
}

/**
 * Legato: cada nota dura hasta que empieza la siguiente, se alargue o se acorte.
 * Las que empiezan a la vez (un acorde) cuentan como una, y la última se queda
 * como está. Conserva ids.
 *
 * Un slide no acaba la nota de la que sale: el motor solo desliza una voz que
 * sigue sonando, así que esa llega hasta la siguiente nota que ataca.
 */
export function legato(notes: readonly Note[], opts: LegatoOptions = {}): Note[] {
  const lanes = new Map<number, Note[]>();
  for (const n of [...notes].sort(byStartThenKey)) {
    const lane = opts.perKey ? n.key : 0;
    const list = lanes.get(lane);
    if (list) list.push(n);
    else lanes.set(lane, [n]);
  }
  const out: Note[] = [];
  for (const lane of lanes.values()) {
    lane.forEach((n, i) => {
      let { duration } = n;
      for (let j = i + 1; j < lane.length; j++) {
        const m = lane[j]!;
        if (m.start <= n.start + EPS) continue;
        if (n.slide || !m.slide) {
          duration = m.start - n.start;
          break;
        }
        duration = Math.max(duration, m.start + m.duration - n.start);
      }
      out.push({ ...n, duration: Math.max(MIN_DUR, duration) });
    });
  }
  return out.sort(byStartThenKey);
}

/**
 * Pega en una sola las notas de la misma tecla que se tocan o se pisan. Queda la
 * primera, con su id, su fuerza, su pan y su slide, hasta donde acababa la última.
 * Un hueco de hasta `gap` cuenta como tocarse: humanizar deja rendijas que no se ven.
 */
export function glue(notes: readonly Note[], opts: GlueOptions = {}): Note[] {
  const gap = opts.gap ?? 1 / 32;
  if (!Number.isFinite(gap) || gap < 0) throw new Error(`glue: gap debe ser un número >= 0 (${gap})`);
  const open = new Map<number, Note>();
  const out: Note[] = [];
  for (const n of [...notes].sort(byStartThenKey)) {
    const last = open.get(n.key);
    if (last && n.start <= last.start + last.duration + gap + EPS) {
      last.duration = Math.max(last.duration, n.start + n.duration - last.start);
      continue;
    }
    const copy = { ...n };
    open.set(n.key, copy);
    out.push(copy);
  }
  return out.sort(byStartThenKey);
}

/**
 * Flam: un golpe suave pegado justo antes de cada nota.
 *
 * Devuelve SOLO los golpes nuevos, como `chordify`: deshacer los quita y las
 * notas no se tocan. La nota se queda en su sitio; si antes no cabe (el primer
 * golpe del patrón), el suave va detrás. Ni un slide ni una nota que ya tiene
 * otra pegada en su tecla ganan uno: repetirlo no amontona golpes.
 */
export function flam(notes: readonly Note[], opts: FlamOptions): Note[] {
  if (!Number.isFinite(opts.ahead) || opts.ahead <= 0) throw new Error(`flam: ahead debe ser > 0 (${opts.ahead})`);
  const level = opts.level ?? 0.6;
  if (!Number.isFinite(level)) throw new Error(`flam: level debe ser un número finito (${level})`);
  const around = opts.existing ?? notes;
  const near = opts.ahead * 1.5 + EPS;
  const out: Note[] = [];
  for (const { repeat: _, ...n } of notes) {
    if (n.slide || around.some((m) => m.id !== n.id && m.key === n.key && Math.abs(m.start - n.start) <= near)) continue;
    out.push({
      ...n,
      id: newId(),
      start: n.start >= opts.ahead - EPS ? Math.max(0, n.start - opts.ahead) : n.start + opts.ahead,
      velocity: clamp(n.velocity * level, 0.05, 1),
    });
  }
  return out.sort(byStartThenKey);
}

/**
 * Gira las notas dentro del patrón: lo que sale por un lado entra por el otro. Es
 * la forma más rápida de probar otro ritmo con las mismas notas. Conserva ids. Lo
 * que está más allá del final no suena, y no se toca.
 */
export function rotate(notes: readonly Note[], opts: RotateOptions): Note[] {
  const { by, length } = opts;
  if (!Number.isFinite(by)) throw new Error(`rotate: by debe ser un número finito (${by})`);
  if (!Number.isFinite(length) || length <= 0) throw new Error(`rotate: length debe ser > 0 (${length})`);
  const out = notes.map((n) => {
    if (n.start >= length - EPS) return { ...n };
    const start = (((n.start + by) % length) + length) % length;
    return { ...n, start: length - start < EPS ? 0 : start };
  });
  return out.sort(byStartThenKey);
}

/** Sube o baja la fuerza de las notas, cada una hasta su tope (0,05 y 1). */
export function shiftVelocity(notes: readonly Note[], by: number): Note[] {
  if (!Number.isFinite(by)) throw new Error(`shiftVelocity: by debe ser un número finito (${by})`);
  return notes.map((n) => ({ ...n, velocity: clamp(n.velocity + by, 0.05, 1) })).sort(byStartThenKey);
}

/**
 * Las órdenes que llevan `before` a `after`: un parche con lo que cambió de cada
 * nota, y altas y bajas solo de las que aparecen o desaparecen. Así, en una sala,
 * lo que otro le hizo a la misma nota mientras tanto no se pierde.
 */
export function noteEditCommands(patternId: Id, channelId: Id, before: readonly Note[], after: readonly Note[]): Command[] {
  const was = new Map(before.map((n) => [n.id, n]));
  const stays = new Set(after.map((n) => n.id));
  const patches: NotePatch[] = [];
  const added: Note[] = [];
  const gone = before.filter((n) => !stays.has(n.id)).map((n) => n.id);
  for (const n of after) {
    const old = was.get(n.id);
    if (!old) {
      added.push(n);
      continue;
    }
    // El redoble no viaja en un parche (`note-repeat.ts`): se quita y se pone.
    if (!sameRepeat(old.repeat, n.repeat)) {
      gone.push(n.id);
      added.push(n);
      continue;
    }
    const patch: NotePatch = { id: n.id };
    if (old.start !== n.start) patch.start = n.start;
    if (old.duration !== n.duration) patch.duration = n.duration;
    if (old.key !== n.key) patch.key = n.key;
    if (old.velocity !== n.velocity) patch.velocity = n.velocity;
    if (old.pan !== n.pan) patch.pan = n.pan;
    if (old.slide !== n.slide) patch.slide = n.slide;
    if (Object.keys(patch).length > 1) patches.push(patch);
  }
  const commands: Command[] = [];
  if (gone.length > 0) commands.push({ type: 'removeNotes', patternId, channelId, noteIds: gone });
  if (patches.length > 0) commands.push({ type: 'patchNotes', patternId, channelId, patches });
  if (added.length > 0) commands.push({ type: 'addNotes', patternId, channelId, notes: added });
  return commands;
}

/**
 * Riff machine: genera un motivo melódico sobre una escala y tónica.
 *
 * El ritmo sale de una rejilla de `density` notas por compás (siempre
 * `density × bars` notas exactas) que el `character` desplaza y recorta:
 * 'sostenido' llena la rejilla ligado, 'sincopado' ancla el pie del compás y
 * manda el resto al contratiempo dejando huecos, y 'puntillo' hace parejas
 * larga-corta 3:1. Ninguna nota se solapa con la siguiente ni rebasa el final.
 *
 * Las alturas son un paseo por los GRADOS de la escala dentro del rango de
 * octavas (pasos cortos casi siempre, saltos sueltos; ver RIFF_STEPS), que
 * rebota en los bordes del rango. Cada compás tiende a empezar en nota del
 * acorde de tónica (grados 1, 3 y 5) para que el motivo tenga pie.
 *
 * **Determinista**: la misma `seed` con las mismas opciones da exactamente las
 * mismas notas (mulberry32, cero Math.random). Lo único que cambia entre dos
 * llamadas son los `id`, que siempre son nuevos (newId).
 */
export function riff(opts: RiffOptions): Note[] {
  if (!Number.isFinite(opts.bars)) throw new Error(`riff: bars debe ser un número finito (${opts.bars})`);
  const bars = Math.floor(opts.bars);
  if (bars <= 0) throw new Error(`riff: bars debe ser > 0 (${opts.bars})`);
  const beatsPerBar = opts.beatsPerBar ?? 4;
  if (!Number.isFinite(beatsPerBar) || beatsPerBar <= 0) throw new Error(`riff: beatsPerBar debe ser > 0 (${beatsPerBar})`);
  if (!Number.isFinite(opts.density)) throw new Error(`riff: density debe ser un número finito (${opts.density})`);
  if (!Number.isFinite(opts.octaves)) throw new Error(`riff: octaves debe ser un número finito (${opts.octaves})`);
  if (!Number.isFinite(opts.octaveLow)) throw new Error(`riff: octaveLow debe ser un número finito (${opts.octaveLow})`);
  if (!Number.isFinite(opts.root)) throw new Error(`riff: root debe ser un número finito (${opts.root})`);
  if (opts.velocity !== undefined && !Number.isFinite(opts.velocity)) {
    throw new Error(`riff: velocity debe ser un número finito (${opts.velocity})`);
  }
  if (opts.start !== undefined && !Number.isFinite(opts.start)) {
    throw new Error(`riff: start debe ser un número finito (${opts.start})`);
  }
  if (!Array.isArray(opts.scale)) throw new Error('riff: scale debe ser una lista de intervalos');
  const perBar = Math.min(RIFF_MAX_DENSITY, Math.max(1, Math.round(opts.density)));
  const octaves = Math.max(1, Math.floor(opts.octaves));

  // Grados únicos y ordenados de la escala (0..11 desde la tónica).
  const degrees = [...new Set(opts.scale.map((s) => ((s % 12) + 12) % 12))].sort((a, b) => a - b);
  if (degrees.length === 0) throw new Error('riff: la escala no tiene ni un grado');
  const root = ((Math.round(opts.root) % 12) + 12) % 12;
  const inSc = (key: number) => degrees.includes((((key - root) % 12) + 12) % 12);

  // Pool de alturas: las de la escala dentro del rango de octavas pedido.
  const lowKey = Math.max(0, Math.floor(opts.octaveLow) * 12);
  const highKey = Math.min(127, lowKey + octaves * 12 - 1);
  const pool: number[] = [];
  for (let k = lowKey; k <= highKey; k++) if (inSc(k)) pool.push(k);
  if (pool.length === 0) throw new Error('riff: ninguna nota de la escala cabe en el rango');
  const last = pool.length - 1;
  /** Índices del pool que son nota del acorde de tónica (grados 1, 3 y 5). */
  const chordKeys = new Set(
    [0, 2, 4].map((d) => (root + (degrees[d % degrees.length] ?? 0)) % 12),
  );

  const rand = mulberry32(opts.seed);
  const riffStart = Math.max(0, opts.start ?? 0);
  const riffEnd = riffStart + bars * beatsPerBar;
  const baseVel = opts.velocity ?? 0.8;
  const slot = beatsPerBar / perBar;

  // ── Rejilla rítmica (starts y duraciones "de intención") ──
  const starts: number[] = [];
  const durations: number[] = [];
  for (let b = 0; b < bars; b++) {
    for (let i = 0; i < perBar; i++) {
      const slotStart = riffStart + b * beatsPerBar + i * slot;
      if (opts.character === 'sincopado') {
        // Ancla el pie del compás y manda el resto al contratiempo (con hueco).
        starts.push(slotStart + (i === 0 ? 0 : slot / 2));
        durations.push(slot * 0.5);
      } else if (opts.character === 'puntillo') {
        const off = i % 2 === 1;
        starts.push(slotStart + (off ? slot * 0.5 : 0));
        durations.push(slot * (off ? 0.5 : 1.5));
      } else {
        starts.push(slotStart);
        durations.push(slot);
      }
    }
  }
  // Recorte: nadie pisa a la siguiente ni rebasa el final del riff.
  for (let i = 0; i < starts.length; i++) {
    const limit = (i + 1 < starts.length ? starts[i + 1]! : riffEnd) - starts[i]!;
    durations[i] = Math.max(MIN_DUR, Math.min(durations[i]!, limit));
  }

  // ── Alturas: paseo por grados con rebote en los bordes del rango ──
  // Arranca en la tónica más cercana al centro del rango (o el centro si la
  // escala no tiene tónica, p. ej. una escala exótica sin el grado 0).
  const mid = Math.floor(last / 2);
  let idx = mid;
  for (let d = 0; d <= pool.length; d++) {
    if (pool[mid - d] !== undefined && pool[mid - d]! % 12 === root) { idx = mid - d; break; }
    if (pool[mid + d] !== undefined && pool[mid + d]! % 12 === root) { idx = mid + d; break; }
  }

  const out: Note[] = [];
  for (let n = 0; n < starts.length; n++) {
    if (n > 0) {
      const barHead = n % perBar === 0;
      if (barHead && rand() < 0.65) {
        // Pie de compás: a la nota del acorde de tónica más cercana.
        if (!chordKeys.has(pool[idx]! % 12)) {
          for (let d = 1; d <= pool.length; d++) {
            const down = idx - d;
            if (down >= 0 && chordKeys.has(pool[down]! % 12)) { idx = down; break; }
            const up = idx + d;
            if (up <= last && chordKeys.has(pool[up]! % 12)) { idx = up; break; }
          }
        }
      } else {
        const step = RIFF_STEPS[Math.floor(rand() * RIFF_STEPS.length)] ?? 0;
        let next = idx + step;
        // Rebote: en vez de clavarse en el borde, el motivo da la vuelta.
        if (next < 0) next = -next;
        if (next > last) next = 2 * last - next;
        idx = Math.min(last, Math.max(0, next));
      }
    }
    const onBeat = Math.abs(starts[n]! - Math.round(starts[n]!)) < EPS;
    const velocity = Math.min(
      1,
      Math.max(0.05, baseVel + (onBeat ? 0.08 : -0.06) + (rand() - 0.5) * 0.12),
    );
    out.push({
      id: newId(),
      start: starts[n]!,
      duration: durations[n]!,
      key: pool[idx]!,
      velocity,
      pan: 0,
      slide: false,
    });
  }
  return out.sort(byStartThenKey);
}

// ── Acordes sobre notas ya escritas ──────────────────────────────────────────

export interface ChordifyOptions {
  /** Intervalos del acorde en semitonos desde la nota (0 = la propia nota). */
  intervals: readonly number[];
  /**
   * Escala a la que ajustar las notas añadidas. Sin ella el acorde es FIJO
   * (los mismos semitonos siempre); con ella cada nota se arrima al grado mas
   * cercano de la escala, que es lo que hace que una progresión suene a
   * tonalidad y no a la misma forma copiada arriba y abajo.
   */
  scale?: readonly number[];
  /** Tónica de la escala en semitonos 0..11 (0 = C). Solo con `scale`. */
  root?: number;
  /** Tecla más aguda permitida (por defecto 127). */
  maxKey?: number;
  /**
   * Notas que YA existen en el canal. Lo que caiga encima de una de ellas no
   * se añade: si no, aplicar el acorde dos veces (o sobre una nota que ya
   * forma parte de otro acorde) apila notas idénticas que suenan +6 dB y solo
   * se ven al moverlas.
   */
  existing?: readonly Note[];
}

/** Arrima una tecla al grado más cercano de la escala (empate: hacia abajo). */
function nearestInScale(key: number, root: number, scale: readonly number[], maxKey: number): number {
  if (inScaleList(key, root, scale)) return key;
  for (let d = 1; d <= 6; d++) {
    if (key - d >= 0 && inScaleList(key - d, root, scale)) return key - d;
    if (key + d <= maxKey && inScaleList(key + d, root, scale)) return key + d;
  }
  return key;
}

function inScaleList(midi: number, root: number, scale: readonly number[]): boolean {
  const rel = (((midi - root) % 12) + 12) % 12;
  return scale.includes(rel);
}

/**
 * Convierte cada nota en un acorde y devuelve SOLO las notas nuevas.
 *
 * Devuelve lo que hay que añadir, no el conjunto entero, porque así el que
 * llama lo manda con un único `addNotes` y deshacer quita exactamente el
 * acorde sin tocar las notas originales (que conservan su id, su velocity y
 * su slide).
 *
 * Las notas generadas heredan start, duración, velocity y pan de su nota
 * madre, y nunca llevan slide: el glide es de la fundamental.
 */
export function chordify(notes: readonly Note[], opts: ChordifyOptions): Note[] {
  if (!Array.isArray(opts.intervals) || opts.intervals.some((iv) => typeof iv !== 'number' || !Number.isFinite(iv))) {
    throw new Error('chordify: intervals debe ser una lista de semitonos finitos');
  }
  const maxKey = opts.maxKey ?? 127;
  if (!Number.isInteger(maxKey) || maxKey < 0 || maxKey > 127) {
    throw new Error(`chordify: maxKey debe ser un entero MIDI 0..127 (${String(opts.maxKey)})`);
  }
  const intervals = [...new Set(opts.intervals)].sort((a, b) => a - b);
  if (intervals.length === 0) return [];

  const taken = new Set<string>();
  const at = (key: number, start: number) => `${key}@${start.toFixed(6)}`;
  for (const n of opts.existing ?? notes) taken.add(at(n.key, n.start));

  const out: Note[] = [];
  for (const n of notes) {
    for (const iv of intervals) {
      let key = n.key + iv;
      if (opts.scale && opts.scale.length > 0) {
        key = nearestInScale(key, ((opts.root ?? 0) % 12 + 12) % 12, opts.scale, maxKey);
      }
      if (key < 0 || key > maxKey) continue;
      const slot = at(key, n.start);
      if (taken.has(slot)) continue;
      taken.add(slot);
      out.push({
        id: newId(),
        start: n.start,
        duration: n.duration,
        key,
        velocity: n.velocity,
        pan: n.pan,
        slide: false,
        ...(n.repeat ? { repeat: { ...n.repeat } } : {}),
      });
    }
  }
  return out.sort(byStartThenKey);
}
