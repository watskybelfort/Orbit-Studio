/**
 * «Grabar con autotune» del menú de grabar (docs/AUTOTUNE.md §3.4), en puro.
 *
 * El interruptor NO tiene estado propio: lo que dice se lee del proyecto —¿hay
 * un Autotune ENCENDIDO en la cadena de entrada del canal de mixer por el que
 * entra la grabación?—, así que un deshacer, la sala o el Mixer lo mueven y el
 * menú lo cuenta igual. Encenderlo:
 *
 * 1. si en la entrada ya hay un Autotune apagado, se enciende;
 * 2. si hay uno en los inserts, se MUEVE a la entrada (`moveEffectToInput`):
 *    es el mismo efecto, con sus ajustes, que ahora se graba;
 * 3. si no hay ninguno, entra uno nuevo en la entrada con el preset del estilo,
 *    la tonalidad del tema y el modo Directo (poca latencia para cantar
 *    escuchándose).
 *
 * Apagarlo lo devuelve a inserts (`moveInputToEffect`). Siempre UN comando, o
 * sea un paso de undo.
 *
 * El canal es el de la ENTRADA PRINCIPAL armada (`ResolvedInputRoute.mixerTrack`):
 * es por donde el kernel pasa la voz y donde imprime la cadena (§3.2). La pista
 * de playlist donde cae el clip puede ser otra; la cadena va con el canal.
 */

import {
  AUTOTUNE_SCALES,
  EFFECT_LABELS,
  INPUT_SLOTS,
  MIXER_SLOTS,
  firstFreeSlot,
  type Command,
  type EffectSlot,
  type Id,
  type Project,
  tr,
} from '@orbit/core';
import type { MixGenre } from '@orbit/claude-bridge';
import { autotuneParams, VOCAL_STYLE_PRESET } from '../editors/mixer/vocal-chain';
import { insertCarriesOtherSound } from './record-plan';

export interface RecordAutotuneState {
  /** Canal de mixer por el que entra la grabación; null si no hay ninguno válido. */
  trackIndex: number | null;
  /** Nombre del canal, para el menú. */
  trackName: string;
  /** ¿Se graba ya con autotune? (uno encendido en la entrada). */
  on: boolean;
  /** Hueco del Autotune en la entrada (encendido o no), o -1. */
  inputSlot: number;
  /** Hueco del Autotune en inserts, o -1. */
  insertSlot: number;
  /** Por qué no se puede tocar ahora; null si se puede. */
  blocked: string | null;
}

const isAutotune = (slot: EffectSlot | null | undefined): slot is EffectSlot => !!slot && slot.kind === 'autotune';

/**
 * Lo que el menú enseña. `trackIndex` es el canal de la entrada principal (o
 * null sin entrada armada). El master no vale: la voz no se graba en el master.
 */
export function recordAutotuneState(project: Project, trackIndex: number | null): RecordAutotuneState {
  const none = (blocked: string): RecordAutotuneState => ({
    trackIndex: null, trackName: '', on: false, inputSlot: -1, insertSlot: -1, blocked,
  });
  if (trackIndex === null) return none(tr('No hay ninguna entrada armada para grabar.', 'No input is armed for recording.'));
  if (!(trackIndex > 0) || trackIndex >= project.mixer.length) {
    return none(
      tr(
        'La entrada va al Master: elige un canal de mixer para la voz en Ajustes → Entradas.',
        'The input goes to the Master: pick a mixer channel for the vocal in Settings → Inputs.',
      ),
    );
  }
  const track = project.mixer[trackIndex]!;
  const inputSlot = (track.inputSlots ?? []).findIndex(isAutotune);
  const insertSlot = track.slots.findIndex(isAutotune);
  const on = inputSlot >= 0 && track.inputSlots![inputSlot]!.enabled;
  let blocked: string | null = null;
  if (!on && inputSlot < 0 && firstFreeSlot(track.inputSlots, INPUT_SLOTS) < 0) {
    blocked = tr(
      `La entrada de «${track.name}» está llena (${INPUT_SLOTS} efectos).`,
      `The input chain of “${track.name}” is full (${INPUT_SLOTS} effects).`,
    );
  } else if (on && firstFreeSlot(track.slots, MIXER_SLOTS) < 0) {
    blocked = tr(
      `Los inserts de «${track.name}» están llenos: no hay dónde devolver el Autotune.`,
      `The inserts of “${track.name}” are full: there’s nowhere to put the Autotune back.`,
    );
  }
  return { trackIndex, trackName: track.name, on, inputSlot, insertSlot, blocked };
}

