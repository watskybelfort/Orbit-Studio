/**
 * La Playlist antes de grabar: dónde va a entrar la próxima toma y qué pista
 * está armada.
 *
 * Antes solo se veía la toma MIENTRAS se grababa (`liveRecordingView`); antes
 * de pulsar, el usuario no sabía en qué pista ni en qué compás iba a caer, y el
 * armado solo se veía en Ajustes. Aquí, puro y sin canvas:
 *
 * - `nextTakeMarker`: la marca fantasma (sombreado del pre-roll y línea de
 *   entrada en la fila de la pista destino), sacada del MISMO `nextTakePlan`
 *   que usa `startRecording`. No hay dos verdades.
 * - `followRecording`: el scroll que sigue a la toma mientras se graba.
 * - `armState` / `armTrackCommands`: el punto de armado de la cabecera y lo
 *   que despacha al pulsarlo en otra pista (UN comando, un undo).
 * - `selectionSpan`: la selección de clips como región de tiempo, la que el
 *   grabador usa en «Nueva toma encima».
 */

import {
  createInputRoute,
  tr,
  type Command,
  type Id,
  type Project,
  type ResolvedInputRoute,
} from '@orbit/core';
import type { NextTake, Span } from '../../state/record-plan';

export interface TakeMarker {
  trackId: Id;
  /** Beat donde entra la toma (la línea). */
  start: number;
  /** Desde dónde suena el pre-roll (el sombreado, de aquí a `start`). */
  prerollFrom: number;
  /** Modo toma: la región que se re-graba (punch-out al final). */
  punch: Span | null;
  /** «Próxima toma · compás 9». */
  label: string;
  /** La toma cae después del final del beat (solo presente si es así). */
  pastBeat?: true;
}

/** Lo que se añade a la etiqueta cuando la toma cae donde ya no suena el beat. */
export const PAST_BEAT_SUFFIX = tr('después del final del beat', 'past the end of the beat');

/**
 * La marca de la próxima toma, o null si no hay nada que marcar: grabando o
 * rodando (la toma entraría en vivo, donde suene), sin entrada armada, o si la
 * pista destino todavía no existe (nace con la toma: no hay fila donde pintar).
 */
export function nextTakeMarker(
  plan: NextTake | null,
  opts: { playing: boolean; idle: boolean },
): TakeMarker | null {
  if (!plan || !opts.idle || opts.playing || plan.reason === 'vivo') return null;
  if (!plan.target.exists) return null;
  return {
    trackId: plan.target.trackId,
    start: plan.start,
    prerollFrom: Math.min(plan.prerollFrom, plan.start),
    punch: plan.punch,
    label: plan.warning ? `${plan.label} · ${PAST_BEAT_SUFFIX}` : plan.label,
    ...(plan.warning ? { pastBeat: true as const } : null),
  };
}

/** La selección de clips como región de tiempo; null si no hay selección. */
export function selectionSpan(clips: readonly { start: number; length: number }[]): Span | null {
  if (clips.length === 0) return null;
  let start = Infinity;
  let end = -Infinity;
  for (const clip of clips) {
    start = Math.min(start, clip.start);
    end = Math.max(end, clip.start + clip.length);
  }
  return end > start ? { start, end } : null;
}

/**
 * El punto de la cabecera:
 * - `destino`: la próxima toma cae aquí (punto lleno).
 * - `armada`: una entrada armada apunta aquí, pero la próxima toma (la de la
 *   entrada principal) va a otra pista.
 * - `libre`: pulsarlo arma esta pista.
 */
export type ArmState = 'destino' | 'armada' | 'libre';

export function armState(
  trackId: Id,
  plan: NextTake | null,
  routes: readonly ResolvedInputRoute[],
): ArmState {
  if (plan?.target.exists && plan.target.trackId === trackId) return 'destino';
  if (routes.some((route) => route.routeId && route.armed && route.playlistTrackId === trackId)) return 'armada';
  return 'libre';
}

/**
 * Armar ESTA pista para la próxima toma: la entrada principal (la primera
 * armada; si ninguna lo está, la primera) pasa a declarar esta pista. Sin
 * enrutado declarado, se hace explícita la implícita tal cual —mismos canales,
 * canal de mixer, ganancia y monitor— y se enlaza aquí: así no cambia nada de
 * lo que se oye, solo dónde cae la toma (la misma regla que `addInputRoute`
 * de `input-monitor.ts` al materializarla).
 *
 * Vacío si ya está armada aquí. Va todo en un batch: un solo undo.
 */
export function armTrackCommands(
  project: Project,
  trackId: Id,
  routes: readonly ResolvedInputRoute[],
): Command[] {
  if (!project.playlistTracks[trackId]) return [];
  const declared = routes.filter((route): route is ResolvedInputRoute & { routeId: Id } => route.routeId !== null);
  if (declared.length > 0) {
    const primary = declared.find((route) => route.armed) ?? declared[0]!;
    if (primary.playlistTrackId === trackId && primary.armed) return [];
    return [{
      type: 'patchInputRoute',
      routeId: primary.routeId,
      patch: { playlistTrackId: trackId, ...(primary.armed ? null : { armed: true }) },
    }];
  }
  const implicit = routes[0];
  const route = implicit
    ? createInputRoute(implicit.srcL, implicit.srcR < 0 ? undefined : implicit.srcR, implicit.name)
    : createInputRoute(0, 1);
  if (implicit) {
    route.mixerTrack = implicit.mixerTrack;
    route.gain = implicit.gain;
    route.monitor = implicit.monitor;
  }
  route.armed = true;
  route.playlistTrackId = trackId;
  return [{ type: 'addInputRoute', route }];
}

/**
 * El scroll horizontal (en beats) que deja `beat` a la vista mientras se graba.
 *
 * Antes la Playlist no seguía nada: la toma caía en el compás 109 y la vista
 * se quedaba en los compases 1–10. Si `beat` ya se ve (entre el borde
 * izquierdo y el 90 % del ancho) el scroll no se toca —el usuario puede mirar
 * a su aire—; si no, se pasa página dejando `beat` al 10 % del borde.
 */
export function followRecording(scroll: number, viewBeats: number, beat: number): number {
  if (!(viewBeats > 0) || !Number.isFinite(beat) || !Number.isFinite(scroll)) return scroll;
  if (beat >= scroll && beat <= scroll + viewBeats * 0.9) return scroll;
  return Math.max(0, beat - viewBeats * 0.1);
}
