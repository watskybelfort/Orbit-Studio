/**
 * Utilidades de `ParamRef`: identidad, spec, nombre legible y conversión
 * valor real ⇄ 0..1.
 *
 * Un ParamRef apunta a CUALQUIER parámetro automatizable del proyecto
 * (canal, mezcla del canal, pista de mixer, parámetro de efecto, transporte).
 * Antes cada consumidor tenía su propia copia de estas conversiones — el
 * compilador del motor desnormalizaba y el editor de automatización
 * normalizaba, con el riesgo evidente de que dejaran de ser inversas. Aquí
 * viven una sola vez y las usan motor, editor, LFOs y grabación de perillas.
 */

import type { Command } from '../commands';
import { tr } from '../i18n';
import { EFFECT_LABELS, EFFECT_PARAMS, INSTRUMENT_PARAMS, denormalizeParam, findParamSpec, normalizeParam, type ParamSpec } from './params';
import type { ParamRef, Project } from './types';
import { gainToDb } from './notes';


/** Rango del tempo cuando se automatiza (BPM). */
export const TEMPO_MIN = 20;
export const TEMPO_MAX = 999;

/** Rango del EQ de pista (dB). */
export const EQ_MIN = -18;
export const EQ_MAX = 18;

/**
 * Cuánto puede doblar la curva de la rueda, en semitonos hacia cada lado.
 *
 * 24 y no 2 porque este número no es el rango de NINGUNA rueda: es el del
 * parámetro, y tiene que dar cabida al rango más ancho que ofrece el teclado
 * (que son 24). El rango de la rueda física decide cuánto dobla un gesto; la
 * curva, una vez grabada, ya no sabe de ruedas — guarda semitonos.
 */
export const BEND_MAX = 24;

