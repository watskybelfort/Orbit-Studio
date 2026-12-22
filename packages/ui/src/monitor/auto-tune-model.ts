/**
 * «Que el Autotune se ponga solo al escucharme»: la decisión, en puro.
 *
 * Hasta la v3.23, encender «Escucharme» no ponía nada: te oías en seco, o por
 * el insert del bombo, y había que saber que existían «Añadir Autotune» (que
 * además lo metía en inserts, sin estilo) y «Grabar con autotune» (otro
 * interruptor, en otro menú). Ahora la voz entra ya afinada, por la MISMA
 * cadena de entrada y con las mismas reglas que «Grabar con autotune»
 * (`record-autotune.ts`): modo Directo, el estilo del género y la tonalidad del
 * tema, sin compartir insert con el beat.
 *
 * Lo que NO hace, que es la mitad de la regla:
 *
 * - no toca un Autotune que ya esté en la pista, encendido o apagado: apagarlo
 *   es una decisión del usuario;
 * - no lo vuelve a poner si estaba y el usuario lo quitó (`seen`);
 * - no se mete con una entrada declarada que no es la de la voz (una guitarra);
 * - no cambia nada con una toma en curso.
 *
 * Los stores, el aviso y el despacho viven en `auto-tune.ts`.
 */

import {
  INPUT_SLOTS,
  firstFreeSlot,
  projectInputRoutes,
  projectKeyLabel,
  tr,
  type Command,
  type EffectSlot,
  type Id,
  type Project,
  type ProjectKey,
  type ResolvedInputRoute,
} from '@orbit/core';
import { insertCarriesOtherSound } from '../state/record-plan';
import { liveAutotuneParams, recordAutotuneTarget, type VocalSetupFn } from '../state/record-autotune';

/** Por qué no se puso. `present` no es un fallo: ya había uno. */
export type AutoTuneSkip =
  | 'off'
  | 'recording'
  | 'no-input'
  | 'not-voice'
  | 'master'
  | 'busy-insert'
  | 'present'
  | 'removed'
  | 'full';

export interface AutoTuneDecision {
  /** UN comando (un paso de undo), o null si no toca. */
  command: Command | null;
  skip: AutoTuneSkip | null;
  /** Pista del mixer de la voz (donde queda el Autotune). */
  trackIndex: number | null;
  /** Tonalidad que se leyó de las notas y se guarda en el mismo paso, o null. */
  detectedKey: ProjectKey | null;
}

const VOICE_NAME = /voz|voice|vocal|mic/i;
/** Lo de fábrica de la app («Entrada 1-2»): nadie dijo que sea otra cosa. */
const FACTORY_NAME = /^(entrada|input)\s*\d+(-\d+)?$/i;

/**
 * ¿Es la entrada de la voz? La implícita siempre (es «el micro»). Una declarada,
 * si se llama así o cae en una pista que se llama así; y una con su nombre de
 * fábrica solo si ninguna otra es la de la voz.
 */
export function isVoiceRoute(
  project: Project,
  route: Pick<ResolvedInputRoute, 'routeId' | 'name' | 'playlistTrackId' | 'mixerTrack'>,
): boolean {
  if (route.routeId === null) return true;
  const voiced = (name: string, lane: Id | null | undefined): boolean =>
    VOICE_NAME.test(name) || (!!lane && VOICE_NAME.test(project.playlistTracks[lane]?.name ?? ''));
  if (voiced(route.name, route.playlistTrackId)) return true;
  if (!FACTORY_NAME.test(route.name.trim())) return false;
  return !projectInputRoutes(project).some((r) => r.id !== route.routeId && voiced(r.name, r.playlistTrackId));
}

/** El Autotune de la pista (entrada antes que inserts) y dónde está, o null. */
export function voiceAutotune(
  project: Pick<Project, 'mixer'>,
  trackIndex: number | null,
): { chain: 'input' | 'insert'; trackIndex: number; slotIndex: number; slot: EffectSlot } | null {
  const track = trackIndex === null ? undefined : project.mixer[trackIndex];
  if (!track || trackIndex === null) return null;
  const find = (list: readonly (EffectSlot | null)[] | undefined, chain: 'input' | 'insert', wantOn: boolean) => {
    const slotIndex = (list ?? []).findIndex((s) => s?.kind === 'autotune' && (!wantOn || s.enabled));
    return slotIndex < 0 ? null : { chain, trackIndex, slotIndex, slot: list![slotIndex]! };
  };
  // Primero el que SUENA: con uno apagado en la entrada y otro encendido en
  // inserts, el que se oye (y el que hay que enseñar) es el de inserts.
  return (
    find(track.inputSlots, 'input', true) ??
    find(track.slots, 'insert', true) ??
    find(track.inputSlots, 'input', false) ??
    find(track.slots, 'insert', false)
  );
}

/** Con qué se recuerda que en esta pista de este proyecto ya hubo un Autotune. */
export function seenKey(project: Pick<Project, 'id' | 'mixer'>, trackIndex: number): string {
  return `${project.id}|${project.mixer[trackIndex]?.id ?? trackIndex}`;
}

