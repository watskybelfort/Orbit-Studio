/**
 * «Preparar pista de voz»: el atajo que convierte el flujo de grabar un micro
 * en el flujo de grabar VOZ sobre el beat.
 *
 * Lo que hace, y por qué cada paso:
 *
 * 1. **Una pista de playlist llamada «Voz»**. Es donde caen las tomas, y el
 *    nombre es el que el usuario va a buscar mañana. Si no existe, se toma la
 *    PRIMERA pista vacía que conserve su nombre de fábrica («Pista N») y se
 *    renombra; solo si no queda ninguna se crea una al final. Antes se creaba
 *    siempre al final —la novena de un proyecto nuevo, debajo de lo visible— y
 *    se grababa sin ver dónde caía la toma.
 * 2. **Una ruta de entrada armada y enlazada a esa pista** (`playlistTrackId`).
 *    `resolveRecordTarget` (record-plan.ts) respeta ese enlace: cada toma cae ahí, no en
 *    la primera pista libre. Sin enrutado declarado se crea una ruta mono por
 *    el canal 1 —el micro de siempre— en vez de dejar el flujo vocal a medias.
 * 3. **Una pista de mixer libre**, para que la voz no acabe sumada al master
 *    sin canal propio donde poner compresor, EQ o reverb. Si ya hay un canal
 *    llamado «Voz», se reutiliza.
 *
 * Es idempotente: pulsarlo dos veces no crea una segunda pista ni una segunda
 * ruta. Y todo va en UN `batch`, así que también es un solo Ctrl+Z — preparar
 * la sesión de voz no puede dejar media pista creada.
 *
 * La decisión vive en `planVocalSetup`, pura sobre el proyecto; la acción solo
 * despacha. Así el test puede aplicar los comandos de verdad y comprobar el
 * resultado sin montar React.
 */

import {
  createInputRoute,
  createPlaylistTrack,
  isDefaultPlaylistTrackName,
  pickColor,
  projectInputRoutes,
  type Command,
  type Id,
  type InputRoute,
  type Project,
  tr,
} from '@orbit/core';
import { isMixerTrackFree } from '@orbit/sound-library';
import { store } from './app';
import { insertCarriesOtherSound } from './record-plan';

export const VOCAL_TRACK_NAME = 'Voz';

const norm = (value: string): string => value.trim().toLocaleLowerCase();

export interface VocalSetupPlan {
  trackId: Id;
  /** Siempre «Voz»: lo lee la marca de «próxima toma» (`record-plan.ts`). */
  trackName: string;
  routeId: Id;
  /** El insert del mixer de la voz (el de la pista y el de la ruta). */
  mixerTrack: number;
  trackCreated: boolean;
  /** Se reutilizó una pista vacía de fábrica, renombrada a «Voz». */
  trackRenamed: boolean;
  routeCreated: boolean;
  commands: Command[];
}

/**
 * El canal de mixer de la voz. Si no queda ninguno libre, cae al 1: mejor
 * compartir canal que apuntar a un índice que no existe.
 *
 * `prefer` gana a todo: es el canal por el que el micro YA se está oyendo
 * (monitor encendido o cadena puesta, ver `implicitMixerToKeep` en
 * `record-plan.ts`, que ya descarta el canal por el que suena el beat).
 * Mudar la voz al canal «Voz» la dejaría sin esa cadena.
 *
 * «Libre» es el MISMO criterio que usan el rack, el compositor y el Mixer
 * (`isMixerTrackFree`, N-01): antes solo se miraban las pistas de la Playlist
 * y las rutas de entrada, así que tras «Nuevo beat» (kit en los inserts 1–5)
 * la voz caía en el 1, el del kick, y compartía insert con el bombo.
 */
function freeMixerTrack(project: Project, trackId: Id | null, routeId: Id | null, prefer?: number): number {
  if (prefer !== undefined && prefer > 0 && prefer < project.mixer.length) return Math.round(prefer);
  const named = project.mixer.findIndex((track, index) => index > 0 && norm(track.name) === 'voz');
  if (named > 0) return named;
  // Lo que la pista ya eligió (o la ruta que ya entra por ahí) manda: preparar
  // dos veces no puede mudar la voz de canal. La ruta, solo si por ese canal
  // no suena ya otra cosa: la «Entrada 1» genérica entra por el 1 de fábrica,
  // que en un beat nuevo es el del kick.
  const current = trackId !== null ? project.playlistTracks[trackId] : undefined;
  if (current?.mixerTrack !== undefined && current.mixerTrack > 0) return current.mixerTrack;
  const currentRoute = routeId !== null ? project.inputRoutes[routeId] : undefined;
  if (
    currentRoute &&
    currentRoute.mixerTrack > 0 &&
    currentRoute.mixerTrack < project.mixer.length &&
    !insertCarriesOtherSound(project, currentRoute.mixerTrack, trackId)
  ) {
    return currentRoute.mixerTrack;
  }

  const routed = new Set<number>();
  for (const route of projectInputRoutes(project)) {
    if (route.id !== routeId) routed.add(route.mixerTrack);
  }
  for (let i = 1; i < project.mixer.length; i++) {
    if (!routed.has(i) && isMixerTrackFree(project, i)) return i;
  }
  // Ninguno del todo libre (renombrados o con efectos): al menos uno por el
  // que no suene nada más.
  for (let i = 1; i < project.mixer.length; i++) {
    if (!routed.has(i) && !insertCarriesOtherSound(project, i, trackId)) return i;
  }
  return 1;
}