/**
 * El comando que lleva el interruptor a `on` (un solo paso de undo), o null si
 * ya está así o no se puede. `presetId` es el preset de un Autotune nuevo.
 */
export function recordAutotuneCommand(
  project: Project,
  trackIndex: number | null,
  on: boolean,
  opts: { presetId: string; newId: () => string },
): Command | null {
  const state = recordAutotuneState(project, trackIndex);
  if (state.trackIndex === null || state.on === on || state.blocked) return null;
  const t = state.trackIndex;
  if (!on) {
    // Apagar: el Autotune vuelve a inserts, con sus ajustes.
    return { type: 'moveInputToEffect', trackIndex: t, slotIndex: state.inputSlot };
  }
  if (state.inputSlot >= 0) {
    // Estaba en la entrada pero apagado: basta con encenderlo.
    return { type: 'patchInputEffect', trackIndex: t, slotIndex: state.inputSlot, patch: { enabled: true } };
  }
  if (state.insertSlot >= 0) {
    return { type: 'moveEffectToInput', trackIndex: t, slotIndex: state.insertSlot };
  }
  const track = project.mixer[t]!;
  const slot: EffectSlot = {
    id: opts.newId(),
    kind: 'autotune',
    enabled: true,
    mix: 1,
    params: liveAutotuneParams(project, opts.presetId),
  };
  return {
    type: 'setInputEffect',
    trackIndex: t,
    slotIndex: firstFreeSlot(track.inputSlots, INPUT_SLOTS),
    slot,
  };
}

/**
 * Las perillas del Autotune que se pone para cantar oyéndose: el preset, la
 * tonalidad del tema y modo Directo. SIN tonalidad afina en Cromática (a la
 * nota más cercana) y no en La menor: en un tema en otra tonalidad, forzar La
 * menor arrastra notas buenas a notas que no son —el «suena muy raro»—, y no
 * hay nada en la pantalla que lo delate. En cuanto el tema tiene tonalidad, el
 * panel ofrece igualarla con un clic.
 */
export function liveAutotuneParams(project: Pick<Project, 'key'>, presetId: string): Record<string, number> {
  const params = autotuneParams(project, presetId, { live: true });
  if (!project.key) params['scale'] = AUTOTUNE_SCALES.indexOf('Cromática');
  return params;
}

// ── Dónde va el Autotune si la voz aún no tiene insert propio ───────────────

/** Lo que hace falta saber de la entrada principal armada. */
export interface RecordAutotuneRoute {
  /** null = la entrada implícita (no hay rutas declaradas). */
  routeId: Id | null;
  mixerTrack: number;
  playlistTrackId?: Id | null;
  monitor: boolean;
  gain: number;
}

/** El plan de «Preparar pista de voz» (inyectado: `planVocalSetup` de `vocal.ts`). */
export type VocalSetupFn = (project: Project) => { routeId: Id; mixerTrack: number; commands: Command[] };

export interface RecordAutotuneTarget {
  /** Canal donde va (o está) el Autotune de grabación; null sin entrada armada. */
  trackIndex: number | null;
  /** Lo que hay que despachar ANTES para que la voz llegue a ese canal ([] si ya está). */
  setup: Command[];
}

/**
 * En qué canal se graba con autotune.
 *
 * El de la entrada principal, salvo que por él ya suene otra cosa: tras «Nuevo
 * beat» (kit en 1–5) la entrada implícita entra por el 1, el del kick, y el
 * Autotune acababa en la entrada del insert del bombo, con la voz sumada a él
 * (N-01). En ese caso se prepara antes la voz —el mismo plan que «Preparar
 * pista de voz», que elige un insert libre con `isMixerTrackFree`— y el
 * Autotune va a ESE insert.
 *
 * No se muda: un Autotune ya encendido en ese canal (se respeta, igual que
 * `implicitMixerToKeep`), el Master (lo explica `recordAutotuneState`) ni una
 * entrada declarada que no es la de la voz (una guitarra: no es nuestra).
 */