export interface AutoTuneOptions {
  /** La preferencia «Ponerme Autotune al escucharme». */
  enabled: boolean;
  /** Hay una toma en curso. */
  recording: boolean;
  /** La pista la eligió el usuario a mano: la voz no se muda de ahí. */
  fixedTrack?: boolean;
  /** ¿Ya hubo un Autotune en esa pista? (`seenKey`): si ahora no está, lo quitó el usuario. */
  seen: (key: string) => boolean;
  presetId: string;
  /** Tipo de voz recordado del cantante (perilla `range`), o null. */
  voiceRange: number | null;
  newId: () => string;
  vocalSetup: VocalSetupFn;
  /** Lee la tonalidad de las notas del tema, solo si el tema no tiene ninguna. */
  detectKey: (project: Project) => ProjectKey | null;
}

export function autoTuneDecision(
  project: Project,
  route: ResolvedInputRoute | null,
  opts: AutoTuneOptions,
): AutoTuneDecision {
  const no = (skip: AutoTuneSkip, trackIndex: number | null = null): AutoTuneDecision => ({
    command: null, skip, trackIndex, detectedKey: null,
  });
  if (!opts.enabled) return no('off');
  if (opts.recording) return no('recording');
  if (!route) return no('no-input');
  if (!isVoiceRoute(project, route)) return no('not-voice');
  if (!(route.mixerTrack > 0) || route.mixerTrack >= project.mixer.length) return no('master');

  // Lo que haya en la pista por la que YA entra la voz manda, esté como esté.
  const target = opts.fixedTrack
    ? { trackIndex: route.mixerTrack, setup: [] }
    : recordAutotuneTarget(project, route, opts.vocalSetup);
  const trackIndex = target.trackIndex ?? route.mixerTrack;
  if (voiceAutotune(project, trackIndex)) return no('present', trackIndex);
  // Sin insert propio al que mudarse, el Autotune afinaría la voz junto al bombo.
  if (target.setup.length === 0 && insertCarriesOtherSound(project, trackIndex, route.playlistTrackId)) {
    return no('busy-insert', trackIndex);
  }
  if (opts.seen(seenKey(project, trackIndex))) return no('removed', trackIndex);
  const track = project.mixer[trackIndex]!;
  const slotIndex = firstFreeSlot(track.inputSlots, INPUT_SLOTS);
  if (slotIndex < 0) return no('full', trackIndex);

  const detectedKey = project.key ? null : opts.detectKey(project);
  const params = liveAutotuneParams({ key: project.key ?? detectedKey ?? undefined }, opts.presetId);
  if (opts.voiceRange !== null) params['range'] = opts.voiceRange;
  const slot: EffectSlot = { id: opts.newId(), kind: 'autotune', enabled: true, mix: 1, params };
  const commands: Command[] = [
    ...target.setup,
    ...(detectedKey ? [{ type: 'setProjectKey', key: detectedKey } as const] : []),
    { type: 'setInputEffect', trackIndex, slotIndex, slot },
  ];
  return {
    command: commands.length === 1 ? commands[0]! : { type: 'batch', label: AUTO_TUNE_LABEL, commands },
    skip: null,
    trackIndex,
    detectedKey,
  };
}

/** Etiqueta del paso de undo. */
export const AUTO_TUNE_LABEL = tr('Escucharme con Autotune', 'Hear myself with Autotune');

/** El aviso al ponerlo: qué, en qué tonalidad y qué pasa con la toma. */
export function autoTuneMessage(styleLabel: string, key: ProjectKey | null | undefined, detected: boolean): string {
  const where = key
    ? detected
      ? tr(`${projectKeyLabel(key)}, leída de las notas`, `${projectKeyLabel(key)}, read from the notes`)
      : projectKeyLabel(key)
    : tr('sin tonalidad: va a la nota más cercana', 'no song key: goes to the nearest note');
  return tr(
    `Autotune puesto: ${styleLabel} (${where}). Lo que grabes queda afinado y tu voz sin afinar se guarda aparte.`,
    `Autotune is on: ${styleLabel} (${where}). What you record is tuned, and your untuned voice is kept separately.`,
  );
}

/** Por qué te oyes sin Autotune, para el panel; null si no hay nada que explicar. */
export function autoTuneSkipText(skip: AutoTuneSkip | null): string | null {
  switch (skip) {
    case 'removed':
      return tr('Aquí quitaste el Autotune, así que no se pone solo.', 'You removed the Autotune here, so it is not added automatically.');
    case 'not-voice':
      return tr(
        'Esta entrada no es la de la voz: el Autotune no se pone solo.',
        'This input is not the vocal one: the Autotune is not added automatically.',
      );
    case 'busy-insert':
      return tr(
        'Por esta pista ya suena otro sonido del beat. Elige una pista libre para la voz.',
        'Another beat sound already plays through this track. Pick a free track for the vocal.',
      );
    case 'master':
      return tr('Tu voz va directa al Master. Elige una pista para poder afinarla.', 'Your voice goes straight to the Master. Pick a track to tune it.');
    case 'full':
      return tr('La entrada de esta pista está llena de efectos: quita uno para poner el Autotune.', 'This track’s input chain is full: remove an effect to add the Autotune.');
    case 'recording':
      return tr('Con una toma en marcha no se cambia nada. Ponlo al parar.', 'Nothing changes while a take is running. Add it when you stop.');
    default:
      return null;
  }
}

/** ¿Es un nombre de entrada que puso la app? (para los tests: que no se separe de core). */
export function isFactoryRouteName(name: string): boolean {
  return FACTORY_NAME.test(name.trim());
}
