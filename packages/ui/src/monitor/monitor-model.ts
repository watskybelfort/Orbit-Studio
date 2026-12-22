/**
 * «Escucharme en vivo»: las reglas del panel, sin React ni stores, para poder
 * probarlas en Node.
 *
 * ── Por qué existe ──────────────────────────────────────────────────────────
 *
 * Con un Autotune puesto en la pista de la voz, encender «Escuchar el micro»
 * no te dejaba oírte afinado. No era el efecto: el monitor sacaba el micro por
 * la pista 1 del mixer —la de fábrica del interruptor—, no por la pista donde
 * estaba el Autotune, y nada en la pantalla decía por cuál pasaba. Para oírte
 * afinado había que adivinar que existía Ajustes → Audio y MIDI → Pista.
 *
 * Así que la decisión que importa es UNA y se enseña siempre: por qué pista
 * pasa tu voz y qué efectos lleva esa pista. Y el atajo desde el Autotune
 * («Escucharme con este Autotune») elige esa pista por ti.
 */

import {
  EFFECT_LABELS,
  MIXER_SLOTS,
  firstFreeSlot,
  tr,
  type Command,
  type EffectSlot,
  type Project,
  type ResolvedInputRoute,
} from '@orbit/core';
import { insertEffectParams } from '../editors/mixer/vocal-chain';
import { localizedDefaultName } from '../i18n/default-names';

/** Lo que lleva encendido la pista por la que te escuchas. */
export interface ChainSummary {
  /** Dónde hay un Autotune ENCENDIDO: en la entrada, en inserts o en ninguno. */
  autotune: 'input' | 'insert' | null;
  /** Hay un Autotune en la pista, pero apagado. */
  autotuneOff: boolean;
  /** Nombres de los efectos encendidos, entrada primero (es el orden en que suenan). */
  effects: string[];
  /** La pista tiene hueco en inserts para añadir uno. */
  canAdd: boolean;
}

function enabledLabels(slots: readonly (EffectSlot | null | undefined)[]): string[] {
  return slots.filter((s): s is EffectSlot => !!s && s.enabled).map((s) => EFFECT_LABELS[s.kind] ?? s.kind);
}

export function chainSummary(project: Pick<Project, 'mixer'>, trackIndex: number): ChainSummary {
  const track = project.mixer[trackIndex];
  if (!track) return { autotune: null, autotuneOff: false, effects: [], canAdd: false };
  const input = track.inputSlots ?? [];
  const inserts = track.slots;
  const on = (list: readonly (EffectSlot | null | undefined)[]) => list.some((s) => s?.kind === 'autotune' && s.enabled);
  const any = (list: readonly (EffectSlot | null | undefined)[]) => list.some((s) => s?.kind === 'autotune');
  const autotune = on(input) ? 'input' : on(inserts) ? 'insert' : null;
  return {
    autotune,
    autotuneOff: autotune === null && (any(input) || any(inserts)),
    effects: [...enabledLabels(input), ...enabledLabels(inserts)],
    canAdd: firstFreeSlot(inserts, MIXER_SLOTS) >= 0 && firstFreeSlot(inserts, MIXER_SLOTS) < MIXER_SLOTS,
  };
}

/**
 * El comando que pone un Autotune en el primer hueco de inserts de la pista,
 * en la tonalidad del tema (igual que el menú de efectos del mixer), o null si
 * no queda hueco o la pista no existe.
 */
export function addAutotuneCommand(project: Project, trackIndex: number, newId: () => string): Command | null {
  const track = project.mixer[trackIndex];
  if (!track || trackIndex === 0) return null;
  const slotIndex = firstFreeSlot(track.slots, MIXER_SLOTS);
  if (slotIndex < 0 || slotIndex >= MIXER_SLOTS) return null;
  return {
    type: 'setEffect',
    trackIndex,
    slotIndex,
    slot: { id: newId(), kind: 'autotune', enabled: true, mix: 1, params: insertEffectParams('autotune', project) },
  };
}

/**
 * La entrada que manda en el monitor: la primera armada, o la primera que haya.
 * Sin rutas declaradas es la implícita (routeId null).
 */