/**
 * La ruta que va a recibir la voz.
 *
 * No vale «la primera armada»: con una guitarra armada, el botón Voz enlazaba
 * la pista Voz a la GUITARRA y las tomas acababan en la pista equivocada. Se
 * reutiliza la que se llama Voz (o mic/vocal), la entrada genérica del aparato
 * (canal 0, «Entrada 1») o se crea una propia.
 */
function vocalRoute(project: Project): { route: InputRoute; created: boolean } {
  const routes = projectInputRoutes(project);
  const named = routes.find((route) => norm(route.name) === 'voz');
  if (named) return { route: named, created: false };
  const mic = routes.find((route) => /voz|mic|vocal/.test(norm(route.name)));
  if (mic) return { route: mic, created: false };
  const generic = routes.find(
    (route) => route.channel === 0 && /^(entrada|input)\s*\d*$/.test(norm(route.name)),
  );
  if (generic) return { route: generic, created: false };
  return { route: createInputRoute(0, undefined, VOCAL_TRACK_NAME), created: true };
}

export interface VocalSetupOptions {
  /** Canal de mixer que hay que conservar (el del monitor de entrada en uso). */
  mixerTrack?: number;
}

export function planVocalSetup(project: Project, opts: VocalSetupOptions = {}): VocalSetupPlan {
  const arrangementId = project.activeArrangementId;
  const tracks = Object.values(project.playlistTracks)
    .filter((track) => track.arrangementId === arrangementId)
    .sort((a, b) => a.order - b.order);
  const commands: Command[] = [];

  let track = tracks.find((item) => norm(item.name) === norm(VOCAL_TRACK_NAME));
  let trackRenamed = false;
  if (!track) {
    // Una pista que el usuario nombró, o que ya tiene algo, no se toca.
    const clips = Object.values(project.clips);
    const spare = tracks.find(
      (item) => isDefaultPlaylistTrackName(item.name) && !clips.some((clip) => clip.playlistTrackId === item.id),
    );
    if (spare) {
      track = spare;
      trackRenamed = true;
      commands.push({ type: 'patchPlaylistTrack', trackId: spare.id, patch: { name: VOCAL_TRACK_NAME } });
    }
  }
  const trackCreated = track === undefined;
  if (!track) {
    track = createPlaylistTrack(arrangementId, tracks.length, VOCAL_TRACK_NAME);
    track.color = pickColor(tracks.length);
    // Dos carriles de fábrica: la segunda toma ya nace legible sin que el
    // usuario tenga que arrastrar la altura de la pista.
    track.height = 56;
    commands.push({ type: 'addPlaylistTrack', track });
  }

  const { route, created: routeCreated } = vocalRoute(project);
  const mixerTrack = freeMixerTrack(project, track.id, route.id, opts.mixerTrack);

  if (track.mixerTrack !== mixerTrack) {
    commands.push({
      type: 'patchPlaylistTrack',
      trackId: track.id,
      patch: { mixerTrack },
    });
  }

  const needsRoutePatch =
    route.playlistTrackId !== track.id ||
    route.mixerTrack !== mixerTrack ||
    !route.armed;
  if (needsRoutePatch) {
    commands.push({
      type: 'patchInputRoute',
      routeId: route.id,
      patch: { playlistTrackId: track.id, mixerTrack, armed: true },
    });
  }

  if (routeCreated) {
    // `patchInputRoute` iría antes que el alta y el bus lo rechazaría por no
    // existir: el alta va PRIMERO, y el patch después.
    commands.unshift({ type: 'addInputRoute', route });
  }

  return {
    trackId: track.id,
    trackName: VOCAL_TRACK_NAME,
    routeId: route.id,
    mixerTrack,
    trackCreated,
    trackRenamed,
    routeCreated,
    commands,
  };
}

/**
 * Prepara el flujo vocal en el proyecto abierto. Devuelve los ids para que la
 * UI pueda abrir la cabina sobre esa pista; `null` si no hay proyecto.
 */
export function prepareVocalSetup(): VocalSetupPlan | null {
  const project = store.project;
  if (!project) return null;
  const plan = planVocalSetup(project);
  if (plan.commands.length > 0) {
    const label =
      plan.trackCreated || plan.trackRenamed
        ? tr('Preparar pista de voz', 'Set up vocal track')
        : tr('Enlazar entrada de voz', 'Link vocal input');
    store.dispatch({ type: 'batch', label, commands: plan.commands }, { label });
  }
  return plan;
}
