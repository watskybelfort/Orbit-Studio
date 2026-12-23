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
import { denormalizeParam, effectLabel, effectSpecs, findParamSpec, instrumentSpecs, normalizeParam, type ParamSpec } from './params';
import { formatParamValue, paramLabel } from './param-text';
import { channelParamCommand } from './prisma';
import { liveRef, resolveSlot } from './slot-ref';
import type { ParamRef, Project } from './types';
import { formatDb, formatGain, formatNumber, formatPan, formatPercent, formatUnit } from '../format-number';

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
 * Sirve de identidad en mapas (LFOs por destino, carriles de grabación...). La
 * de un efecto va por su id, así que no cambia al moverlo; con `project`, también
 * la de un destino que solo trae el hueco.
 */
export function paramRefKey(target: ParamRef, project?: Project): string {
  const ref = (project && liveRef(target, project)) ?? target;
  if ((ref.kind === 'effect' || ref.kind === 'channelFx') && ref.slotId !== undefined) return `fx:${ref.slotId}:${ref.param}`;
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
 * Un efecto se automatiza en los inserts de su pista o de su canal, nunca en la
 * ENTRADA (`track.inputSlots`, v3.20): solo se procesa al grabar, no al
 * reproducir, y automatizar algo que no suena en la canción no tiene sentido. Una
 * curva cuyo efecto se movió ahí queda en espera (`liveRef` da null) y vuelve
 * cuando él vuelva. Ver `model/slot-ref.ts`.
 */

/** ParamSpec del destino; solo canal y efecto tienen (el resto es rango fijo). */
export function paramSpecOf(ref: ParamRef, project: Project): ParamSpec | undefined {
  if (ref.kind === 'channel') {
    const ch = project.channels[ref.channelId];
    return ch ? findParamSpec(instrumentSpecs(ch.kind), ref.param) : undefined;
  }
  if (ref.kind === 'effect' || ref.kind === 'channelFx') {
    const slot = resolveSlot(ref, project)?.slot;
    return slot ? findParamSpec(effectSpecs(slot.kind), ref.param) : undefined;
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
  if (liveRef(ref, project) === null) return false;
  const spec = paramSpecOf(ref, project);
  return spec ? spec.static !== true : true;
}

/** ¿Es un selector? Entre dos opciones no hay nada: su curva va a escalones y un LFO cae siempre en una (DSP-33). */
export function isSteppedParamRef(ref: ParamRef, project: Project): boolean {
  return paramSpecOf(ref, project)?.options !== undefined;
}

/** Descripción legible («Insert 3 · Volumen», «Canal 808 · Glide»…). */
export function describeParamRef(ref: ParamRef, project: Project): string {
  switch (ref.kind) {
    case 'channel': {
      const ch = project.channels[ref.channelId];
      const spec = ch ? findParamSpec(instrumentSpecs(ch.kind), ref.param) : undefined;
      return `${tr('Canal', 'Channel')} ${ch?.name ?? '?'} · ${spec ? paramLabel(spec.label) : ref.param}`;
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
    case 'effect':
    case 'channelFx': {
      const place = resolveSlot(ref, project);
      const at = place ?? ref;
      const owner = 'channelId' in at
        ? `${tr('Canal', 'Channel')} ${project.channels[at.channelId]?.name ?? '?'}`
        : project.mixer[at.trackIndex]?.name ?? `Mixer ${at.trackIndex}`;
      const spec = paramSpecOf(ref, project);
      const fx = !place
        ? ref.slotId === undefined ? `slot ${ref.slotIndex + 1}` : tr('efecto quitado', 'removed effect')
        : `${effectLabel(place.slot.kind)}${place.chain === 'input' ? ` (${tr('entrada', 'input')})` : ''}`;
      return `${owner} · ${fx} · ${spec ? paramLabel(spec.label) : ref.param}`;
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
  if (liveRef(ref, project) === null) return undefined;
  const params = ref.kind === 'channel' ? project.channels[ref.channelId]?.params : resolveSlot(ref, project)?.slot.params;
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

/** Texto del valor de un destino, igual que lo enseña su control. */
export function formatParamRef(ref: ParamRef, project: Project, norm: number): string {
  const real = paramRefValue(norm, ref, project);
  const spec = paramSpecOf(ref, project);
  if (spec) return formatParamValue(spec, real);
  switch (ref.kind) {
    case 'transport':
      return ref.param === 'tempo' ? formatUnit(real, 'BPM', 1) : formatPercent(real);
    case 'mixer':
    case 'channelMix':
      if (ref.param === 'bend') return formatUnit(real, 'st', 2, { signed: true });
      if (ref.param === 'pan') return formatPan(real);
      if (ref.param === 'volume') return formatGain(real);
      if (ref.param === 'stereoWidth') return formatPercent(real);
      return formatDb(real, { signed: true }); // las tres bandas del ecualizador de pista
    default:
      return formatNumber(real, 2); // un efecto o un canal que ya no está
  }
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
export function paramRefCommand(target: ParamRef, norm: number, project: Project): Command | null {
  const ref = liveRef(target, project);
  if (ref === null) return null;
  const value = paramRefValue(norm, ref, project);
  switch (ref.kind) {
    case 'channel':
      if (storedParam(ref, project) === undefined) return null;
      return channelParamCommand(project.channels[ref.channelId]!, ref.param, value);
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