export function primaryRoute(routes: readonly ResolvedInputRoute[]): ResolvedInputRoute | null {
  return routes.find((r) => r.armed && r.available) ?? routes[0] ?? null;
}

/** Lo que hay que cambiar para escucharte por `trackIndex`. */
export type ListenPlan =
  /** Sin rutas declaradas: basta con mover la pista del interruptor. */
  | { kind: 'implicit'; trackIndex: number }
  /** Con rutas: la entrada principal pasa a esa pista con su monitor encendido. */
  | { kind: 'route'; routeId: string; patch: { mixerTrack?: number; monitor?: true } }
  /** Ya pasa por ahí con el monitor de la ruta puesto. */
  | { kind: 'ready' };

export function listenPlan(routes: readonly ResolvedInputRoute[], trackIndex: number): ListenPlan {
  const route = primaryRoute(routes);
  if (!route || route.routeId === null) return { kind: 'implicit', trackIndex };
  const patch: { mixerTrack?: number; monitor?: true } = {};
  if (route.mixerTrack !== trackIndex) patch.mixerTrack = trackIndex;
  if (!route.monitor) patch.monitor = true;
  return Object.keys(patch).length === 0 ? { kind: 'ready' } : { kind: 'route', routeId: route.routeId, patch };
}

/** ¿Alguna entrada que graba sale ya por su pista? (con el interruptor general puesto). */
export function anyRouteHeard(routes: readonly ResolvedInputRoute[]): boolean {
  return routes.some((r) => r.monitor && r.available);
}

/**
 * Por qué no se abrió el micro, en llano y con la salida. El navegador lo dice
 * en inglés («Permission denied») o no lo dice: el error del aparato que ya no
 * está llega con el mensaje VACÍO, y el botón parecía no hacer nada.
 */
export function micErrorText(err: unknown): string {
  const name = err instanceof Error || (typeof err === 'object' && err !== null) ? (err as { name?: string }).name : undefined;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return tr(
        'Windows no deja usar el micro. Actívalo en Configuración → Privacidad → Micrófono y vuelve a probar.',
        'Windows is blocking the mic. Allow it in Settings → Privacy → Microphone and try again.',
      );
    case 'NotFoundError':
    case 'OverconstrainedError':
      return tr('Ese micro ya no está conectado. Conéctalo o elige otro en la lista.', 'That mic is no longer connected. Plug it in or pick another one from the list.');
    case 'NotReadableError':
    case 'AbortError':
      return tr('Otro programa está usando el micro. Ciérralo y vuelve a probar.', 'Another app is using the mic. Close it and try again.');
    default:
      break;
  }
  const message = err instanceof Error ? err.message.trim() : '';
  return message || tr('No se pudo abrir el micro.', 'Could not open the mic.');
}

/** Nombre de una pista del mixer tal como se lista en el panel. */
export function trackLabel(project: Pick<Project, 'mixer'>, index: number): string {
  const name = localizedDefaultName(project.mixer[index]?.name ?? '');
  return index === 0 ? 'Master' : `${index} · ${name}`;
}

/** «12 ms» de retardo, o null si no se sabe. */
export function latencyText(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  return `${Math.round(seconds * 1000)} ms`;
}

/** Frase de estado bajo el interruptor grande. */
export function statusLine(opts: { monitor: boolean; listening: boolean; track: string; summary: ChainSummary }): string {
  if (!opts.monitor) {
    return opts.listening
      ? tr('Micro abierto, sin sacarlo por la salida.', 'Mic open, not sent to the output.')
      : tr('Apagado.', 'Off.');
  }
  if (opts.summary.autotune) {
    return tr(`Te escuchas por «${opts.track}», con Autotune.`, `You hear yourself through “${opts.track}”, with Autotune.`);
  }
  return opts.summary.effects.length > 0
    ? tr(`Te escuchas por «${opts.track}», con sus efectos (sin Autotune).`, `You hear yourself through “${opts.track}”, with its effects (no Autotune).`)
    : tr(`Te escuchas por «${opts.track}», en seco.`, `You hear yourself through “${opts.track}”, dry.`);
}
