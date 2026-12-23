/**
 * La vista SIMPLE del Autotune, en puro: el mismo efecto y los mismos
 * parámetros que Avanzada, contados para quien no sabe qué es «retune speed».
 *
 * ── El control de fuerza ────────────────────────────────────────────────────
 *
 * Un número de 0 (casi sin tocar) a 100 (robot) que mueve a la vez los cinco
 * parámetros que hacen que una voz suene más o menos afinada: velocidad,
 * cantidad, naturalidad, flex y vibrato. La curva pasa EXACTAMENTE por los
 * presets de core (`AUTOTUNE_PRESETS`), así que elegir un estilo y mover la
 * fuerza son la misma cosa y no hay valores escritos dos veces:
 *
 *     0 casi nada · 25 Suave · 50 Natural · 75 Reggaetón · 100 Trap y Robot
 *
 * Entre dos anclas cada parámetro va de uno a otro sin cambiar de sentido: la
 * curva es monótona en los cinco. La ida y vuelta es exacta (los valores salen
 * de una tabla de 101 posiciones), y si los parámetros no caen en ninguna es
 * que se tocaron en Avanzada: `strengthOf` da la posición más parecida y
 * `exact: false`, para que la vista lo DIGA en vez de pisarlos.
 */

import {
  AUTOTUNE_SCALES,
  KEY_ROOT_NAMES,
  autotuneKeyParams,
  findAutotunePreset,
  projectKeyLabel,
  scaleLabel,
  tr,
  type Command,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import { fullParams, paramCommand, paramMergeKey, paramValue, presetCommand, specFor, type SlotAddress } from './autotune-actions';
import { activeRelative, relClass } from './note-mask';

// ── Fuerza ↔ parámetros ─────────────────────────────────────────────────────

/** Los parámetros que mueve la fuerza (los demás no los toca). */
export const STRENGTH_KEYS = ['speed', 'amount', 'humanize', 'flex', 'vibrato'] as const;
export type StrengthKey = (typeof STRENGTH_KEYS)[number];
export type StrengthParams = Record<StrengthKey, number>;

const presetStrength = (id: string): StrengthParams => {
  const p = findAutotunePreset(id)!.params;
  return { speed: p['speed']!, amount: p['amount']!, humanize: p['humanize']!, flex: p['flex']!, vibrato: p['vibrato']! };
};

/** Por debajo de «Suave»: solo recoge lo que se va mucho. */
const BARELY: StrengthParams = { speed: 200, amount: 0.55, humanize: 0.75, flex: 0.5, vibrato: 1 };

/** Dónde cae cada preset en la escala. */
export const STRENGTH_ANCHORS: readonly { at: number; params: StrengthParams }[] = [
  { at: 0, params: BARELY },
  { at: 25, params: presetStrength('boom-bap-suave') },
  { at: 50, params: presetStrength('natural') },
  { at: 75, params: presetStrength('reggaeton') },
  { at: 100, params: presetStrength('trap-duro') },
];

/** La velocidad se oye por proporción (de 8 a 0 ms cambia más que de 120 a 112). */
const speedToEar = (ms: number): number => Math.log(ms + 8);
const earToSpeed = (x: number): number => Math.exp(x) - 8;

/** Los parámetros de una fuerza 0..100 (entera). */
export function strengthParams(strength: number): StrengthParams {
  const s = Math.min(100, Math.max(0, Math.round(strength)));
  const next = STRENGTH_ANCHORS.findIndex((a) => a.at >= s);
  const b = STRENGTH_ANCHORS[next]!;
  if (b.at === s) return { ...b.params };
  const a = STRENGTH_ANCHORS[next - 1]!;
  const t = (s - a.at) / (b.at - a.at);
  const mix = (x: number, y: number): number => x + (y - x) * t;
  const round = (v: number, decimals: number): number => Number(v.toFixed(decimals));
  return {
    speed: round(earToSpeed(mix(speedToEar(a.params.speed), speedToEar(b.params.speed))), 2),
    amount: round(mix(a.params.amount, b.params.amount), 4),
    humanize: round(mix(a.params.humanize, b.params.humanize), 4),
    flex: round(mix(a.params.flex, b.params.flex), 4),
    vibrato: round(mix(a.params.vibrato, b.params.vibrato), 4),
  };
}

const TABLE: readonly StrengthParams[] = Array.from({ length: 101 }, (_, s) => strengthParams(s));

/** Cuánto se separan dos ajustes, con cada parámetro en 0..1. */
function distance(a: StrengthParams, b: StrengthParams): number {
  const speed = (speedToEar(a.speed) - speedToEar(b.speed)) / (speedToEar(400) - speedToEar(0));
  let sum = speed * speed;
  for (const key of STRENGTH_KEYS) if (key !== 'speed') sum += (a[key] - b[key]) ** 2;
  return sum;
}

export interface StrengthReading {
  /** 0..100: la posición de estos parámetros, o la más parecida. */
  value: number;
  /** false = los parámetros se tocaron en Avanzada y no son ninguna posición. */
  exact: boolean;
}

export function strengthOf(slot: Pick<EffectSlot, 'params'>): StrengthReading {
  const have = Object.fromEntries(STRENGTH_KEYS.map((k) => [k, paramValue(slot, k)])) as StrengthParams;
  let value = 0;
  let best = Infinity;
  for (let s = 0; s <= 100; s++) {
    const d = distance(TABLE[s]!, have);
    if (d < best) {
      best = d;
      value = s;
    }
  }
  const at = TABLE[value]!;
  return { value, exact: STRENGTH_KEYS.every((k) => Math.abs(at[k] - have[k]) < 1e-6) };
}

/**
 * Mover la fuerza: un batch con los CINCO parámetros siempre (aunque alguno no
 * cambie): el inverso de la primera pulsación es el que deshace todo el
 * arrastre, y tiene que devolverlos todos.
 */
export function strengthCommand(a: SlotAddress, strength: number): Command {
  const params = strengthParams(strength);
  return { type: 'batch', label: STRENGTH_LABEL, commands: STRENGTH_KEYS.map((key) => paramCommand(a, key, params[key])) };
}

export const STRENGTH_LABEL = tr('Orbit Tune: fuerza', 'Orbit Tune: strength');

export function strengthMergeKey(a: SlotAddress): string {
  return paramMergeKey(a, 'fuerza');
}

/** Qué se va a notar a esta fuerza, en una frase. */
export function strengthText(value: number): string {
  if (value < 13) return tr('Casi no se nota: solo recoge las notas que se van mucho.', 'Barely there: it only catches notes that drift a lot.');
  if (value < 38) return tr('Suave: corrige despacio y tu voz sigue sonando a ti.', 'Soft: it corrects slowly and your voice still sounds like you.');
  if (value < 63) return tr('Natural: suenas afinado sin que se note el efecto.', 'Natural: you sound in tune without hearing the effect.');
  if (value < 88) return tr('Pegado: afinado y brillante, ya se oye el efecto.', 'Tight: in tune and bright, you can already hear the effect.');
  return tr('Robot: salta de nota en nota, sin deslizarse ni vibrar.', 'Robot: it jumps from note to note, with no glide or vibrato.');
}

// ── Estilos ─────────────────────────────────────────────────────────────────

export interface SimpleStyle {
  /** Id del preset de core que pone. */
  presetId: string;
  label: string;
  hint: string;
}

/** Los cinco estilos de la vista Simple (Ardilla es un efecto: está en Avanzada). */
export const SIMPLE_STYLES: readonly SimpleStyle[] = [
  { presetId: 'boom-bap-suave', label: tr('Suave', 'Soft'), hint: tr('Para rap y voz hablada: apenas corrige.', 'For rap and spoken vocals: it barely corrects.') },
  { presetId: 'natural', label: 'Natural', hint: tr('Suenas a ti, pero afinado.', 'You sound like yourself, but in tune.') },
  { presetId: 'reggaeton', label: tr('Reggaetón', 'Reggaeton'), hint: tr('Afinado y brillante, sin llegar a robot.', 'In tune and bright, without going robotic.') },
  { presetId: 'trap-duro', label: 'Trap', hint: tr('El salto de nota en nota que se oye en el trap.', 'The note-to-note jump you hear in trap.') },
  { presetId: 'robot-extremo', label: 'Robot', hint: tr('Todo clavado, hasta la voz susurrada.', 'Everything locked in, even whispered vocals.') },
];

/** El estilo puesto, por los parámetros que fija un preset; null si es un ajuste propio. */
export function styleCommand(a: SlotAddress, slot: Pick<EffectSlot, 'params'>, presetId: string): Command | null {
  return presetCommand(a, slot, presetId);
}

// ── Tonalidad ───────────────────────────────────────────────────────────────

export interface KeyStatus {
  /** El Autotune afina a la tonalidad del tema (y sin notas elegidas a mano). */
  matches: boolean;
  /** «Re menor natural», o null si el tema no tiene. */
  songLabel: string | null;
  /** A qué afina el Autotune ahora. */
  tuneLabel: string;
  /** Hay notas elegidas a mano en Avanzada: mandan sobre la escala. */
  customNotes: boolean;
}

/** «Re menor natural», «cualquier nota». */
export function tuneKeyLabel(root: number, scale: number): string {
  if (Math.round(scale) === 0) return tr('cualquier nota', 'any note');
  const name = AUTOTUNE_SCALES[Math.min(AUTOTUNE_SCALES.length - 1, Math.max(0, Math.round(scale)))]!;
  return `${KEY_ROOT_NAMES[((Math.round(root) % 12) + 12) % 12]!} ${scaleLabel(name).toLowerCase()}`;
}

export function keyStatus(project: Pick<Project, 'key'>, slot: Pick<EffectSlot, 'params'>): KeyStatus {
  const root = paramValue(slot, 'root');
  const scale = paramValue(slot, 'scale');
  const customNotes = Math.round(paramValue(slot, 'noteMask')) !== 0;
  const want = project.key ? autotuneKeyParams(project.key) : null;
  return {
    matches: want !== null && !customNotes && want.root === root && want.scale === scale,
    songLabel: project.key ? projectKeyLabel(project.key) : null,
    tuneLabel: tuneKeyLabel(root, scale),
    customNotes,
  };
}

/**
 * Afinar a una tonalidad elegida: tónica, escala y fuera las notas a mano (con
 * ellas puestas, cambiar la escala no haría nada). null si ya está así.
 */
export function keyCommand(a: SlotAddress, slot: Pick<EffectSlot, 'params'>, root: number, scale: number): Command | null {
  const commands: Command[] = [];
  const set = (key: string, value: number): void => {
    if (paramValue(slot, key) !== value) commands.push(paramCommand(a, key, value));
  };
  set('root', root);
  set('scale', scale);
  set('noteMask', 0);
  if (commands.length === 0) return null;
  return commands.length === 1 ? commands[0]! : { type: 'batch', label: KEY_LABEL, commands };
}

export const KEY_LABEL = tr('Orbit Tune: tonalidad', 'Orbit Tune: key');

/** Igualar al tema; null si el tema no tiene tonalidad o ya coinciden. */
export function matchKeyCommand(a: SlotAddress, project: Pick<Project, 'key'>, slot: Pick<EffectSlot, 'params'>): Command | null {
  if (!project.key) return null;
  const { root, scale } = autotuneKeyParams(project.key);
  return keyCommand(a, slot, root, scale);
}

/** El valor del desplegable: «song» o «tónica:escala». */
export const SONG_KEY_VALUE = 'song';

export interface KeyOption {
  value: string;
  label: string;
}

/**
 * Lo que ofrece el desplegable: la del tema, cualquier nota, y mayor y menor de
 * cada tónica. Si en Avanzada se eligió otra escala (Dórico…), entra también:
 * el desplegable nunca puede enseñar una que no es la puesta.
 */
export function keyOptions(project: Pick<Project, 'key'>, slot: Pick<EffectSlot, 'params'>): { value: string; options: KeyOption[] } {
  const status = keyStatus(project, slot);
  const scale = Math.round(paramValue(slot, 'scale'));
  const root = scale === 0 ? 0 : Math.round(paramValue(slot, 'root'));
  const current = `${root}:${scale}`;
  const options: KeyOption[] = [];
  if (status.songLabel) options.push({ value: SONG_KEY_VALUE, label: tr(`La del tema: ${status.songLabel}`, `The song’s: ${status.songLabel}`) });
  options.push({ value: '0:0', label: tr('Cualquier nota (la más cercana)', 'Any note (the nearest one)') });
  for (const s of [2, 1]) for (let r = 0; r < 12; r++) options.push({ value: `${r}:${s}`, label: tuneKeyLabel(r, s) });
  if (!options.some((o) => o.value === current)) options.push({ value: current, label: tuneKeyLabel(root, scale) });
  return { value: status.matches ? SONG_KEY_VALUE : current, options };
}

/** El comando de una opción del desplegable. */
export function keyOptionCommand(a: SlotAddress, project: Pick<Project, 'key'>, slot: Pick<EffectSlot, 'params'>, value: string): Command | null {
  if (value === SONG_KEY_VALUE) return matchKeyCommand(a, project, slot);
  const [root, scale] = value.split(':').map(Number);
  if (root === undefined || scale === undefined || !Number.isInteger(root) || !Number.isInteger(scale)) return null;
  // «Cualquier nota» no mueve la tónica: no cambia nada y sería un paso de más.
  return keyCommand(a, slot, scale === 0 ? paramValue(slot, 'root') : root, scale);
}

// ── Tipo de voz ─────────────────────────────────────────────────────────────

/** De grave a aguda (los valores son los de la perilla `range`). */
export const VOICE_TYPES: readonly { range: number; label: string; hint: string }[] = [
  { range: 2, label: tr('Grave', 'Low'), hint: tr('Voz de pecho, muy baja', 'Deep, chesty voice') },
  { range: 1, label: tr('Media', 'Medium'), hint: tr('La mayoría de las voces', 'Most voices') },
  { range: 0, label: tr('Aguda', 'High'), hint: tr('Voz alta, falsete', 'High voice, falsetto') },
];

// ── Lo que se tocó en Avanzada ──────────────────────────────────────────────

/** Nombres llanos de lo que la vista Simple no enseña, con su valor «en su sitio». */
const EXTRAS: readonly { key: string; neutral: number; label: string }[] = [
  { key: 'noteMask', neutral: 0, label: tr('notas elegidas a mano', 'hand-picked notes') },
  { key: 'transpose', neutral: 0, label: tr('transponer', 'transpose') },
  { key: 'formant', neutral: 0, label: tr('formante', 'formant') },
  { key: 'preserve', neutral: 1, label: tr('formantes sin conservar', 'formants not preserved') },
  { key: 'vibDepth', neutral: 0, label: tr('vibrato añadido', 'added vibrato') },
  { key: 'midi', neutral: 0, label: tr('modo MIDI', 'MIDI mode') },
  { key: 'mode', neutral: 1, label: tr('modo Formantes', 'Formants mode') },
];

/** Lo que está puesto en Avanzada y aquí no se ve (vacío = nada escondido). */
export function advancedExtras(slot: Pick<EffectSlot, 'params'>): string[] {
  const out = EXTRAS.filter((e) => Math.round(paramValue(slot, e.key) * 100) !== e.neutral * 100).map((e) => e.label);
  if (Math.round(paramValue(slot, 'range')) === 3) out.push(tr('detección de instrumento', 'instrument tracking'));
  return out;
}

/** Quitar esos ajustes (un paso de deshacer); null si no hay ninguno. */
export function clearExtrasCommand(a: SlotAddress, slot: Pick<EffectSlot, 'params'>): Command | null {
  const have = fullParams(slot);
  const commands: Command[] = EXTRAS.filter((e) => specFor(e.key) && have[e.key] !== e.neutral).map((e) => paramCommand(a, e.key, e.neutral));
  if (Math.round(have['range'] ?? 1) === 3) commands.push(paramCommand(a, 'range', 1));
  return commands.length === 0 ? null : { type: 'batch', label: CLEAR_EXTRAS_LABEL, commands };
}

export const CLEAR_EXTRAS_LABEL = tr('Orbit Tune: quitar ajustes de Avanzada', 'Orbit Tune: clear Advanced settings');

// ── Encendido ───────────────────────────────────────────────────────────────

export function enabledCommand(a: SlotAddress, enabled: boolean): Command {
  switch (a.chain) {
    case 'channel':
      return { type: 'patchChannelEffect', channelId: a.channelId, slotIndex: a.slotIndex, patch: { enabled } };
    case 'input':
      return { type: 'patchInputEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch: { enabled } };
    case 'insert':
      return { type: 'patchEffect', trackIndex: a.trackIndex, slotIndex: a.slotIndex, patch: { enabled } };
  }
}

// ── Lo que se canta ─────────────────────────────────────────────────────────

export interface SungNote {
  /** Lo que cantas, redondeado al semitono («Fa4»). */
  sungMidi: number;
  /** A dónde va. */
  targetMidi: number;
  /** Cuánto te separas del destino, en cents (− = por debajo). */
  cents: number;
  /** `between`: la nota vale, pero el motor aguanta la anterior hasta que se asiente. */
  state: 'in-tune' | 'low' | 'high' | 'between' | 'other-note';
}

/** Hasta aquí se cuenta como «vas bien»: la mitad de lo que se nota al oído. */
const CLOSE_CENTS = 15;

/** ¿Este Autotune deja esa nota? (la escala, o las notas elegidas a mano). */
export function noteAllowed(slot: Pick<EffectSlot, 'params'>, midi: number): boolean {
  const active = activeRelative(paramValue(slot, 'noteMask'), paramValue(slot, 'scale'));
  return active[relClass(Math.round(midi), paramValue(slot, 'root'))]!;
}

/**
 * `transpose`: el objetivo del motor ya lo lleva sumado; el desvío se mide sin
 * él. `allowed`: qué notas valen. Si la cantada vale y aun así sale otra, quien
 * canta no se ha equivocado: está cruzando de una a otra.
 */
export function sungNote(
  point: { input: number; target: number } | null,
  transpose = 0,
  allowed: (midi: number) => boolean = () => false,
): SungNote | null {
  if (!point || !Number.isFinite(point.input)) return null;
  const sungMidi = Math.round(point.input);
  const shift = Math.round(transpose);
  const targetMidi = Number.isFinite(point.target) ? Math.round(point.target) : sungMidi + shift;
  const aim = targetMidi - shift;
  const cents = Math.round((point.input - aim) * 100);
  const state = sungMidi !== aim ? (allowed(sungMidi) ? 'between' : 'other-note') : Math.abs(cents) <= CLOSE_CENTS ? 'in-tune' : cents < 0 ? 'low' : 'high';
  return { sungMidi, targetMidi, cents, state };
}

export function sungNoteText(note: SungNote | null): string {
  if (!note) return tr('Canta algo y verás aquí tu nota.', 'Sing something and your note will show up here.');
  switch (note.state) {
    case 'in-tune':
      return tr('Vas afinado.', 'You are in tune.');
    case 'low':
      return tr('Un poco por debajo: la sube.', 'A little low: it lifts it.');
    case 'high':
      return tr('Un poco por encima: la baja.', 'A little high: it brings it down.');
    case 'other-note':
      return tr('Esa nota no está en la tonalidad elegida: va a la más cercana.', 'That note is not in the chosen key: it goes to the nearest one.');
    case 'between':
      return tr('Vas de una nota a otra: cambia en cuanto te asientes.', 'You are moving between notes: it switches once you settle.');
  }
}

// ── «¿Suena raro?» ──────────────────────────────────────────────────────────

export type FixId = 'match-key' | 'read-key' | 'direct-mode' | 'softer' | 'voice';

export interface Fix {
  id: FixId;
  text: string;
  /** Texto del botón; null = solo consejo. */
  action: string | null;
}

/** Fuerza a la que baja «Hazlo más natural». */
export const SOFTER_STRENGTH = 50;

/**
 * Qué probar, por orden de lo que más veces es la causa, y solo lo que aplica a
 * ESTE ajuste. El consejo del micro va siempre: es el único que no se ve aquí.
 */
export function fixes(project: Pick<Project, 'key'>, slot: Pick<EffectSlot, 'params'>): Fix[] {
  const out: Fix[] = [];
  const key = keyStatus(project, slot);
  if (!project.key) {
    out.push({
      id: 'read-key',
      text: tr('El tema no tiene tonalidad, así que afina a la nota más cercana aunque no sea del tema.', 'The song has no key, so it tunes to the nearest note even if it is not in the song.'),
      action: tr('Leerla del beat', 'Read it from the beat'),
    });
  } else if (!key.matches) {
    out.push({
      id: 'match-key',
      text: tr(`Si se va a notas que no son: el tema está en ${key.songLabel} y esto afina a ${key.customNotes ? 'las notas que elegiste a mano' : key.tuneLabel}.`, `If it goes to wrong notes: the song is in ${key.songLabel} and this tunes to ${key.customNotes ? 'the notes you picked by hand' : key.tuneLabel}.`),
      action: tr('Igualar al tema', 'Match the song'),
    });
  }
  if (Math.round(paramValue(slot, 'mode')) === 0) {
    out.push({
      id: 'direct-mode',
      text: tr('Si te oyes con retraso: está en modo Formantes, que tarda más.', 'If you hear yourself late: it is in Formants mode, which is slower.'),
      action: tr('Usar el modo rápido', 'Use the fast mode'),
    });
  }
  if (strengthOf(slot).value > SOFTER_STRENGTH) {
    out.push({
      id: 'softer',
      text: tr('Si suena metálico o entrecortado y no lo buscas, baja la fuerza.', 'If it sounds metallic or choppy and you do not want that, lower the strength.'),
      action: tr('Hazlo más natural', 'Make it more natural'),
    });
  }
  out.push({
    id: 'voice',
    text: tr(
      'Si salta de octava o tiembla: prueba otro tipo de voz, acércate al micro y usa auriculares, que el beat no se cuele.',
      'If it jumps octaves or wobbles: try another voice type, get closer to the mic and use headphones so the beat does not leak in.',
    ),
    action: null,
  });
  return out;
}