export function recordAutotuneTarget(
  project: Project,
  route: RecordAutotuneRoute | null,
  vocalSetup: VocalSetupFn,
): RecordAutotuneTarget {
  if (!route) return { trackIndex: null, setup: [] };
  const index = route.mixerTrack;
  const stay: RecordAutotuneTarget = { trackIndex: index, setup: [] };
  if (!(index > 0) || index >= project.mixer.length) return stay;
  if (recordAutotuneState(project, index).on) return stay;
  if (!insertCarriesOtherSound(project, index, route.playlistTrackId ?? null)) return stay;
  const plan = vocalSetup(project);
  if (route.routeId !== null && plan.routeId !== route.routeId) return stay;
  if (plan.mixerTrack === index) return stay;
  // La ruta que nace sustituye a la implícita: conserva su monitor y su
  // ganancia (misma regla que `resolveRecordTarget`).
  const setup = plan.commands.map((cmd): Command =>
    cmd.type === 'addInputRoute' && route.routeId === null
      ? { ...cmd, route: { ...cmd.route, monitor: route.monitor, gain: route.gain } }
      : cmd,
  );
  return { trackIndex: plan.mixerTrack, setup };
}

/**
 * Lo que hay que decir cuando el Autotune va por una pista en la que ya suena
 * otra cosa. Pasa con una entrada declarada que no es la de la voz (una
 * guitarra): no se muda sola. Al otro sonido no lo afina —la cadena de entrada
 * solo trata lo que entra (docs/AUTOTUNE.md §3.2)—, pero comparten efectos y
 * volumen. null si la pista es solo para lo que se graba.
 */
export function sharedTrackNote(
  project: Project,
  route: RecordAutotuneRoute | null,
  target: RecordAutotuneTarget,
): string | null {
  const index = target.trackIndex;
  if (!route || index === null || !(index > 0) || target.setup.length > 0) return null;
  const track = project.mixer[index];
  if (!track || !insertCarriesOtherSound(project, index, route.playlistTrackId ?? null)) return null;
  return tr(
    `Por «${track.name}» ya suena otra parte del beat: comparten efectos y volumen. Para separarlas, elige una pista libre en Ajustes → Entradas.`,
    `“${track.name}” already carries another part of the beat: they share effects and volume. To separate them, pick a free track in Settings → Inputs.`,
  );
}

/**
 * El interruptor entero en UN comando (un paso de undo): preparar la voz en
 * un insert libre si hace falta (solo al encender) y poner o quitar el
 * Autotune. null si no hay nada que hacer o está bloqueado.
 */
export function recordAutotuneToggleCommand(
  project: Project,
  route: RecordAutotuneRoute | null,
  on: boolean,
  opts: { presetId: string; newId: () => string; vocalSetup: VocalSetupFn },
): Command | null {
  const target = on ? recordAutotuneTarget(project, route, opts.vocalSetup) : { trackIndex: route?.mixerTrack ?? null, setup: [] };
  // Los comandos de preparar solo tocan pistas de la Playlist y rutas de
  // entrada, no el mixer: el Autotune se calcula sobre el proyecto de ahora.
  const command = recordAutotuneCommand(project, target.trackIndex, on, opts);
  if (!command || target.setup.length === 0) return command;
  return { type: 'batch', label: recordAutotuneLabel(on), commands: [...target.setup, command] };
}

/** Etiqueta del paso de undo. */
export function recordAutotuneLabel(on: boolean): string {
  return on
    ? tr(`Grabar con ${EFFECT_LABELS.autotune}`, `Record with ${EFFECT_LABELS.autotune}`)
    : tr(`Grabar sin ${EFFECT_LABELS.autotune}`, `Record without ${EFFECT_LABELS.autotune}`);
}

/**
 * El preset de un Autotune nuevo según el perfil del tema (`song-genre.ts`): el de
 * la Cadena vocal de ese estilo, y «Natural» si no tiene uno o no se sabe.
 */
export function presetForGenre(genre: MixGenre): string {
  return genre === 'generico' ? 'natural' : VOCAL_STYLE_PRESET[genre];
}
