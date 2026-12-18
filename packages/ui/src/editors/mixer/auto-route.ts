/**
 * «Cada canal a su insert libre», como en FL.
 *
 * Todos los canales nuevos nacían en el Master (`mixerTrack: 0`): el Mixer
 * enseñaba «Canal 1 … Canal 25» vacíos y no se sabía qué sonaba dónde, y el
 * export de stems salía como una copia del master (crítico externo C-10/C-03).
 * Con esta preferencia —encendida por defecto— un canal nuevo va a la primera
 * pista del Mixer que nadie usa. El NOMBRE lo hereda sin escribir nada:
 * `insert-identity.ts` ya enseña un insert de nombre de fábrica con el nombre
 * de lo único que le llega, y así sigue al canal si se renombra.
 *
 * Todo pasa por el bus de comandos: o se pone `mixerTrack` en el canal ANTES
 * del `addChannel` (mismo paso de undo), o `spreadToInsertsCommand` reparte en
 * un `batch` los canales que ya estaban en el Master.
 *
 * Lo puro (qué pista está libre, el reparto) se prueba en Node; la preferencia
 * es un store de zustand con espejo en `localStorage`.
 */

import {
  busTracks,
  isDefaultMixerTrackName,
  tr,
  type Channel,
  type Command,
  type Project,
} from '@orbit/core';
import { create } from 'zustand';

/** ¿La pista `i` del Mixer está sin usar? Nadie la usa, ni la tocaron. */
export function isInsertFree(project: Project, i: number, taken: ReadonlySet<number> = new Set()): boolean {
  const track = project.mixer[i];
  if (i <= 0 || !track || taken.has(i)) return false;
  // Tocada a mano: nombre propio, efectos, envíos o una salida que no es el master.
  if (!isDefaultMixerTrackName(track.name)) return false;
  if (track.slots.some((s) => s !== null) || (track.inputSlots ?? []).some((s) => s !== null)) return false;
  if (track.sends.length > 0 || (track.routeTo ?? 0) !== 0) return false;
  // Le llega algo: un canal, un carril de la Playlist (de cualquier arreglo),
  // otra pista o un envío, o es el bus de una carpeta.
  for (const id of project.channelOrder) if (project.channels[id]?.mixerTrack === i) return false;
  for (const pt of Object.values(project.playlistTracks)) if ((pt?.mixerTrack ?? 0) === i) return false;
  for (const [j, t] of project.mixer.entries()) {
    if (j !== i && (t.routeTo === i || t.sends.some((s) => s.target === i))) return false;
  }
  if (busTracks(project).has(i)) return false;
  return true;
}

/** La primera pista libre del Mixer (sin contar `taken`), o null si no queda ninguna. */
export function freeInsert(project: Project, taken: ReadonlySet<number> = new Set()): number | null {
  for (let i = 1; i < project.mixer.length; i++) if (isInsertFree(project, i, taken)) return i;
  return null;
}

/**
 * Ruta un canal NUEVO (aún sin despachar) a su insert libre, si la preferencia
 * está encendida y el canal iba al Master. Muta y devuelve el canal; sin
 * pista libre se queda en el Master, como siempre.
 */
export function routeNewChannel<T extends Pick<Channel, 'mixerTrack'>>(
  project: Project,
  channel: T,
  taken?: Set<number>,
  enabled: boolean = useAutoRoute.getState().enabled,
): T {
  if (!enabled || channel.mixerTrack !== 0) return channel;
  const i = freeInsert(project, taken);
  if (i !== null) {
    channel.mixerTrack = i;
    taken?.add(i);
  }
  return channel;
}

/**
 * Reparte a su insert libre los canales del rack que van al Master (y no
 * suman en el bus de una carpeta), en UN paso de undo. null si no hay nada que
 * repartir o no quedan pistas libres.
 */
export function spreadToInsertsCommand(project: Project): { command: Command; moved: number; label: string } | null {
  const taken = new Set<number>();
  const buses = busTracks(project);
  const commands: Command[] = [];
  for (const id of project.channelOrder) {
    const ch = project.channels[id];
    if (!ch || ch.mixerTrack !== 0) continue;
    // Uno sin pista propia dentro de una carpeta con bus sale por el bus: ya
    // tiene su sitio en el Mixer.
    const group = ch.groupId ? project.channelGroups[ch.groupId] : undefined;
    if (group && [...buses.values()].some((g) => g.id === group.id)) continue;
    const i = freeInsert(project, taken);
    if (i === null) break;
    taken.add(i);
    commands.push({ type: 'patchChannel', channelId: id, patch: { mixerTrack: i } });
  }
  if (commands.length === 0) return null;
  const label = tr(`Repartir ${commands.length} canales a sus inserts`, `Spread ${commands.length} channels to their inserts`);
  return {
    command: commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
    moved: commands.length,
    label,
  };
}

// ── Preferencia ─────────────────────────────────────────────────────────────

const LS_KEY = 'orbit.mixer.autoRoute';

function readPref(): boolean {
  try {
    return globalThis.localStorage?.getItem(LS_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** «Canales nuevos a su propio insert»: encendida salvo que el usuario la apague. */
export const useAutoRoute = create<{ enabled: boolean }>(() => ({ enabled: readPref() }));

export function setAutoRoute(enabled: boolean): void {
  useAutoRoute.setState({ enabled });
  try {
    globalThis.localStorage?.setItem(LS_KEY, enabled ? 'on' : 'off');
  } catch {
    // Sin localStorage la preferencia dura la sesión.
  }
}