function isEqParam(param: string): boolean {
  return param === 'eqLow' || param === 'eqMid' || param === 'eqHigh';
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Ganancia lineal como texto en dB: «0.0 dB», «-6.0 dB», «+6.0 dB», «-∞ dB».
 * Es la forma que ya usaba el editor de automatización (`curve-tools.ts`), ahora
 * en core para que el volumen se lea igual en todas partes (crítico C-16: el
 * volumen del master salía como ganancia 0.00–2.00).
 */
export function gainToDbLabel(gain: number): string {
  if (!(gain > 1e-5)) return '-∞ dB';
  const db = gainToDb(gain); // la de `notes.ts`; por encima de 1e-5 no toca su suelo
  const r = Math.abs(db) < 0.05 ? 0 : db;
  return `${r > 0 ? '+' : ''}${r.toFixed(1)} dB`;
}

/**
 * Nombre legible de los parámetros fijos de mezcla y transporte (los que no
 * tienen spec con `label`). Antes se pintaba la clave cruda: «Master · volume»
 * con la interfaz en español (crítico C-14).
 */
export function mixParamLabel(param: string): string {
  switch (param) {
    case 'volume': return tr('Volumen', 'Volume');
    case 'pan': return tr('Panorama', 'Pan');
    case 'stereoWidth': return tr('Anchura estéreo', 'Stereo width');
    case 'eqLow': return tr('EQ graves', 'EQ low');
    case 'eqMid': return tr('EQ medios', 'EQ mid');
    case 'eqHigh': return tr('EQ agudos', 'EQ high');
    case 'tempo': return 'Tempo';
    case 'swing': return 'Swing';
    case 'bend': return tr('rueda de tono', 'pitch wheel');
    default: return param;
  }
}

/**
 * Clave estable de un destino: dos ParamRef equivalentes dan la misma cadena.
 * Sirve de identidad en mapas (LFOs por destino, carriles de grabación...).
 */
export function paramRefKey(ref: ParamRef): string {
  switch (ref.kind) {
    case 'channel':
      return `ch:${ref.channelId}:${ref.param}`;
    case 'channelMix':
      return `chmix:${ref.channelId}:${ref.param}`;
    case 'mixer':
      return `mix:${ref.trackIndex}:${ref.param}`;
    case 'effect':
      return `fx:${ref.trackIndex}:${ref.slotIndex}:${ref.param}`;
    case 'channelFx':
      return `chfx:${ref.channelId}:${ref.slotIndex}:${ref.param}`;
    case 'transport':
      return `tr:${ref.param}`;
  }
}

/*
 * Los `ParamRef` de tipo `effect` apuntan SOLO a inserts (`track.slots`), nunca a
 * los efectos de ENTRADA (`track.inputSlots`, v3.20): la entrada solo se procesa
 * al grabar, no al reproducir, y automatizar algo que no suena en la canción no
 * tiene sentido. Por eso nada de aquí mira `inputSlots`.
 */

/** Slot de efecto propio de un canal (o undefined si no hay). */
function channelSlot(ref: Extract<ParamRef, { kind: 'channelFx' }>, project: Project) {
  return project.channels[ref.channelId]?.fx?.[ref.slotIndex] ?? undefined;
}

/** ParamSpec del destino; solo canal y efecto tienen (el resto es rango fijo). */
export function paramSpecOf(ref: ParamRef, project: Project): ParamSpec | undefined {
  if (ref.kind === 'channel') {
    const ch = project.channels[ref.channelId];
    return ch ? findParamSpec(INSTRUMENT_PARAMS[ch.kind], ref.param) : undefined;
  }
  if (ref.kind === 'effect') {
    const slot = project.mixer[ref.trackIndex]?.slots[ref.slotIndex];
    return slot ? findParamSpec(EFFECT_PARAMS[slot.kind], ref.param) : undefined;
  }
  if (ref.kind === 'channelFx') {
    const slot = channelSlot(ref, project);
    return slot ? findParamSpec(EFFECT_PARAMS[slot.kind], ref.param) : undefined;
  }
  return undefined;
}

/**
 * ¿Este destino se puede automatizar / llevar un LFO?
 *
 * Es la única respuesta, y la consultan los tres sitios que pueden crear una
 * automatización (el menú de la perilla, el editor de automatización y el
 * compilador del motor). Si se dejara a cada uno su lista, un proyecto viejo
 * con un LFO sobre `convolver.size` seguiría reconstruyendo la IR en el hilo
 * de audio aunque la UI ya no ofreciera el destino; el `false` del compilador
 * es el que cierra ese camino.
 *
 * `transport.swing` tampoco: el swing se hornea al compilar el proyecto y el
 * kernel no lo lee en runtime (el tempo sí).
 */
export function isAutomatableParamRef(ref: ParamRef, project: Project): boolean {
  if (ref.kind === 'transport') return ref.param === 'tempo';
  const spec = paramSpecOf(ref, project);
  return spec ? spec.static !== true : true;
}

/** Descripción legible ("Insert 3 · volume", "Canal 808 · glide"…). */
export function describeParamRef(ref: ParamRef, project: Project): string {
  switch (ref.kind) {
    case 'channel': {
      const ch = project.channels[ref.channelId];
      const spec = ch ? findParamSpec(INSTRUMENT_PARAMS[ch.kind], ref.param) : undefined;
      return `${tr('Canal', 'Channel')} ${ch?.name ?? '?'} · ${spec?.label ?? ref.param}`;
    }
    case 'channelMix': {
      const ch = project.channels[ref.channelId];
      if (ref.param === 'bend') return `${tr('Canal', 'Channel')} ${ch?.name ?? '?'} · ${tr('rueda de tono', 'pitch wheel')}`;
      return `${tr('Canal', 'Channel')} ${ch?.name ?? '?'} · ${mixParamLabel(ref.param)} (${tr('mezcla', 'mix')})`;
    }
    case 'mixer': {
      const t = project.mixer[ref.trackIndex];
      return `${t?.name ?? `Mixer ${ref.trackIndex}`} · ${mixParamLabel(ref.param)}`;
    }
    case 'effect': {
      const t = project.mixer[ref.trackIndex];
      const slot = t?.slots[ref.slotIndex];
      const fx = slot ? EFFECT_LABELS[slot.kind] : `slot ${ref.slotIndex + 1}`;
      const spec = slot ? findParamSpec(EFFECT_PARAMS[slot.kind], ref.param) : undefined;
      return `${t?.name ?? `Mixer ${ref.trackIndex}`} · ${fx} · ${spec?.label ?? ref.param}`;
    }
    case 'channelFx': {
      const ch = project.channels[ref.channelId];
      const slot = channelSlot(ref, project);
      const fx = slot ? EFFECT_LABELS[slot.kind] : `slot ${ref.slotIndex + 1}`;
      const spec = slot ? findParamSpec(EFFECT_PARAMS[slot.kind], ref.param) : undefined;
      return `${tr('Canal', 'Channel')} ${ch?.name ?? '?'} · ${fx} · ${spec?.label ?? ref.param}`;
    }
    case 'transport':
      return `${tr('Transporte', 'Transport')} · ${mixParamLabel(ref.param)}`;
  }
}

/**
 * 0..1 → valor REAL del parámetro (lo que consume el kernel).
 * Los destinos sin spec tienen rango fijo: ganancias 0..2, pan -1..1,
 * tempo 20..999 BPM y swing 0..1.
 */
export function paramRefValue(norm: number, ref: ParamRef, project: Project): number {
  const t = clamp01(norm);
  switch (ref.kind) {
    case 'channel': {
      const spec = paramSpecOf(ref, project);
      return spec ? denormalizeParam(spec, t) : t;
    }
    case 'channelMix':
      if (ref.param === 'volume') return t * 2;
      // La rueda es bipolar como el pan, pero en semitonos: el centro (0.5) es
      // sin doblar, y es EXACTAMENTE el centro — un parámetro de altura que se
      // quede a medio cent del centro se oye en cada nota.
      if (ref.param === 'bend') return (t * 2 - 1) * BEND_MAX;
      return t * 2 - 1;
    case 'mixer':
      if (ref.param === 'pan') return t * 2 - 1;
      if (isEqParam(ref.param)) return EQ_MIN + t * (EQ_MAX - EQ_MIN);
      return t * 2; // volume y stereoWidth 0..2
    case 'effect':
    case 'channelFx': {
      const spec = paramSpecOf(ref, project);
      return spec ? denormalizeParam(spec, t) : t;
    }
    case 'transport':
      return ref.param === 'tempo' ? TEMPO_MIN + t * (TEMPO_MAX - TEMPO_MIN) : t;
  }
}

/** Valor real → 0..1 (inversa exacta de `paramRefValue`). */
export function paramValueNorm(value: number, ref: ParamRef, project: Project): number {
  switch (ref.kind) {
    case 'channel':
    case 'effect':
    case 'channelFx': {
      const spec = paramSpecOf(ref, project);
      return spec ? normalizeParam(spec, value) : clamp01(value);
    }
    case 'channelMix':
      if (ref.param === 'volume') return clamp01(value / 2);
      if (ref.param === 'bend') return clamp01(value / BEND_MAX / 2 + 0.5);
      return clamp01((value + 1) / 2);
    case 'mixer':
      if (ref.param === 'pan') return clamp01((value + 1) / 2);
      if (isEqParam(ref.param)) return clamp01((value - EQ_MIN) / (EQ_MAX - EQ_MIN));
      return clamp01(value / 2);
    case 'transport':
      return ref.param === 'tempo'
        ? clamp01((value - TEMPO_MIN) / (TEMPO_MAX - TEMPO_MIN))
        : clamp01(value);
  }
}

/**
 * Valor guardado de un parámetro de canal o de efecto. Si el proyecto no lo trae pero el instrumento o el efecto lo
 * tiene, es el de fábrica: es lo que suena. `undefined` = el destino no existe.
 */
function storedParam(ref: Extract<ParamRef, { kind: 'channel' | 'effect' | 'channelFx' }>, project: Project): number | undefined {
  const params =
    ref.kind === 'channel'
      ? project.channels[ref.channelId]?.params
      : ref.kind === 'effect'
        ? project.mixer[ref.trackIndex]?.slots[ref.slotIndex]?.params
        : channelSlot(ref, project)?.params;
  return params?.[ref.param] ?? paramSpecOf(ref, project)?.default;
}

/** Valor ACTUAL del destino en el proyecto, normalizado a 0..1 (null si no existe). */
export function paramRefNorm(ref: ParamRef, project: Project): number | null {
  switch (ref.kind) {
    case 'channel':
    case 'effect':
    case 'channelFx': {
      const value = storedParam(ref, project);
      return value === undefined ? null : paramValueNorm(value, ref, project);
    }
    case 'channelMix': {
      const ch = project.channels[ref.channelId];
      if (!ch) return null;
      // La rueda ausente es la rueda en el centro: un canal de un .orbit viejo
      // no está doblado, está sin doblar.
      const actual =
        ref.param === 'volume' ? ch.volume : ref.param === 'bend' ? (ch.bend ?? 0) : ch.pan;
      return paramValueNorm(actual, ref, project);
    }
    case 'mixer': {
      const t = project.mixer[ref.trackIndex];
      if (!t) return null;
      return paramValueNorm(t[ref.param], ref, project);
    }
    case 'transport':
      return paramValueNorm(ref.param === 'tempo' ? project.tempo : project.swing, ref, project);
  }
}

/** Texto del valor de un destino: con spec en unidades reales; sin spec, 0..1. */
export function formatParamRef(ref: ParamRef, project: Project, norm: number): string {
  const spec = paramSpecOf(ref, project);
  if (!spec) {
    const real = paramRefValue(norm, ref, project);
    if (ref.kind === 'transport' && ref.param === 'tempo') return `${real.toFixed(1)} BPM`;
    if (ref.kind === 'mixer' && isEqParam(ref.param)) return `${real.toFixed(1)} dB`;
    if (ref.kind === 'channelMix' && ref.param === 'bend') {
      // Con signo siempre: "0.00 st" y "+0.00 st" dicen lo mismo, pero en una
      // lista de puntos de curva el signo es lo que se lee de un vistazo.
      return `${real >= 0 ? '+' : ''}${real.toFixed(2)} st`;
    }
    if (ref.kind === 'mixer' || ref.kind === 'channelMix') {
      if (ref.param === 'pan') return formatPanValue(real);
      if (ref.param === 'volume') return gainToDbLabel(real);
      if (ref.param === 'stereoWidth') return `${Math.round(real * 100)} %`;
      return real.toFixed(2);
    }
    return real.toFixed(2);
  }
  const real = denormalizeParam(spec, norm);
  if (spec.options) {
    const idx = Math.min(spec.options.length - 1, Math.max(0, Math.round(real)));
    return spec.options[idx] ?? real.toFixed(0);
  }
  const digits = Math.abs(real) >= 100 ? 0 : Math.abs(real) >= 10 ? 1 : 2;
  return `${real.toFixed(digits)}${spec.unit ? ` ${spec.unit}` : ''}`;
}

function formatPanValue(pan: number): string {
  if (Math.abs(pan) < 0.005) return 'C';
  return `${pan < 0 ? 'L' : 'R'}${Math.round(Math.abs(pan) * 100)}`;
}

/**
 * Comando que ESCRIBE un destino con un valor 0..1. La mitad que faltaba:
 * `paramRefNorm` sabía leer cualquier parámetro y no había forma de escribir
 * uno sin saber de antemano de qué tipo era y qué comando le tocaba.
 *
 * Lo necesita todo lo que mueve un parámetro sin ser su perilla: un mando
 * físico aprendido por MIDI, la paleta de comandos, un preset que se aplica.
 * Que salga un `Command` y no una mutación es lo que mantiene la regla dura
 * del repo — todo pasa por el bus, así que todo tiene undo y viaja a la sala.
 *
 * Devuelve `null` si el destino ya no existe (canal borrado, slot vacío): un
 * mando aprendido sobrevive al efecto que apuntaba, y mover ese mando no
 * puede reventar.
 */
export function paramRefCommand(ref: ParamRef, norm: number, project: Project): Command | null {
  const value = paramRefValue(norm, ref, project);
  switch (ref.kind) {
    case 'channel':
      if (storedParam(ref, project) === undefined) return null;
      return { type: 'setChannelParam', channelId: ref.channelId, key: ref.param, value };
    case 'channelMix': {
      if (!project.channels[ref.channelId]) return null;
      const patch =
        ref.param === 'volume' ? { volume: value } : ref.param === 'bend' ? { bend: value } : { pan: value };
      return { type: 'patchChannel', channelId: ref.channelId, patch };
    }
    case 'mixer': {
      if (!project.mixer[ref.trackIndex]) return null;
      return {
        type: 'patchMixerTrack',
        trackIndex: ref.trackIndex,
        patch: { [ref.param]: value },
      };
    }
    case 'effect':
      if (storedParam(ref, project) === undefined) return null;
      return {
        type: 'setEffectParam',
        trackIndex: ref.trackIndex,
        slotIndex: ref.slotIndex,
        key: ref.param,
        value,
      };
    case 'channelFx':
      if (storedParam(ref, project) === undefined) return null;
      return {
        type: 'setChannelEffectParam',
        channelId: ref.channelId,
        slotIndex: ref.slotIndex,
        key: ref.param,
        value,
      };
    case 'transport':
      return ref.param === 'tempo'
        ? { type: 'setTempo', tempo: value }
        : { type: 'setSwing', swing: value };
  }
}
