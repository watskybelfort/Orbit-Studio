/**
 * Permisos por rol de la sesión colaborativa.
 *
 * El punto de control es el LOG DE COMANDOS: todo lo que muta el proyecto
 * (UI, atajos, Claude, remotos) acaba pasando por él, así que basta con
 * filtrar ahí. `checkRole` es una función PURA sobre el comando serializable
 * — la misma entrada da el mismo veredicto en todos los clientes, que es lo
 * que permite validar también las entradas remotas sin romper la convergencia.
 *
 * Roles:
 * - productor → todo (es el dueño de la sesión).
 * - invitado  → edita, pero NO borra pistas ni patrones ni toca el master.
 * - oyente    → solo mira y escucha: ni un comando.
 *
 * Rechazar NO rompe la sesión: el comando simplemente no entra al log (y si
 * ya se aplicó en local, el binding lo deshace) y se avisa por `onDenied`.
 */

import { tr, trackEffects, type Command, type Id, type Project } from '@orbit/core';

export type CollabRole = 'productor' | 'invitado' | 'oyente';

/** Orden de menor a mayor restricción (para selectores de la UI). */
export const COLLAB_ROLES: readonly CollabRole[] = ['productor', 'invitado', 'oyente'];

export const ROLE_LABELS: Record<CollabRole, string> = {
  productor: tr('Productor', 'Producer'),
  invitado: tr('Invitado', 'Guest'),
  oyente: tr('Oyente', 'Listener'),
};

export const ROLE_DESCRIPTIONS: Record<CollabRole, string> = {
  productor: tr('Control total del proyecto.', 'Full control of the project.'),
  invitado: tr('Puede editar, pero no borra pistas ni patrones ni toca el master.', "Can edit, but doesn't delete tracks or patterns or touch the master."),
  oyente: tr('Solo mira y escucha; no puede cambiar nada.', "Only watches and listens; can't change anything."),
};

/** El rol de quien no declara ninguno (sesiones antiguas, host que crea). */
export const DEFAULT_ROLE: CollabRole = 'productor';

export function isCollabRole(value: unknown): value is CollabRole {
  return typeof value === 'string' && (COLLAB_ROLES as readonly string[]).includes(value);
}

/** Contexto opcional que puede ablandar una regla (ver `ownCreation`). */
export interface RoleContext {
  /**
   * El comando borra algo que ESE MISMO cliente creó durante la sesión. Sin
   * esta excusa un invitado no podría ni deshacer su propio "añadir canal"
   * (el inverso de addChannel es removeChannel). El binding lo calcula y lo
   * sella en la entrada del log, así que todos los clientes ven el mismo dato
   * y el veredicto sigue siendo idéntico en todos.
   */
  ownCreation?: boolean;
  /**
   * El master del mixer tiene un Autotune. Entonces `setProjectKey` también
   * toca el master: core mueve en ese mismo paso los Autotune que seguían la
   * tonalidad (ver `setProjectKey` en core/commands.ts), y sin esto un
   * invitado le cambiaría la tónica al master por la puerta de atrás. Lo
   * calcula el log con `masterHasAutotune` sobre el proyecto en el que juzga
   * la entrada —el mismo en todos los clientes, porque todos aplican el mismo
   * log en el mismo orden—, así que `checkRole` sigue siendo pura.
   */
  masterHasAutotune?: boolean;
}

export interface RoleVerdict {
  allowed: boolean;
  /** Motivo legible en español cuando `allowed` es false. */
  reason?: string;
}

const ALLOWED: RoleVerdict = { allowed: true };

/** Índice de la pista master del mixer. */
const MASTER_TRACK = 0;

/**
 * Comandos que borran una PISTA entera (canal del rack, pista de playlist o
 * arrangement completo, que se lleva sus pistas por delante) o un PATRÓN, que
 * se lleva todas sus notas y todos sus clips de la playlist. Devuelve los ids
 * afectados; vacío = el comando no borra nada de esto.
 *
 * El patrón está aquí porque borrarlo destruye tanto trabajo ajeno como borrar
 * una pista: quedaba fuera por omisión, no por decisión, y dejaba al invitado
 * capaz de vaciar el proyecto por la puerta de atrás sin poder borrar ni una
 * pista por la de delante.
 */
export function trackDeletionTargets(cmd: Command): Id[] {
  switch (cmd.type) {
    case 'removeChannel':
      return [cmd.channelId];
    case 'removePlaylistTrack':
      return [cmd.trackId];
    case 'removeArrangement':
      return [cmd.arrangementId];
    case 'removePattern':
      return [cmd.patternId];
    default:
      return [];
  }
}

/**
 * ¿Hay un Autotune en algún slot del master, de inserts o de ENTRADA? (ver
 * `RoleContext.masterHasAutotune`). La entrada cuenta porque `setProjectKey`
 * también mueve los Autotune de entrada que siguen la tonalidad.
 */
export function masterHasAutotune(project: Pick<Project, 'mixer'>): boolean {
  const master = project.mixer[MASTER_TRACK];
  return master ? trackEffects(master).some((e) => e.slot.kind === 'autotune') : false;
}

/**
 * ¿El comando toca la pista master del mixer (fader, efectos, sends, ruta)?
 * Con `ctx.masterHasAutotune`, cambiar la tonalidad del tema también cuenta.
 */
export function touchesMaster(cmd: Command, ctx: RoleContext = {}): boolean {
  // `patchSend` es la otra puerta al mismo envío del master: cambia CÓMO es
  // (tap/part/invert/pan/mute) sin tocar su nivel, y se colaba. Y los
  // `*InputEffect*`/`move*` (v3.20): la cadena de ENTRADA del master es del
  // master igual que sus inserts.
  switch (cmd.type) {
    case 'patchMixerTrack':
    case 'setEffect':
    case 'patchEffect':
    case 'setEffectParam':
    case 'setInputEffect':
    case 'patchInputEffect':
    case 'setInputEffectParam':
    case 'moveEffectToInput':
    case 'moveInputToEffect':
    case 'patchSend':
    case 'setSend':
    case 'setRoute':
      return cmd.trackIndex === MASTER_TRACK;
    // Ni sacar un efecto del master, ni metérselo, ni cambiarlos de orden.
    case 'moveEffect':
      return [cmd.at, cmd.into].some((at) => at !== undefined && at.chain !== 'channel' && at.trackIndex === MASTER_TRACK);
    // Una entrada en vivo puede caer directamente en el master: addInputRoute
    // lo trae en la ruta y patchInputRoute en el parche.
    case 'addInputRoute':
      return (cmd.route as { mixerTrack?: number } | undefined)?.mixerTrack === MASTER_TRACK;
    case 'patchInputRoute':
      return (cmd.patch as { mixerTrack?: number } | undefined)?.mixerTrack === MASTER_TRACK;
    // La tonalidad del tema arrastra a los Autotune que la siguen, también al
    // del master, en el mismo paso de undo.
    case 'setProjectKey':
      return ctx.masterHasAutotune === true;
    // `setPrintedTake` y `usePrintedTake` son del CLIP, no del master: core no
    // devuelve nunca la cadena a los inserts del master al usar la voz cruda
    // (un Autotune ahí afinaría el beat entero), así que un invitado puede
    // conmutar las tomas que graba sin pedir permiso.
    default:
      return false;
  }
}

/**
 * ¿Puede este rol ejecutar este comando? Los lotes (`batch`) se juzgan
 * enteros: si un solo sub-comando está prohibido cae el lote completo, porque
 * un batch es UN paso de undo y aplicarlo a medias dejaría el log incoherente.
 */
export function checkRole(
  role: CollabRole,
  cmd: Command,
  ctx: RoleContext = {},
): RoleVerdict {
  if (role === 'productor') return ALLOWED;

  if (role === 'oyente') {
    return {
      allowed: false,
      reason: tr('Estás como oyente: solo puedes mirar y escuchar, no cambiar el proyecto.', "You're a listener: you can watch and listen, but not change the project."),
    };
  }

  // invitado
  // `commands` viene de la red y puede no ser una lista: un lote mal formado no
  // autoriza nada (ni lo recorre nadie). Quien lo rechaza por su nombre es el
  // validador de forma, antes de que esto decida nada.
  if (cmd.type === 'batch') {
    if (!Array.isArray(cmd.commands)) return ALLOWED;
    for (const sub of cmd.commands) {
      const verdict = checkRole(role, sub, ctx);
      if (!verdict.allowed) return verdict;
    }
    return ALLOWED;
  }

  if (touchesMaster(cmd, ctx)) {
    return {
      allowed: false,
      reason:
        cmd.type === 'setProjectKey'
          ? tr('Como invitado no puedes cambiar la tonalidad del tema: movería el Orbit Tune del master del mixer.', "As a guest you can't change the song key: it would move Orbit Tune on the mixer master.")
          : tr('Como invitado no puedes tocar el master del mixer (pista 0).', "As a guest you can't touch the mixer master (track 0)."),
    };
  }

  if (trackDeletionTargets(cmd).length > 0 && ctx.ownCreation !== true) {
    return {
      allowed: false,
      reason:
        tr('Como invitado no puedes borrar pistas ni patrones; pídeselo al productor de la sesión.', "As a guest you can't delete tracks or patterns; ask the session producer."),
    };
  }

  return ALLOWED;
}
