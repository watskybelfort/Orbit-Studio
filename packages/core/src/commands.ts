/**
 * Bus de comandos: TODA mutación del proyecto es un Command serializable.
 * `applyCommand` muta el proyecto y devuelve el comando inverso (capturado
 * ANTES de mutar), lo que da undo/redo, replay colaborativo y acceso MCP
 * por el mismo camino.
 */

import type {
  Arrangement,
  ArrangementSection,
  Channel,
  ChannelGroup,
  Clip,
  EffectSlot,
  Id,
  LayoutWindow,
  Lfo,
  Marker,
  MixerTrack,
  Note,
  Pattern,
  PlaylistTrack,
  PrintedTake,
  Project,
  ProjectKey,
  ProjectMeta,
  SampleRef,
  Send,
  TimeSig,
  Transcript,
  TunedNote,
  VocalTune,
} from './model/types';
import { tr } from './i18n';
import { CHANNEL_SLOTS, INPUT_SLOTS, MIXER_SLOTS } from './model/types';
import type { InputRoute } from './model/input-routing';
import { MAX_INPUT_ROUTES } from './model/input-routing';
import { wouldLoop } from './model/routing';
import { assertEntityId, assertNoReservedIds, nullPool } from './model/entity-id';
import { commandProblem } from './model/command-schema';
import { entityProblem } from './model/entity-schema';
import { UNSET, esUnset } from './model/unset';
import { TEMPO_MAX, TEMPO_MIN } from './model/paramref';
import { autotuneFollowsKey, autotuneKeyParams } from './model/vocal-tune';
import { firstFreeSlot, normalizeInputSlots, printedTakeOf, trackEffects } from './model/printed-take';

// ── Tipos de comando ─────────────────────────────────────────────────────────

export type NotePatch = Partial<Omit<Note, 'id'>> & { id: Id };
export type ClipPatch = Partial<Omit<Clip, 'id'>> & { id: Id };
export type SectionPatch = Partial<Omit<ArrangementSection, 'id'>> & { id: Id };

export type Command =
  // Transport / proyecto
  | { type: 'setTempo'; tempo: number }
  | { type: 'setSwing'; swing: number }
  | { type: 'setTimeSig'; timeSig: TimeSig }
  | { type: 'setMeta'; patch: Partial<ProjectMeta> }
  // Canales
  | { type: 'addChannel'; channel: Channel; index?: number }
  | { type: 'removeChannel'; channelId: Id }
  | {
      type: 'restoreChannel';
      channel: Channel;
      index: number;
      notesByPattern: Record<Id, Note[]>;
    }
  | { type: 'patchChannel'; channelId: Id; patch: Partial<Omit<Channel, 'id'>> }
  | {
      type: 'setChannelParam';
      channelId: Id;
      key: string;
      value: number;
      /**
       * Solo lo usa el INVERSO: la clave NO existía en `params` y hay que
       * borrarla en vez de escribir un valor. Con `?? 0` el inverso
       * materializaba el default y apply+invert dejaba de ser identidad.
       */
      dropKey?: boolean;
    }
  | { type: 'moveChannel'; channelId: Id; toIndex: number }
  // Carpetas del rack: organización pura, no tocan el audio. `members` solo lo
  // usa el inverso de borrar una carpeta, para devolver a sus canales dentro.
  | { type: 'addChannelGroup'; group: ChannelGroup; index?: number; members?: Id[] }
  | { type: 'removeChannelGroup'; groupId: Id }
  | { type: 'patchChannelGroup'; groupId: Id; patch: Partial<Omit<ChannelGroup, 'id'>> }
  // Inserts propios del canal (Channel.fx)
  | {
      type: 'setChannelEffect';
      channelId: Id;
      slotIndex: number;
      slot: EffectSlot | null;
      /**
       * Solo lo usa el INVERSO: el canal no traía `fx` y, si al deshacer la
       * cadena queda entera a nulls, hay que quitarle el campo materializado
       * para devolverlo al estado legado.
       */
      dropFx?: boolean;
    }
  | {
      type: 'patchChannelEffect';
      channelId: Id;
      slotIndex: number;
      patch: Partial<Pick<EffectSlot, 'enabled' | 'mix' | 'sidechainSource' | 'midiSource'>>;
    }
  | {
      type: 'setChannelEffectParam';
      channelId: Id;
      slotIndex: number;
      key: string;
      value: number;
      /** Igual que en `setChannelParam`: el inverso borra si la clave no estaba. */
      dropKey?: boolean;
    }
  // Patrones
  | { type: 'addPattern'; pattern: Pattern; index?: number }
  | { type: 'removePattern'; patternId: Id }
  | { type: 'restorePattern'; pattern: Pattern; index: number; clips: Clip[] }
  | { type: 'patchPattern'; patternId: Id; patch: Partial<Omit<Pattern, 'id' | 'notes'>> }
  // Notas
  | { type: 'addNotes'; patternId: Id; channelId: Id; notes: Note[] }
  | { type: 'removeNotes'; patternId: Id; channelId: Id; noteIds: Id[] }
  /**
   * Devuelve notas a la posición que tenían. A diferencia de los `restore*` de
   * pools (donde el orden de las claves no importa), el orden de las notas SÍ: es lo
   * que desempata los eventos que comparten inicio al compilar y lo que sale al
   * serializar. Por eso el inverso de `removeNotes` no es un `addNotes` (que
   * empuja al final) sino esto, con el índice de cada nota.
   */
  | { type: 'restoreNotes'; patternId: Id; channelId: Id; notes: Note[]; at?: number[] }
  | { type: 'patchNotes'; patternId: Id; channelId: Id; patches: NotePatch[] }
  // Playlist
  | { type: 'addPlaylistTrack'; track: PlaylistTrack }
  | { type: 'removePlaylistTrack'; trackId: Id }
  | {
      type: 'restorePlaylistTrack';
      track: PlaylistTrack;
      clips: Clip[];
      /**
       * Solo lo usa el INVERSO de borrar la pista que leía el teleprompter: al
       * deshacer, la pista vuelve y el teleprompter vuelve a leerla.
       */
      prompter?: boolean;
    }
  | { type: 'patchPlaylistTrack'; trackId: Id; patch: Partial<Omit<PlaylistTrack, 'id'>> }
  | { type: 'addClips'; clips: Clip[] }
  | { type: 'removeClips'; clipIds: Id[] }
  | { type: 'restoreClips'; clips: Clip[] }
  | { type: 'patchClips'; patches: ClipPatch[] }
  // Arrangements
  | { type: 'addArrangement'; arrangement: Arrangement }
  | { type: 'removeArrangement'; arrangementId: Id }
  | {
      type: 'restoreArrangement';
      arrangement: Arrangement;
      index: number;
      tracks: PlaylistTrack[];
      clips: Clip[];
      /** Secciones que pertenecían al arrangement (si no, quedaban huérfanas). */
      sections: ArrangementSection[];
      /** Arrangement activo ANTES de borrar (si no, el undo no lo restauraba). */
      activeWas: Id;
      /** Pista del teleprompter, si era una de las que se fueron con el arrangement. */
      prompterTrackId?: Id;
    }
  | { type: 'patchArrangement'; arrangementId: Id; patch: Partial<Omit<Arrangement, 'id'>> }
  | { type: 'setActiveArrangement'; arrangementId: Id }
  // Layouts de ventanas guardados en el proyecto
  | {
      type: 'setLayout';
      name: string;
      windows: Record<string, LayoutWindow> | null;
      /**
       * Solo lo usa el INVERSO: el proyecto no traía `layouts` y, si al
       * deshacer el contenedor queda vacío, hay que quitarlo para que el
       * .orbit vuelva a ser el de antes (el campo es opcional).
       */
      dropContainer?: boolean;
    }
  // LFOs
  | { type: 'addLfos'; lfos: Lfo[] }
  | { type: 'removeLfos'; lfoIds: Id[] }
  | { type: 'restoreLfos'; lfos: Lfo[] }
  | { type: 'patchLfo'; lfoId: Id; patch: Partial<Omit<Lfo, 'id'>> }
  // Marcadores
  // Secciones del arreglo. Van en lote como los clips (no de una en una como
  // los marcadores): duplicar un drop toca la sección, sus clips y todo lo que
  // venía detrás, y eso tiene que ser UN paso de undo.
  | { type: 'addSections'; sections: ArrangementSection[] }
  | { type: 'removeSections'; sectionIds: Id[] }
  | { type: 'restoreSections'; sections: ArrangementSection[] }
  | { type: 'patchSections'; patches: SectionPatch[] }
  | { type: 'addMarker'; marker: Marker }
  | { type: 'removeMarker'; markerId: Id }
  | { type: 'patchMarker'; markerId: Id; patch: Partial<Omit<Marker, 'id'>> }
  // Mixer
  | {
      type: 'patchMixerTrack';
      trackIndex: number;
      patch: Partial<Omit<MixerTrack, 'id' | 'slots' | 'sends' | 'inputSlots'>>;
    }
  | { type: 'setEffect'; trackIndex: number; slotIndex: number; slot: EffectSlot | null }
  | {
      type: 'patchEffect';
      trackIndex: number;
      slotIndex: number;
      patch: Partial<Pick<EffectSlot, 'enabled' | 'mix' | 'sidechainSource' | 'midiSource'>>;
    }
  | {
      type: 'setEffectParam';
      trackIndex: number;
      slotIndex: number;
      key: string;
      value: number;
      /** Igual que en `setChannelParam`: el inverso borra si la clave no estaba. */
      dropKey?: boolean;
    }
  | {
      type: 'setSend';
      trackIndex: number;
      target: number;
      level: number | null;
      /**
       * Solo lo usa el INVERSO: restaura el envío entero (tap/part/invert/pan/
       * mute incluidos). Sin esto, deshacer un borrado recreaba el envío con
       * solo {target, level} y se perdía toda su forma.
       */
      send?: Send;
      /** Solo con `send`: su sitio en la lista. Sin él, al final. */
      at?: number;
    }
  /**
   * Cambia CÓMO es un envío (de dónde toma, qué parte lleva, polaridad, pan,
   * mute) sin tocar su nivel. Aparte de `setSend` porque ese usa `level: null`
   * para borrar el envío, y "quitarle el mute" no puede compartir camino con
   * "quítalo entero".
   */
  | {
      type: 'patchSend';
      trackIndex: number;
      target: number;
      patch: Partial<Omit<Send, 'target'>>;
    }
  | { type: 'setRoute'; trackIndex: number; routeTo: number | null }
  /*
   * Efectos de ENTRADA de una pista (v3.20, `MixerTrack.inputSlots`): lo que se
   * graba impreso. Misma forma que sus gemelos de inserts (`setEffect`,
   * `patchEffect`, `setEffectParam`) con `INPUT_SLOTS` huecos. Los `move*` pasan
   * un efecto de una cadena al primer hueco libre de la otra en UN paso de undo,
   * conservando su id (es el mismo efecto, cambiado de sitio).
   */
  | {
      type: 'setInputEffect';
      trackIndex: number;
      slotIndex: number;
      slot: EffectSlot | null;
      /**
       * Solo lo usa el INVERSO: la pista no traía `inputSlots` y, si al deshacer
       * la cadena queda entera a nulls, se le quita el campo (como `dropFx`).
       */
      dropInputs?: boolean;
    }
  | {
      type: 'patchInputEffect';
      trackIndex: number;
      slotIndex: number;
      patch: Partial<Pick<EffectSlot, 'enabled' | 'mix' | 'params' | 'midiSource'>>;
    }
  | {
      type: 'setInputEffectParam';
      trackIndex: number;
      slotIndex: number;
      key: string;
      value: number;
      /** Igual que en `setEffectParam`: el inverso borra si la clave no estaba. */
      dropKey?: boolean;
    }
  | { type: 'moveEffectToInput'; trackIndex: number; slotIndex: number }
  | { type: 'moveInputToEffect'; trackIndex: number; slotIndex: number }
  /*
   * Enrutado de entrada (v3.5): qué canal físico de la interfaz entra en qué
   * pista. Van de una en una y no en lote (como los marcadores, no como los
   * clips): una ruta se crea, se cambia o se quita a mano, nunca por barrido.
   */
  | { type: 'addInputRoute'; route: InputRoute; index?: number }
  | { type: 'removeInputRoute'; routeId: Id }
  | { type: 'patchInputRoute'; routeId: Id; patch: Partial<Omit<InputRoute, 'id'>> }
  // Samples
  | {
      type: 'registerSample';
      sample: SampleRef;
      /**
       * Solo lo usa el INVERSO de quitar un sample que tenía letra: la
       * transcripción es dependiente del sample (vive en su clave) y se va con
       * él, así que deshacer tiene que devolver los dos en el mismo paso.
       */
      transcript?: Transcript;
    }
  | { type: 'unregisterSample'; sampleId: Id }
  | { type: 'patchSample'; sampleId: Id; patch: Partial<Omit<SampleRef, 'id'>> }
  /*
   * Transcripciones (letra con tiempos, por sample) y la pista que lee el
   * teleprompter. `setTranscript` reemplaza la transcripción ENTERA y no por
   * parches: las ediciones de letra (reescribir una línea, mover un tramo)
   * cambian cuántas palabras hay y dónde, y un inverso por índice de palabra se
   * desalinearía en cuanto dos se crucen en la sala. `null` la quita.
   */
  | { type: 'setTranscript'; sampleId: Id; transcript: Transcript | null }
  | { type: 'setPrompterTrack'; trackId: Id | null }
  /*
   * Tonalidad del tema y afinación de voz (v3.19, «Afinar al tema»).
   * `setProjectKey` con `null` la quita. `setVocalTune` reemplaza la afinación
   * ENTERA de un clip (un re-análisis cambia cuántas notas hay); `patchTunedNote`
   * toca UNA nota —arrastrarla, dejarla sin corregir— y su inverso es otro
   * parche: con `mergeKey` = «tune:<clipId>:<noteId>» en el dispatch, un
   * arrastre entero es un solo paso de undo.
   */
  | { type: 'setProjectKey'; key: ProjectKey | null }
  | { type: 'setVocalTune'; clipId: Id; tune: VocalTune | null }
  | { type: 'patchTunedNote'; clipId: Id; noteId: Id; patch: Partial<Omit<TunedNote, 'id'>> }
  /*
   * Tomas impresas (v3.20). `setPrintedTake` registra (o quita, con `null`) la
   * toma cruda de un clip grabado con efectos de entrada; el grabador lo manda en
   * el mismo lote que el clip. `usePrintedTake` cambia qué toma suena: `raw` pone
   * la cruda y, si la pista del clip no tiene ya un Autotune en inserts, le copia
   * la cadena grabada a sus primeros huecos libres (para seguir oyéndola afinada,
   * ahora reproducida); `printed` vuelve a la impresa y no quita inserts.
   */
  | { type: 'setPrintedTake'; clipId: Id; take: PrintedTake | null }
  | { type: 'usePrintedTake'; clipId: Id; use: 'raw' | 'printed' }
  // Lote (un solo paso de undo)
  | { type: 'batch'; label?: string; commands: Command[] };

// ── Helpers ──────────────────────────────────────────────────────────────────

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`No existe: ${what}`);
  return value;
}

/** Rango numérico finito, con nombre. Para lo que llega por MCP o por disco. */
function assertRange(value: number, min: number, max: number, what: string): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${what} fuera de rango: ${String(value)} (${min}..${max})`);
  }
  return value;
}

/**
 * Índice de inserción en un orden.
 *
 * `splice(-1, 0, id)` inserta ANTES DEL ÚLTIMO, no al final, y hasta ahora tres
 * comandos lo aceptaban con semánticas distintas (los `add*` de grupo y ruta ya
 * trataban `<0` como «al final»). Un índice fraccionario se rechaza: `splice`
 * lo trunca y el resultado no es el que pidió nadie.
 */
function insertIndex(index: number | undefined, length: number, what: string): number {
  if (index === undefined) return length;
  if (!Number.isInteger(index)) {
    throw new Error(`${what}: el índice tiene que ser entero (${String(index)})`);
  }
  return index < 0 ? length : Math.min(index, length);
}

/**
 * Valida un índice de slot de efecto. Sin esto, un slotIndex fuera de rango o
 * fraccionario (p. ej. vía MCP) rompía la invariante de longitud fija del array
 * de slots (huecos, claves no-índice) y se PERSISTÍA en el .orbit.
 */
function slotIn(index: number, count: number, what: string): number {
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new Error(`Slot de ${what} fuera de rango: ${index} (0..${count - 1})`);
  }
  return index;
}

/** Misma guarda para rutas, envíos e inversos, antes de cualquier mutación. */
function assertMixerConnection(project: Project, from: number, to: number): void {
  if (!Number.isInteger(to) || to < 0 || to >= project.mixer.length) {
    throw new Error(`Ruta fuera de rango: ${String(to)} (0..${project.mixer.length - 1})`);
  }
  // También cuentan los envíos silenciados o a nivel cero: el compilador los
  // incluye en la topología, y reactivarlos no debe descubrir un ciclo oculto.
  if (wouldLoop(project.mixer, from, to)) {
    throw new Error(
      `Enrutar la pista ${from} a la ${to} cerraría un ciclo ` +
        `(la señal de ${to} ya vuelve a ${from}): dejaría la mezcla ` +
        'en silencio. Se mantiene la conexión anterior.',
    );
  }
}

/**
 * El inverso de un lote de parches se guarda por ENTIDAD y POR CLAVE.
 *
 * Un lote puede traer el mismo id dos veces (arrastrar dos notas superpuestas, un
 * comando armado a mano, un parche que se fusiona con otro). La última mutación gana,
 * que es lo correcto, pero el inverso tiene que devolver los valores de ANTES de la
 * primera vez que se vio cada uno: si se apila, queda el valor que había entre medias y
 * al deshacer sigue habiendo un cambio musical puesto después de Ctrl+Z (medido en la
 * tarjeta 004: nota en key 60, parches [{key 61}, {key 62}], y al deshacer se quedaba en
 * key 61).
 *
 * Y por CLAVE, no solo por id: si el segundo parche del mismo id toca OTRO campo, ese
 * campo también necesita su valor viejo (nota key 60/velocity 1, parches [{key 61},
 * {velocity 0.2}]: guardando solo las claves del primero, el undo dejaba velocity 0.2).
 *
 * Se podría rechazar los ids repetidos, pero eso rompe los lotes legítimos que tocan
 * dos veces la misma entidad. Aquí se mantiene la última escritura y el inverso conserva
 * el PRIMER valor viejo de cada clave, que es el único que devuelve al estado anterior.
 *
 * @param vistos qué claves se han guardado ya, por id (el `Map` se crea si no existe).
 */
function anotarInverso<T extends { id: string }>(
  inverses: T[],
  vistos: Map<string, Set<string>>,
  id: string,
  patch: object,
  target: object,
): void {
  const viejo = pickOld(target, patch as Partial<Record<string, unknown>>);
  let claves = vistos.get(id);
  if (claves === undefined) {
    claves = new Set<string>();
    vistos.set(id, claves);
  }
  const nuevo: Record<string, unknown> = {};
  for (const [clave, valor] of Object.entries(viejo)) {
    if (claves.has(clave)) continue;
    claves.add(clave);
    nuevo[clave] = valor;
  }
  if (Object.keys(nuevo).length === 0) return;
  inverses.push({ id, ...nuevo } as T);
}

/**
 * Un alta con un id que ya vive en el pool se RECHAZA, antes de mutar nada.
 *
 * Por qué rechazar y no "reemplazar": el alta repetida no perdía solo su propia
 * entidad, sino la que ya estaba. El orden de ids se duplicaba y el inverso del
 * alta (un `remove*`) se llevaba por delante a la ORIGINAL: al deshacer, la entidad
 * preexistente desaparecía y el resto del proyecto se quedaba con referencias
 * rotas. Medido en la tarjeta 003 con una entrada de audio: `inputRoutes` vacío y
 * `inputRouteOrder` con un id huérfano.
 *
 * Se comprueba ANTES de escribir (los `add*` que traen una lista recorren dos
 * veces: primero se juzga que no hay ningún id repetido —ni contra el pool ni
 * dentro de la propia lista— y después se escribe), de modo que un lote con ids
 * repetidos tampoco deja el proyecto a medias.
 */
function assertIdNuevo(yaExiste: boolean, que: string, id: string): void {
  if (yaExiste) throw new Error(`Ya existe: ${que} ${id}`);
}

/** Todos los ids de un alta en lista deben ser nuevos: ni del pool, ni entre ellos. */
function assertIdsNuevos<T extends { id: string }>(
  pool: Record<string, unknown>,
  items: readonly T[],
  que: string,
): void {
  const vistos = new Set<string>();
  for (const item of items) {
    assertIdNuevo(pool[item.id] !== undefined || vistos.has(item.id), que, item.id);
    vistos.add(item.id);
  }
}

/**
 * MARCA DE BORRADO, explicita y serializable.
 *
 * El problema: un patch puede quitar un campo opcional (`groupId`, `busTrack`,
 * `kind` de una seccion...), y su inverso lo escribia como `undefined`.
 * Localmente eso funciona, pero el comando de la sala **se serializa** y
 * `JSON.stringify` borra toda clave que vale `undefined`: el peer recibia
 * `{ patch: {} }`, no deshacia nada y se quedaba con el campo puesto mientras el
 * que deshacia se lo quitaba. El undo compartido divergia segun el cliente.
 *
 * Antes lo tapaba `neutralizeGroupPatch`, que reponia un valor neutro (0, false)
 * para tres campos de las carpetas: cubria solo carpetas, y ademas no era el
 * estado real - lo que habia antes de "darle un bus" es que NO habia bus.
 *
 * Ahora el inverso dice explicitamente "borra esta clave" con esta marca, y un
 * solo sitio (`applyPatch`) la cumple para TODAS las familias de patch.
 */

/** Aplica un patch a una entidad: la marca borra, el resto escribe. */
function applyPatch<T extends object>(target: T, patch: Partial<T>): void {
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    // La marca borra la clave. Y `undefined` también la quita: es lo que usa el
    // motor para dejar un opcional vacío (`patchChannel` con `sampleId: undefined`
    // saca la muestra del canal) y no es "escribir un undefined".
    //
    // Lo que NO puede pasar es vaciar un OBLIGATORIO, y eso no se arregla aquí sino
    // en la puerta: `commandProblem` rechaza `undefined` y la marca sobre un campo
    // obligatorio (ver `entityProblem`), así que lo que llega a esta función ya ha
    // sido juzgado.
    if (esUnset(value) || value === undefined) delete (target as Record<string, unknown>)[key];
    else (target as Record<string, unknown>)[key] = value;
  }
}

function pickOld<T extends object>(target: T, patch: Partial<T>): Partial<T> {
  const old: Record<string, unknown> = {};
  const actual = target as Record<string, unknown>;
  for (const k of Object.keys(patch)) {
    // Un valor ausente o `undefined` es lo mismo que no tener el campo, y por eso
    // el inverso lleva la marca de borrado y no un `undefined` que el JSON tira.
    const valor = actual[k];
    old[k] = valor === undefined ? UNSET : valor;
  }
  return old as Partial<T>;
}

/**
 * Array de inserts del canal, creándolo si el proyecto viene de antes de la
 * v1.1. Se materializa solo cuando alguien va a escribir en él: un canal sin
 * efectos sigue guardándose sin el campo.
 */
function channelFx(channel: Channel): (EffectSlot | null)[] {
  if (!channel.fx || channel.fx.length !== CHANNEL_SLOTS) {
    const slots: (EffectSlot | null)[] = Array.from({ length: CHANNEL_SLOTS }, () => null);
    if (channel.fx) {
      for (let i = 0; i < Math.min(channel.fx.length, CHANNEL_SLOTS); i++) {
        slots[i] = channel.fx[i] ?? null;
      }
    }
    channel.fx = slots;
  }
  return channel.fx;
}

/**
 * La transcripción dice de qué sample es, y tiene que coincidir con la clave en
 * la que se guarda: si no, la poda del formato y el teleprompter (que buscan por
 * clave) y quien lea `transcript.sampleId` hablarían de samples distintos.
 */
function assertTranscriptDe(transcript: Transcript, sampleId: Id): void {
  if (transcript.sampleId !== sampleId) {
    throw new Error(
      `La transcripción es del sample ${transcript.sampleId}, no del ${sampleId}`,
    );
  }
}

/**
 * Pool de transcripciones, creándolo (sin prototipo) si el proyecto se armó a
 * mano sin él. Los que pasan por `createEmptyProject` o `parseProject` ya lo
 * traen; esto es para que un proyecto de test o de una versión intermedia no
 * reviente con un TypeError sin nombre al primer `setTranscript`.
 */
function transcriptsOf(project: Project): Project['transcripts'] {
  return (project.transcripts ??= nullPool());
}

/** Pool de afinaciones, creándolo (sin prototipo) si el proyecto no lo trae. */
function vocalTunesOf(project: Project): Record<Id, VocalTune> {
  return (project.vocalTunes ??= nullPool());
}

/**
 * Saca del pool las afinaciones de estos clips: la afinación es del clip (vive
 * en su clave) y sin él no hay nada que pintar ni re-sintetizar —quedaba
 * huérfana hasta reabrir el proyecto—. La usan TODOS los comandos que borran
 * clips de audio (`removeClips`, `removePlaylistTrack`, `removeArrangement`),
 * y `withRestoredTunes` las devuelve en el mismo paso de undo.
 */
function takeClipTunes(project: Project, clipIds: Iterable<Id>): VocalTune[] {
  const pool = project.vocalTunes;
  if (!pool) return [];
  const tunes: VocalTune[] = [];
  for (const id of clipIds) {
    const tune = pool[id];
    if (tune !== undefined) {
      tunes.push(tune);
      delete pool[id];
    }
  }
  if (Object.keys(pool).length === 0) delete project.vocalTunes;
  return tunes;
}

/** Pool de tomas impresas, creándolo (sin prototipo) si el proyecto no lo trae. */
function printedTakesOf(project: Project): Record<Id, PrintedTake> {
  return (project.printedTakes ??= nullPool());
}

/**
 * Lo mismo que `takeClipTunes` para las tomas impresas: la toma es del clip (vive
 * en su clave) y sin él no hay nada que conmutar. Se va con el clip y el inverso
 * la devuelve en el mismo paso de undo.
 */
function takeClipPrints(project: Project, clipIds: Iterable<Id>): PrintedTake[] {
  const pool = project.printedTakes;
  if (!pool) return [];
  const takes: PrintedTake[] = [];
  for (const id of clipIds) {
    const take = pool[id];
    if (take !== undefined) {
      takes.push(take);
      delete pool[id];
    }
  }
  if (Object.keys(pool).length === 0) delete project.printedTakes;
  return takes;
}

/**
 * El inverso de un borrado de clips con lo que dependía de ellos: primero lo que
 * devuelve los clips, después cada `setVocalTune` y cada `setPrintedTake` (los dos
 * exigen su clip). Sin dependientes, el inverso de siempre, byte a byte.
 */
function withRestoredTunes(
  inverse: Command,
  tunes: VocalTune[],
  label: string,
  takes: PrintedTake[] = [],
): Command {
  if (tunes.length === 0 && takes.length === 0) return inverse;
  return {
    type: 'batch',
    label,
    commands: [
      inverse,
      ...tunes.map((tune): Command => ({ type: 'setVocalTune', clipId: tune.clipId, tune })),
      ...takes.map((take): Command => ({ type: 'setPrintedTake', clipId: take.clipId, take })),
    ],
  };
}

/**
 * Los `setEffect` que devuelven a los inserts de la pista de un clip la cadena
 * con la que se grabó su toma impresa (`usePrintedTake` con `raw`).
 *
 * - Pista del clip = la pista de mixer de su carril de playlist. Si el carril va
 *   al Master (o no tiene pista) no se copia nada: un Autotune en el Master
 *   afinaría el beat entero, no la voz.
 * - Si los inserts ya tienen un Autotune, nada: la voz cruda ya suena afinada.
 * - Ids DETERMINISTAS (`<id del slot>@<id del clip>`), no `newId()`: este comando
 *   se reproduce en cada cliente de la sala y en cada redo, y un id aleatorio
 *   haría que cada uno tuviera un efecto distinto. Si esa copia ya está en la
 *   pista (se volvió a la cruda otra vez), no se duplica; si el id está en OTRA
 *   pista (el carril cambió de pista), se le añade un sufijo.
 * - Los que no caben (inserts llenos) se quedan fuera, en orden.
 */
function chainToInserts(project: Project, clip: Clip, take: PrintedTake): Command[] {
  const lane = project.playlistTracks[clip.playlistTrackId];
  const trackIndex = lane?.mixerTrack ?? 0;
  if (!Number.isInteger(trackIndex) || trackIndex <= 0) return [];
  const track = project.mixer[trackIndex];
  if (!track) return [];
  if (track.slots.some((s) => s?.kind === 'autotune')) return [];
  const inTrack = new Set(trackEffects(track).map((e) => e.slot.id));
  const anywhere = new Set(project.mixer.flatMap((t) => trackEffects(t).map((e) => e.slot.id)));
  const taken = track.slots.map((s) => s !== null);
  const out: Command[] = [];
  for (const slot of take.chain) {
    const base = `${slot.id}@${clip.id}`;
    if (inTrack.has(base)) continue;
    let id = base;
    for (let n = 2; anywhere.has(id); n++) id = `${base}#${n}`;
    const at = taken.indexOf(false);
    if (at < 0) break;
    taken[at] = true;
    anywhere.add(id);
    out.push({
      type: 'setEffect',
      trackIndex,
      slotIndex: at,
      slot: { ...slot, id, params: { ...slot.params } },
    });
  }
  return out;
}

// ── applyCommand ─────────────────────────────────────────────────────────────

export function applyCommand(project: Project, cmd: Command): Command {
  // Antes de mutar NADA, y por este orden: primero la FORMA (¿esto es siquiera
  // un comando del bus?) y después los ids. Un tipo desconocido o un `commands:
  // null` llegaban hasta el switch y devolvían `undefined` —el que espera un
  // inverso se comía un `undefined` sin saber de dónde— o reventaban al
  // reproducir el lote. Ver `model/command-schema.ts` (BUG 018).
  const problema = commandProblem(cmd);
  if (problema !== null) {
    throw new Error(`Comando inválido: ${problema}`);
  }
  // Antes de mutar NADA: un id reservado (una clave heredada) en cualquier
  // campo de id se rechaza con su nombre, así que el proyecto y el historial
  // quedan intactos y el prototipo global no se toca (ver `model/entity-id.ts`:
  // el pool sin prototipo es la segunda barrera, esta es la que lo dice).
  assertNoReservedIds(cmd, cmd.type);
  return applyValidated(project, cmd);
}

/**
 * El despacho de verdad, SIN validar: solo para un comando que ya pasó la
 * puerta de `applyCommand`. La validación del lote baja en cascada por todos
 * sus hijos (`commandProblem` y `assertNoReservedIds` recorren el árbol
 * entero), así que el `batch` despacha sus hijos por aquí. Antes cada hijo se
 * volvía a validar —y en un lote anidado a profundidad d, cada hoja d+1 veces—:
 * unos 10 de los 37 ms de un lote de 64×256 parches (auditoría 2026-12-17,
 * 01-H8).
 */
function applyValidated(project: Project, cmd: Command): Command {
  switch (cmd.type) {
    // Transport / proyecto
    case 'setTempo': {
      const tempo = assertRange(cmd.tempo, TEMPO_MIN, TEMPO_MAX, 'Tempo');
      const inverse: Command = { type: 'setTempo', tempo: project.tempo };
      project.tempo = tempo;
      return inverse;
    }
    case 'setSwing': {
      const swing = assertRange(cmd.swing, 0, 1, 'Swing');
      const inverse: Command = { type: 'setSwing', swing: project.swing };
      project.swing = swing;
      return inverse;
    }
    case 'setTimeSig': {
      const { num, den } = cmd.timeSig;
      if (!Number.isInteger(num) || num < 1 || num > 32) {
        throw new Error(`Compás fuera de rango: ${String(num)} (1..32)`);
      }
      if (!Number.isInteger(den) || den < 1 || den > 32) {
        throw new Error(`Figura del compás fuera de rango: ${String(den)} (1..32)`);
      }
      const inverse: Command = { type: 'setTimeSig', timeSig: { ...project.timeSig } };
      project.timeSig = { ...cmd.timeSig };
      return inverse;
    }
    case 'setMeta': {
      const inverse: Command = { type: 'setMeta', patch: pickOld(project.meta, cmd.patch) };
      Object.assign(project.meta, cmd.patch);
      return inverse;
    }

    // Canales
    case 'addChannel': {
      // Un add con un id que ya vive en el pool duplicaba el id en el orden y su
      // inverso (removeChannel) se llevaba por delante a la entidad original.
      // Se rechaza, como setRoute con los ciclos: el comando es inválido y el
      // estado anterior queda intacto.
      if (project.channels[cmd.channel.id]) {
        throw new Error(`Ya existe: canal ${cmd.channel.id}`);
      }
      project.channels[cmd.channel.id] = cmd.channel;
      const index = insertIndex(cmd.index, project.channelOrder.length, 'addChannel');
      project.channelOrder.splice(index, 0, cmd.channel.id);
      return { type: 'removeChannel', channelId: cmd.channel.id };
    }
    case 'removeChannel': {
      const channel = must(project.channels[cmd.channelId], `canal ${cmd.channelId}`);
      const index = project.channelOrder.indexOf(cmd.channelId);
      const notesByPattern: Record<Id, Note[]> = {};
      for (const pid of project.patternOrder) {
        const pat = project.patterns[pid];
        const notes = pat?.notes[cmd.channelId];
        if (pat && notes && notes.length > 0) {
          notesByPattern[pid] = notes;
          delete pat.notes[cmd.channelId];
        }
      }
      delete project.channels[cmd.channelId];
      // Guardia: si el canal está en el pool pero NO en channelOrder (estado
      // inconsistente por un merge de colaboración), indexOf da -1 y splice(-1,1)
      // expulsaría al ÚLTIMO canal del orden.
      if (index >= 0) project.channelOrder.splice(index, 1);
      return { type: 'restoreChannel', channel, index, notesByPattern };
    }
    case 'restoreChannel': {
      assertIdNuevo(project.channels[cmd.channel.id] !== undefined, 'canal', cmd.channel.id);
      project.channels[cmd.channel.id] = cmd.channel;
      // index < 0 = el canal no estaba en el orden al borrarlo: se reengancha al
      // final en vez de en una posición negativa (que insertaría antes del último).
      if (cmd.index >= 0) project.channelOrder.splice(cmd.index, 0, cmd.channel.id);
      else project.channelOrder.push(cmd.channel.id);
      for (const [pid, notes] of Object.entries(cmd.notesByPattern)) {
        const pat = project.patterns[pid];
        if (pat) pat.notes[cmd.channel.id] = notes;
      }
      return { type: 'removeChannel', channelId: cmd.channel.id };
    }
    case 'addChannelGroup': {
      // Mismo caso que addChannel: con el id repetido, el orden se duplicaba y
      // el inverso borraba la carpeta preexistente.
      if (project.channelGroups[cmd.group.id]) {
        throw new Error(`Ya existe: carpeta ${cmd.group.id}`);
      }
      const at = cmd.index !== undefined && cmd.index >= 0 ? Math.min(cmd.index, project.channelGroupOrder.length) : project.channelGroupOrder.length;
      project.channelGroups[cmd.group.id] = { ...cmd.group };
      project.channelGroupOrder.splice(at, 0, cmd.group.id);
      // Al deshacer un borrado, los canales vuelven a su carpeta. Un canal que
      // YA estaba en otra carpeta se rechaza: el inverso solo borra el
      // `groupId`, así que deshacer dejaba al canal suelto y no en su carpeta
      // original. El único llamante del repo es el inverso de
      // `removeChannelGroup`, que llega con los canales ya desagrupados.
      for (const id of cmd.members ?? []) {
        const ch = project.channels[id];
        if (!ch) continue;
        if (ch.groupId !== undefined && ch.groupId !== cmd.group.id) {
          throw new Error(`El canal ${id} ya está en la carpeta ${ch.groupId}`);
        }
        ch.groupId = cmd.group.id;
      }
      return { type: 'removeChannelGroup', groupId: cmd.group.id };
    }
    case 'removeChannelGroup': {
      const group = must(project.channelGroups[cmd.groupId], `carpeta ${cmd.groupId}`);
      const index = project.channelGroupOrder.indexOf(cmd.groupId);
      // Borrar la carpeta NO borra sus canales: se quedan sueltos.
      const members = project.channelOrder.filter(
        (id) => project.channels[id]?.groupId === cmd.groupId,
      );
      for (const id of members) delete project.channels[id]!.groupId;
      delete project.channelGroups[cmd.groupId];
      if (index >= 0) project.channelGroupOrder.splice(index, 1);
      return { type: 'addChannelGroup', group, index, members };
    }
    case 'patchChannelGroup': {
      const group = must(project.channelGroups[cmd.groupId], `carpeta ${cmd.groupId}`);
      const inverse: Command = {
        type: 'patchChannelGroup',
        groupId: cmd.groupId,
        patch: pickOld(group, cmd.patch),
      };
      applyPatch(group, cmd.patch);
      return inverse;
    }
    case 'patchChannel': {
      const channel = must(project.channels[cmd.channelId], `canal ${cmd.channelId}`);
      if (cmd.patch.fx !== undefined && cmd.patch.fx.length !== CHANNEL_SLOTS) {
        throw new Error(
          `La cadena de inserts de un canal tiene ${CHANNEL_SLOTS} huecos, no ${cmd.patch.fx.length}`,
        );
      }
      const inverse: Command = {
        type: 'patchChannel',
        channelId: cmd.channelId,
        patch: pickOld(channel, cmd.patch),
      };
      applyPatch(channel, cmd.patch);
      return inverse;
    }
    case 'setChannelParam': {
      const channel = must(project.channels[cmd.channelId], `canal ${cmd.channelId}`);
      const params = channel.params;
      const had = Object.hasOwn(params, cmd.key);
      const inverse: Command = {
        type: 'setChannelParam',
        channelId: cmd.channelId,
        key: cmd.key,
        value: had ? params[cmd.key]! : 0,
        // Sin clave, el inverso deja de escribir un 0 fantasma: la borra.
        ...(had ? null : { dropKey: true }),
      };
      if (cmd.dropKey) delete params[cmd.key];
      else params[cmd.key] = cmd.value;
      return inverse;
    }
    case 'moveChannel': {
      const from = project.channelOrder.indexOf(cmd.channelId);
      if (from < 0) throw new Error(`No existe: canal ${cmd.channelId}`);
      if (!Number.isInteger(cmd.toIndex)) {
        throw new Error(`moveChannel: el índice tiene que ser entero (${String(cmd.toIndex)})`);
      }
      // El destino se mide sobre el orden SIN el canal (por eso -1 es el final).
      const target = cmd.toIndex < 0
        ? project.channelOrder.length - 1
        : Math.min(cmd.toIndex, project.channelOrder.length - 1);
      project.channelOrder.splice(from, 1);
      project.channelOrder.splice(target, 0, cmd.channelId);
      return { type: 'moveChannel', channelId: cmd.channelId, toIndex: from };
    }

    // Inserts propios del canal
    case 'setChannelEffect': {
      const channel = must(project.channels[cmd.channelId], `canal ${cmd.channelId}`);
      const slotIndex = slotIn(cmd.slotIndex, CHANNEL_SLOTS, 'canal');
      const hadFx = channel.fx !== undefined;
      const old = channel.fx?.[slotIndex] ?? null;
      if (cmd.dropFx) {
        // Inverso de un primer efecto sobre un canal legado: si al deshacer la
        // cadena entera queda a nulls se quita el campo, para que el canal
        // vuelva a estar SIN `fx` (materializarlo rompía la identidad: el
        // .orbit ganaba un array de nulls que antes no tenía).
        if (channel.fx) {
          channel.fx[slotIndex] = null;
          if (channel.fx.every((s) => s === null)) delete channel.fx;
        }
      } else {
        channelFx(channel)[slotIndex] = cmd.slot;
      }
      return {
        type: 'setChannelEffect',
        channelId: cmd.channelId,
        slotIndex,
        slot: old,
        ...(hadFx ? null : { dropFx: true }),
      };
    }
    case 'patchChannelEffect': {
      const channel = must(project.channels[cmd.channelId], `canal ${cmd.channelId}`);
      // Acceso directo (sin `channelFx`): si el slot no existe, el must lanza
      // ANTES de materializar el array, que es lo que dejaba `fx` colado en un
      // canal legado aunque el comando fallara.
      const slot = must(
        channel.fx?.[cmd.slotIndex] ?? undefined,
        `slot ${cmd.slotIndex} del canal ${cmd.channelId}`,
      );
      const inverse: Command = {
        type: 'patchChannelEffect',
        channelId: cmd.channelId,
        slotIndex: cmd.slotIndex,
        patch: pickOld(slot, cmd.patch),
      };
      applyPatch(slot, cmd.patch);
      return inverse;
    }
    case 'setChannelEffectParam': {
      const channel = must(project.channels[cmd.channelId], `canal ${cmd.channelId}`);
      const slot = must(
        channel.fx?.[cmd.slotIndex] ?? undefined,
        `slot ${cmd.slotIndex} del canal ${cmd.channelId}`,
      );
      const params = slot.params;
      const had = Object.hasOwn(params, cmd.key);
      const inverse: Command = {
        type: 'setChannelEffectParam',
        channelId: cmd.channelId,
        slotIndex: cmd.slotIndex,
        key: cmd.key,
        value: had ? params[cmd.key]! : 0,
        ...(had ? null : { dropKey: true }),
      };
      if (cmd.dropKey) delete params[cmd.key];
      else params[cmd.key] = cmd.value;
      return inverse;
    }

    // Patrones
    case 'addPattern': {
      // Mismo caso que addChannel: con el id repetido, el orden se duplicaba y
      // el inverso borraba el patrón preexistente.
      if (project.patterns[cmd.pattern.id]) {
        throw new Error(`Ya existe: patrón ${cmd.pattern.id}`);
      }
      project.patterns[cmd.pattern.id] = cmd.pattern;
      const index = insertIndex(cmd.index, project.patternOrder.length, 'addPattern');
      project.patternOrder.splice(index, 0, cmd.pattern.id);
      return { type: 'removePattern', patternId: cmd.pattern.id };
    }
    case 'removePattern': {
      // Igual que con los arrangements: siempre queda uno. Sin patrones el
      // rack, el modo PAT y la grabación en vivo se quedan sin destino.
      if (project.patternOrder.length <= 1) {
        throw new Error(tr('No se puede borrar el último patrón', "Can't delete the last pattern"));
      }
      const pattern = must(project.patterns[cmd.patternId], `patrón ${cmd.patternId}`);
      const index = project.patternOrder.indexOf(cmd.patternId);
      const clips = Object.values(project.clips).filter((c) => c.patternId === cmd.patternId);
      for (const c of clips) delete project.clips[c.id];
      delete project.patterns[cmd.patternId];
      // Guardia: si el patrón está en el pool pero NO en patternOrder (merge de
      // colaboración), indexOf da -1 y splice(-1,1) expulsaría al ÚLTIMO del
      // orden. Misma que removeChannel.
      if (index >= 0) project.patternOrder.splice(index, 1);
      return { type: 'restorePattern', pattern, index, clips };
    }
    case 'restorePattern': {
      assertIdNuevo(project.patterns[cmd.pattern.id] !== undefined, 'patrón', cmd.pattern.id);
      assertIdsNuevos(project.clips, cmd.clips, 'clip');
      project.patterns[cmd.pattern.id] = cmd.pattern;
      // index < 0 = no estaba en el orden al borrarlo: se reengancha al final.
      if (cmd.index >= 0) project.patternOrder.splice(cmd.index, 0, cmd.pattern.id);
      else project.patternOrder.push(cmd.pattern.id);
      for (const c of cmd.clips) project.clips[c.id] = c;
      return { type: 'removePattern', patternId: cmd.pattern.id };
    }
    case 'patchPattern': {
      const pattern = must(project.patterns[cmd.patternId], `patrón ${cmd.patternId}`);
      const inverse: Command = {
        type: 'patchPattern',
        patternId: cmd.patternId,
        patch: pickOld(pattern, cmd.patch),
      };
      applyPatch(pattern, cmd.patch);
      return inverse;
    }

    // Notas
    case 'addNotes': {
      const pattern = must(project.patterns[cmd.patternId], `patrón ${cmd.patternId}`);
      // Una nota repetida se cuela en la lista y su inverso (removeNotes, que
      // borra POR id) se lleva por delante la original. Se juzga antes de tocar
      // la lista, y se juzga también la lista que trae el comando.
      const previas = pattern.notes[cmd.channelId] ?? [];
      assertIdsNuevos(
        Object.fromEntries(previas.map((n) => [n.id, n])),
        cmd.notes,
        'nota',
      );
      const list = (pattern.notes[cmd.channelId] ??= []);
      list.push(...cmd.notes);
      return {
        type: 'removeNotes',
        patternId: cmd.patternId,
        channelId: cmd.channelId,
        noteIds: cmd.notes.map((n) => n.id),
      };
    }
    case 'removeNotes': {
      const pattern = must(project.patterns[cmd.patternId], `patrón ${cmd.patternId}`);
      const list = pattern.notes[cmd.channelId] ?? [];
      const ids = new Set(cmd.noteIds);
      const removed = list.filter((n) => ids.has(n.id));
      // Dónde estaba cada una, en la lista de ORIGEN. El orden de las notas no es
      // cosmético: desempata los eventos que comparten inicio al compilar y sale al
      // serializar, así que un `addNotes` que empuja al final dejaba el patrón en otro
      // orden al deshacer (medido: [a,b,c], borrar b y deshacer daba [a,c,b]).
      const at = removed.map((n) => list.indexOf(n));
      const remaining = list.filter((n) => !ids.has(n.id));
      // Invariante: sin notas = sin clave (mantiene identidad de undo y CRDT limpio).
      if (remaining.length === 0) delete pattern.notes[cmd.channelId];
      else pattern.notes[cmd.channelId] = remaining;
      return {
        type: 'restoreNotes',
        patternId: cmd.patternId,
        channelId: cmd.channelId,
        notes: removed,
        at,
      };
    }
    case 'restoreNotes': {
      const pattern = must(project.patterns[cmd.patternId], `patrón ${cmd.patternId}`);
      // Una lista VACÍA no crea la clave: `removeNotes` de un id que no existe (o con
      // lista vacía) devuelve un inverso con cero notas, y deshacerlo se llevaba por
      // delante `notes[channelId] ??= []`, dejando una clave `[]` que antes NO existía
      // (medido por SOLEANO: cambiaba el proyecto inicial al deshacer, y el proyecto
      // serializado). Aquí no se toca nada, que es lo que corresponde.
      if (cmd.notes.length === 0) {
        return {
          type: 'removeNotes',
          patternId: cmd.patternId,
          channelId: cmd.channelId,
          noteIds: [],
        };
      }
      const list = (pattern.notes[cmd.channelId] ??= []);
      // Con las posiciones, cada nota vuelve a SU sitio. Se insertan en el MISMO orden en
      // que estaban (de delante hacia atrás, que es como las da `removed`): al llegar
      // a la nota n ya están puestas todas las anteriores que también faltaban, así que
      // su índice original sigue siendo el sitio correcto. Al revés se descentraba
      // todo (medido: quitar [b,c] de [a,b,c,d] y deshacer daba [a,b,d,c]).
      for (const [i, nota] of cmd.notes.entries()) {
        const indice = Math.max(0, Math.min(cmd.at?.[i] ?? list.length, list.length));
        list.splice(indice, 0, nota);
      }
      return {
        type: 'removeNotes',
        patternId: cmd.patternId,
        channelId: cmd.channelId,
        noteIds: cmd.notes.map((n) => n.id),
      };
    }
    case 'patchNotes': {
      const pattern = must(project.patterns[cmd.patternId], `patrón ${cmd.patternId}`);
      const list = pattern.notes[cmd.channelId] ?? [];
      const byId = new Map(list.map((n) => [n.id, n]));
      const inversePatches: NotePatch[] = [];
      const vistos = new Map<string, Set<string>>();
      const NOTE_FIELDS = new Set(['id', 'start', 'duration', 'key', 'velocity', 'pan', 'slide']);
      for (const patch of cmd.patches) {
        // Un campo que la nota no tiene (`bend` era el fantasma que se colaba)
        // se escribiría en el modelo y viajaría en el .orbit sin que nadie lo
        // leyera. Se rechaza con su nombre en vez de aceptar basura.
        for (const key of Object.keys(patch)) {
          if (!NOTE_FIELDS.has(key)) throw new Error(`Nota sin campo "${key}"`);
        }
        const note = byId.get(patch.id);
        if (!note) continue;
        anotarInverso<NotePatch>(inversePatches, vistos, patch.id, patch, note);
        applyPatch(note, patch);
      }
      return {
        type: 'patchNotes',
        patternId: cmd.patternId,
        channelId: cmd.channelId,
        patches: inversePatches,
      };
    }

    // Playlist
    case 'addPlaylistTrack': {
      assertIdNuevo(project.playlistTracks[cmd.track.id] !== undefined, 'pista', cmd.track.id);
      project.playlistTracks[cmd.track.id] = cmd.track;
      return { type: 'removePlaylistTrack', trackId: cmd.track.id };
    }
    case 'removePlaylistTrack': {
      const track = must(project.playlistTracks[cmd.trackId], `pista ${cmd.trackId}`);
      const clips = Object.values(project.clips).filter(
        (c) => c.playlistTrackId === cmd.trackId,
      );
      for (const c of clips) delete project.clips[c.id];
      delete project.playlistTracks[cmd.trackId];
      // El teleprompter no puede quedarse leyendo una pista que no existe: se
      // suelta aquí, y el inverso lo recuerda para que deshacer lo enganche otra vez.
      const prompter = project.prompterTrackId === cmd.trackId;
      if (prompter) delete project.prompterTrackId;
      // Borrar la pista Voz se lleva sus tomas y, con ellas, sus afinaciones y
      // sus tomas impresas.
      const tunes = takeClipTunes(project, clips.map((c) => c.id));
      const takes = takeClipPrints(project, clips.map((c) => c.id));
      return withRestoredTunes(
        { type: 'restorePlaylistTrack', track, clips, ...(prompter ? { prompter } : null) },
        tunes,
        'Restaurar pista',
        takes,
      );
    }
    case 'restorePlaylistTrack': {
      assertIdNuevo(project.playlistTracks[cmd.track.id] !== undefined, 'pista', cmd.track.id);
      assertIdsNuevos(project.clips, cmd.clips, 'clip');
      project.playlistTracks[cmd.track.id] = cmd.track;
      for (const c of cmd.clips) project.clips[c.id] = c;
      if (cmd.prompter === true) project.prompterTrackId = cmd.track.id;
      return { type: 'removePlaylistTrack', trackId: cmd.track.id };
    }
    case 'patchPlaylistTrack': {
      const track = must(project.playlistTracks[cmd.trackId], `pista ${cmd.trackId}`);
      const inverse: Command = {
        type: 'patchPlaylistTrack',
        trackId: cmd.trackId,
        patch: pickOld(track, cmd.patch),
      };
      applyPatch(track, cmd.patch);
      return inverse;
    }
    case 'addClips': {
      assertIdsNuevos(project.clips, cmd.clips, 'clip');
      for (const clip of cmd.clips) project.clips[clip.id] = clip;
      return { type: 'removeClips', clipIds: cmd.clips.map((c) => c.id) };
    }
    case 'removeClips': {
      const removed: Clip[] = [];
      for (const id of cmd.clipIds) {
        const clip = project.clips[id];
        if (clip) {
          removed.push(clip);
          delete project.clips[id];
        }
      }
      // La afinación y la toma impresa se van con su clip y vuelven en el MISMO
      // paso de undo.
      const tunes = takeClipTunes(project, removed.map((c) => c.id));
      const takes = takeClipPrints(project, removed.map((c) => c.id));
      return withRestoredTunes({ type: 'restoreClips', clips: removed }, tunes, 'Restaurar clips', takes);
    }
    case 'restoreClips': {
      assertIdsNuevos(project.clips, cmd.clips, 'clip');
      for (const clip of cmd.clips) project.clips[clip.id] = clip;
      return { type: 'removeClips', clipIds: cmd.clips.map((c) => c.id) };
    }
    case 'patchClips': {
      const inversePatches: ClipPatch[] = [];
      const vistos = new Map<string, Set<string>>();
      for (const patch of cmd.patches) {
        const clip = project.clips[patch.id];
        if (!clip) continue;
        anotarInverso<ClipPatch>(inversePatches, vistos, patch.id, patch, clip);
        applyPatch(clip, patch);
      }
      return { type: 'patchClips', patches: inversePatches };
    }

    // Arrangements
    case 'addArrangement': {
      // Mismo caso que addChannel: con el id repetido, el orden se duplicaba y
      // el inverso borraba el arrangement preexistente.
      if (project.arrangements[cmd.arrangement.id]) {
        throw new Error(`Ya existe: arrangement ${cmd.arrangement.id}`);
      }
      project.arrangements[cmd.arrangement.id] = cmd.arrangement;
      project.arrangementOrder.push(cmd.arrangement.id);
      return { type: 'removeArrangement', arrangementId: cmd.arrangement.id };
    }
    case 'removeArrangement': {
      if (project.arrangementOrder.length <= 1) {
        throw new Error(tr('No se puede borrar el último arrangement', "Can't delete the last arrangement"));
      }
      const arrangement = must(
        project.arrangements[cmd.arrangementId],
        `arrangement ${cmd.arrangementId}`,
      );
      const index = project.arrangementOrder.indexOf(cmd.arrangementId);
      const tracks = Object.values(project.playlistTracks).filter(
        (t) => t.arrangementId === cmd.arrangementId,
      );
      const trackIds = new Set(tracks.map((t) => t.id));
      const clips = Object.values(project.clips).filter((c) =>
        trackIds.has(c.playlistTrackId),
      );
      // Las secciones del arreglo también se van con él: si no, quedan en el pool
      // apuntando a un arrangement inexistente (para siempre, y viajan en cada
      // save/patch).
      const sections = Object.values(project.sections ?? {}).filter(
        (s) => s.arrangementId === cmd.arrangementId,
      );
      const activeWas = project.activeArrangementId;
      // Mismo trato que `removePlaylistTrack`: si el teleprompter leía una de
      // estas pistas, se suelta, y el inverso lo devuelve.
      const prompterTrackId =
        project.prompterTrackId !== undefined && trackIds.has(project.prompterTrackId)
          ? project.prompterTrackId
          : undefined;
      if (prompterTrackId !== undefined) delete project.prompterTrackId;
      for (const c of clips) delete project.clips[c.id];
      for (const t of tracks) delete project.playlistTracks[t.id];
      for (const s of sections) delete project.sections[s.id];
      delete project.arrangements[cmd.arrangementId];
      // Si el id no estaba en el orden (estado posible tras un merge: el pool tiene la
      // entidad y el orden no), `splice(-1, 1)` expulsaba al ÚLTIMO arreglo, que no tiene
      // nada que ver con este borrado (medido en la tarjeta 010: con base/other/hidden en
      // el pool y solo [base, other] en el orden, borrar hidden dejaba [base] y `other`
      // se caía del selector sin haberlo borrado). Aquí no se toca el orden, y el
      // inverso devuelve el sitio solo si lo había.
      if (index >= 0) project.arrangementOrder.splice(index, 1);
      if (project.activeArrangementId === cmd.arrangementId) {
        project.activeArrangementId = project.arrangementOrder[0] ?? project.activeArrangementId;
      }
      const tunes = takeClipTunes(project, clips.map((c) => c.id));
      const takes = takeClipPrints(project, clips.map((c) => c.id));
      return withRestoredTunes(
        {
          type: 'restoreArrangement',
          arrangement,
          index,
          tracks,
          clips,
          sections,
          activeWas,
          ...(prompterTrackId !== undefined ? { prompterTrackId } : null),
        },
        tunes,
        'Restaurar arrangement',
        takes,
      );
    }
    case 'restoreArrangement': {
      assertIdNuevo(project.arrangements[cmd.arrangement.id] !== undefined, 'arrangement', cmd.arrangement.id);
      assertIdsNuevos(project.playlistTracks, cmd.tracks, 'pista');
      assertIdsNuevos(project.clips, cmd.clips, 'clip');
      assertIdsNuevos(project.sections, cmd.sections, 'sección');
      project.arrangements[cmd.arrangement.id] = cmd.arrangement;
      // Mismo criterio que `restorePattern`: si el arrangement no estaba en el orden al
      // borrarlo (el caso de la tarjeta 010), `index` es -1 y lo reengancha al final; si
      // lo estaba, vuelve a SU sitio.
      if (cmd.index >= 0) project.arrangementOrder.splice(cmd.index, 0, cmd.arrangement.id);
      else project.arrangementOrder.push(cmd.arrangement.id);
      for (const t of cmd.tracks) project.playlistTracks[t.id] = t;
      for (const c of cmd.clips) project.clips[c.id] = c;
      for (const s of cmd.sections) project.sections[s.id] = s;
      // Restaurar el activo de antes: el borrado pudo reasignarlo, y sin esto el
      // inverso no era exacto (te dejaba en otro arrangement al deshacer).
      project.activeArrangementId = cmd.activeWas;
      if (cmd.prompterTrackId !== undefined && project.playlistTracks[cmd.prompterTrackId]) {
        project.prompterTrackId = cmd.prompterTrackId;
      }
      return { type: 'removeArrangement', arrangementId: cmd.arrangement.id };
    }
    case 'patchArrangement': {
      const arr = must(project.arrangements[cmd.arrangementId], `arrangement ${cmd.arrangementId}`);
      const inverse: Command = {
        type: 'patchArrangement',
        arrangementId: cmd.arrangementId,
        patch: pickOld(arr, cmd.patch),
      };
      applyPatch(arr, cmd.patch);
      return inverse;
    }
    case 'setActiveArrangement': {
      must(project.arrangements[cmd.arrangementId], `arrangement ${cmd.arrangementId}`);
      const inverse: Command = {
        type: 'setActiveArrangement',
        arrangementId: project.activeArrangementId,
      };
      project.activeArrangementId = cmd.arrangementId;
      return inverse;
    }

    // Layouts de ventanas
    case 'setLayout': {
      assertEntityId(cmd.name, 'layout');
      const hadContainer = project.layouts !== undefined;
      const layouts = project.layouts;
      const old = layouts?.[cmd.name] ?? null;
      if (cmd.windows === null) {
        if (layouts) {
          delete layouts[cmd.name];
          // El inverso de un primer layout no puede dejar el contenedor
          // materializado en un proyecto que no traía `layouts`: el campo es
          // opcional y sin él el .orbit vuelve a ser el de antes.
          if (cmd.dropContainer && Object.keys(layouts).length === 0) delete project.layouts;
        }
        return { type: 'setLayout', name: cmd.name, windows: old };
      }
      const target = (project.layouts ??= {});
      target[cmd.name] = cmd.windows;
      return {
        type: 'setLayout',
        name: cmd.name,
        windows: old,
        ...(hadContainer ? null : { dropContainer: true }),
      };
    }

    // LFOs
    case 'addLfos': {
      assertIdsNuevos(project.lfos, cmd.lfos, 'LFO');
      for (const lfo of cmd.lfos) project.lfos[lfo.id] = lfo;
      return { type: 'removeLfos', lfoIds: cmd.lfos.map((l) => l.id) };
    }
    case 'removeLfos': {
      const removed: Lfo[] = [];
      for (const id of cmd.lfoIds) {
        const lfo = project.lfos[id];
        if (lfo) {
          removed.push(lfo);
          delete project.lfos[id];
        }
      }
      return { type: 'restoreLfos', lfos: removed };
    }
    case 'restoreLfos': {
      // Como el resto de las familias `restore*`: un id ya presente se rechaza
      // en vez de pisarlo. Sin esta guarda, deshacer el inverso borraba el LFO
      // que ya existía antes del comando.
      assertIdsNuevos(project.lfos, cmd.lfos, 'LFO');
      for (const lfo of cmd.lfos) project.lfos[lfo.id] = lfo;
      return { type: 'removeLfos', lfoIds: cmd.lfos.map((l) => l.id) };
    }
    case 'patchLfo': {
      const lfo = must(project.lfos[cmd.lfoId], `LFO ${cmd.lfoId}`);
      const inverse: Command = {
        type: 'patchLfo',
        lfoId: cmd.lfoId,
        patch: pickOld(lfo, cmd.patch),
      };
      applyPatch(lfo, cmd.patch);
      return inverse;
    }

    // Marcadores
    case 'addSections': {
      assertIdsNuevos(project.sections, cmd.sections, 'sección');
      for (const section of cmd.sections) project.sections[section.id] = section;
      return { type: 'removeSections', sectionIds: cmd.sections.map((x) => x.id) };
    }
    case 'removeSections': {
      const removed: ArrangementSection[] = [];
      for (const id of cmd.sectionIds) {
        const section = project.sections[id];
        if (section) {
          removed.push(section);
          delete project.sections[id];
        }
      }
      return { type: 'restoreSections', sections: removed };
    }
    case 'restoreSections': {
      assertIdsNuevos(project.sections, cmd.sections, 'sección');
      for (const section of cmd.sections) project.sections[section.id] = section;
      return { type: 'removeSections', sectionIds: cmd.sections.map((x) => x.id) };
    }
    case 'patchSections': {
      const inversePatches: SectionPatch[] = [];
      const vistos = new Map<string, Set<string>>();
      for (const patch of cmd.patches) {
        const section = project.sections[patch.id];
        if (!section) continue;
        anotarInverso<SectionPatch>(inversePatches, vistos, patch.id, patch, section);
        applyPatch(section, patch);
      }
      return { type: 'patchSections', patches: inversePatches };
    }
    case 'addMarker': {
      assertIdNuevo(project.markers[cmd.marker.id] !== undefined, 'marcador', cmd.marker.id);
      project.markers[cmd.marker.id] = cmd.marker;
      return { type: 'removeMarker', markerId: cmd.marker.id };
    }
    case 'removeMarker': {
      const marker = must(project.markers[cmd.markerId], `marcador ${cmd.markerId}`);
      delete project.markers[cmd.markerId];
      return { type: 'addMarker', marker };
    }
    case 'patchMarker': {
      const marker = must(project.markers[cmd.markerId], `marcador ${cmd.markerId}`);
      const inverse: Command = {
        type: 'patchMarker',
        markerId: cmd.markerId,
        patch: pickOld(marker, cmd.patch),
      };
      applyPatch(marker, cmd.patch);
      return inverse;
    }

    // Mixer
    case 'patchMixerTrack': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      if (Object.hasOwn(cmd.patch, 'routeTo') && cmd.patch.routeTo !== null) {
        assertMixerConnection(project, cmd.trackIndex, cmd.patch.routeTo!);
      }
      const inverse: Command = {
        type: 'patchMixerTrack',
        trackIndex: cmd.trackIndex,
        patch: pickOld(track, cmd.patch),
      };
      applyPatch(track, cmd.patch);
      return inverse;
    }
    case 'setEffect': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const slotIndex = slotIn(cmd.slotIndex, MIXER_SLOTS, 'mixer');
      const old = track.slots[slotIndex] ?? null;
      track.slots[slotIndex] = cmd.slot;
      return {
        type: 'setEffect',
        trackIndex: cmd.trackIndex,
        slotIndex,
        slot: old,
      };
    }
    case 'patchEffect': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const slot = must(track.slots[cmd.slotIndex] ?? undefined, `slot ${cmd.slotIndex}`);
      const inverse: Command = {
        type: 'patchEffect',
        trackIndex: cmd.trackIndex,
        slotIndex: cmd.slotIndex,
        patch: pickOld(slot, cmd.patch),
      };
      applyPatch(slot, cmd.patch);
      return inverse;
    }
    case 'setEffectParam': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const slot = must(track.slots[cmd.slotIndex] ?? undefined, `slot ${cmd.slotIndex}`);
      const params = slot.params;
      const had = Object.hasOwn(params, cmd.key);
      const inverse: Command = {
        type: 'setEffectParam',
        trackIndex: cmd.trackIndex,
        slotIndex: cmd.slotIndex,
        key: cmd.key,
        value: had ? params[cmd.key]! : 0,
        // Igual que en setChannelParam: sin clave, el inverso la borra.
        ...(had ? null : { dropKey: true }),
      };
      if (cmd.dropKey) delete params[cmd.key];
      else params[cmd.key] = cmd.value;
      return inverse;
    }
    case 'setSend': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      if (cmd.send && cmd.send.target !== cmd.target) {
        throw new Error('El destino del envío completo no coincide con el destino del comando.');
      }
      // Quitar un cable siempre sigue siendo posible, incluso si el archivo
      // heredado ya traía un ciclo o un destino fuera del mixer.
      if (cmd.send || cmd.level !== null) {
        assertMixerConnection(project, cmd.trackIndex, cmd.target);
      }
      const { trackIndex, target } = cmd;
      const index = track.sends.findIndex((s) => s.target === target);
      const existing = track.sends[index];
      if (existing && !cmd.send && cmd.level !== null) {
        // Solo el nivel: deshacerlo no toca nada más, ni el sitio en la lista.
        const inverse: Command = { type: 'setSend', trackIndex, target, level: existing.level };
        existing.level = cmd.level;
        return inverse;
      }
      if (cmd.send) {
        // Inverso restaurando un envío entero: se reemplaza/re-crea completo.
        track.sends = track.sends.filter((s) => s.target !== target);
        track.sends.splice(Math.max(0, cmd.at ?? track.sends.length), 0, { ...cmd.send });
      } else if (cmd.level === null) {
        track.sends = track.sends.filter((s) => s.target !== target);
      } else {
        track.sends.push({ target, level: cmd.level });
      }
      // El estado ANTERIOR completo (Send solo tiene primitivos), con su sitio.
      return existing
        ? { type: 'setSend', trackIndex, target, level: existing.level, send: { ...existing }, at: index }
        : { type: 'setSend', trackIndex, target, level: null };
    }
    case 'patchSend': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const send = track.sends.find((s) => s.target === cmd.target);
      // Un envío que ya no existe (lo quitó otro, o llegó tarde de la sala) no
      // se recrea a medias: el patch se cae y el inverso no toca nada.
      if (!send) {
        return { type: 'patchSend', trackIndex: cmd.trackIndex, target: cmd.target, patch: {} };
      }
      const inverse: Command = {
        type: 'patchSend',
        trackIndex: cmd.trackIndex,
        target: cmd.target,
        patch: pickOld(send, cmd.patch),
      };
      applyPatch(send, cmd.patch);
      return inverse;
    }
    case 'setRoute': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      // null desconecta; el resto comparte la validación de setSend/patch.
      if (cmd.routeTo !== null) assertMixerConnection(project, cmd.trackIndex, cmd.routeTo);
      const inverse: Command = {
        type: 'setRoute',
        trackIndex: cmd.trackIndex,
        routeTo: track.routeTo,
      };
      track.routeTo = cmd.routeTo;
      return inverse;
    }

    // Efectos de entrada (v3.20)
    case 'setInputEffect': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const slotIndex = slotIn(cmd.slotIndex, INPUT_SLOTS, 'entrada');
      const hadInputs = track.inputSlots !== undefined;
      const old = track.inputSlots?.[slotIndex] ?? null;
      if (cmd.dropInputs) {
        // Inverso del primer efecto de entrada de una pista que no tenía: si la
        // cadena queda entera a nulls se quita el campo, y la pista vuelve a estar
        // como en un .orbit anterior (mismo trato que `dropFx` en los canales).
        if (track.inputSlots) {
          track.inputSlots[slotIndex] = null;
          if (track.inputSlots.every((s) => s === null)) delete track.inputSlots;
        }
      } else {
        // Se materializa (a longitud fija) solo cuando alguien escribe en ella.
        if (!track.inputSlots || track.inputSlots.length !== INPUT_SLOTS) {
          track.inputSlots = normalizeInputSlots(track.inputSlots ?? []);
        }
        track.inputSlots[slotIndex] = cmd.slot;
      }
      return {
        type: 'setInputEffect',
        trackIndex: cmd.trackIndex,
        slotIndex,
        slot: old,
        ...(hadInputs ? null : { dropInputs: true }),
      };
    }
    case 'patchInputEffect': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      // Acceso directo: si el slot no existe, falla ANTES de materializar nada.
      const slot = must(
        track.inputSlots?.[cmd.slotIndex] ?? undefined,
        `slot de entrada ${cmd.slotIndex} de la pista ${cmd.trackIndex}`,
      );
      const inverse: Command = {
        type: 'patchInputEffect',
        trackIndex: cmd.trackIndex,
        slotIndex: cmd.slotIndex,
        patch: pickOld(slot, cmd.patch),
      };
      // `params` se REEMPLAZA entero (copia: el comando viaja por la sala y su
      // objeto no puede quedar compartido con el proyecto).
      applyPatch(slot, cmd.patch.params ? { ...cmd.patch, params: { ...cmd.patch.params } } : cmd.patch);
      return inverse;
    }
    case 'setInputEffectParam': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const slot = must(
        track.inputSlots?.[cmd.slotIndex] ?? undefined,
        `slot de entrada ${cmd.slotIndex} de la pista ${cmd.trackIndex}`,
      );
      const params = slot.params;
      const had = Object.hasOwn(params, cmd.key);
      const inverse: Command = {
        type: 'setInputEffectParam',
        trackIndex: cmd.trackIndex,
        slotIndex: cmd.slotIndex,
        key: cmd.key,
        value: had ? params[cmd.key]! : 0,
        ...(had ? null : { dropKey: true }),
      };
      if (cmd.dropKey) delete params[cmd.key];
      else params[cmd.key] = cmd.value;
      return inverse;
    }
    case 'moveEffectToInput': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const from = slotIn(cmd.slotIndex, MIXER_SLOTS, 'mixer');
      const slot = must(track.slots[from] ?? undefined, `slot ${from} de la pista ${cmd.trackIndex}`);
      const to = firstFreeSlot(track.inputSlots, INPUT_SLOTS);
      if (to < 0) {
        throw new Error(tr(
          `La entrada de la pista ${cmd.trackIndex} está llena (${INPUT_SLOTS} efectos)`,
          `The input of track ${cmd.trackIndex} is full (${INPUT_SLOTS} effects)`,
        ));
      }
      // Como lote: el inverso es el de sus dos pasos, y devuelve el efecto a SU
      // hueco de inserts (no al primero libre) y la entrada a como estaba.
      return applyCommand(project, {
        type: 'batch',
        label: tr('Grabar con el efecto', 'Record with the effect'),
        commands: [
          { type: 'setEffect', trackIndex: cmd.trackIndex, slotIndex: from, slot: null },
          { type: 'setInputEffect', trackIndex: cmd.trackIndex, slotIndex: to, slot },
        ],
      });
    }
    case 'moveInputToEffect': {
      const track = must(project.mixer[cmd.trackIndex], `mixer ${cmd.trackIndex}`);
      const from = slotIn(cmd.slotIndex, INPUT_SLOTS, 'entrada');
      const slot = must(
        track.inputSlots?.[from] ?? undefined,
        `slot de entrada ${from} de la pista ${cmd.trackIndex}`,
      );
      const to = firstFreeSlot(track.slots, MIXER_SLOTS);
      if (to < 0) {
        throw new Error(tr(
          `Los inserts de la pista ${cmd.trackIndex} están llenos (${MIXER_SLOTS} efectos)`,
          `The inserts of track ${cmd.trackIndex} are full (${MIXER_SLOTS} effects)`,
        ));
      }
      return applyCommand(project, {
        type: 'batch',
        label: tr('Mover a inserts', 'Move to inserts'),
        commands: [
          { type: 'setInputEffect', trackIndex: cmd.trackIndex, slotIndex: from, slot: null },
          { type: 'setEffect', trackIndex: cmd.trackIndex, slotIndex: to, slot },
        ],
      });
    }

    // Samples
    // Enrutado de entrada
    case 'addInputRoute': {
      // Tope duro: el kernel enruta sobre tablas preasignadas y la ruta que
      // pasa del máximo no tendría dónde caer. Falla aquí, con su nombre, en
      // vez de crearse en el proyecto y no sonar nunca.
      if (project.inputRouteOrder.length >= MAX_INPUT_ROUTES) {
        throw new Error(tr(`No caben más entradas: el máximo son ${MAX_INPUT_ROUTES}`, `No room for more inputs: the maximum is ${MAX_INPUT_ROUTES}`));
      }
      assertIdNuevo(project.inputRoutes[cmd.route.id] !== undefined, 'entrada', cmd.route.id);
      project.inputRoutes[cmd.route.id] = cmd.route;
      const at = cmd.index !== undefined && cmd.index >= 0
        ? Math.min(cmd.index, project.inputRouteOrder.length)
        : project.inputRouteOrder.length;
      project.inputRouteOrder.splice(at, 0, cmd.route.id);
      return { type: 'removeInputRoute', routeId: cmd.route.id };
    }
    case 'removeInputRoute': {
      const route = must(project.inputRoutes[cmd.routeId], `entrada ${cmd.routeId}`);
      const index = project.inputRouteOrder.indexOf(cmd.routeId);
      delete project.inputRoutes[cmd.routeId];
      // Misma guardia que en `removeChannel`: con la ruta fuera del orden
      // (merge de colaboración), splice(-1, 1) expulsaría a la última.
      if (index >= 0) project.inputRouteOrder.splice(index, 1);
      // El inverso recuerda su SITIO: el índice de una ruta es lo que enlaza
      // la UI, el motor y las tomas capturadas, así que deshacer tiene que
      // devolverla a la misma posición, no al final.
      return { type: 'addInputRoute', route, index };
    }
    case 'patchInputRoute': {
      const route = must(project.inputRoutes[cmd.routeId], `entrada ${cmd.routeId}`);
      const inverse: Command = {
        type: 'patchInputRoute',
        routeId: cmd.routeId,
        patch: pickOld(route, cmd.patch),
      };
      applyPatch(route, cmd.patch);
      return inverse;
    }

    case 'registerSample': {
      assertIdNuevo(project.samples[cmd.sample.id] !== undefined, 'sample', cmd.sample.id);
      if (cmd.transcript !== undefined) {
        assertTranscriptDe(cmd.transcript, cmd.sample.id);
        // Una transcripción huérfana que ya viviera en esa clave (un merge de la
        // sala) no se pisa en silencio: el inverso no podría devolverla.
        assertIdNuevo(
          project.transcripts?.[cmd.sample.id] !== undefined,
          'transcripción',
          cmd.sample.id,
        );
      }
      project.samples[cmd.sample.id] = cmd.sample;
      if (cmd.transcript !== undefined) {
        transcriptsOf(project)[cmd.sample.id] = cmd.transcript;
      }
      return { type: 'unregisterSample', sampleId: cmd.sample.id };
    }
    case 'unregisterSample': {
      const sample = must(project.samples[cmd.sampleId], `sample ${cmd.sampleId}`);
      delete project.samples[cmd.sampleId];
      // La letra es del sample: sin él no hay audio que leer, y una transcripción
      // huérfana viajaría en cada .orbit sin que nada la pintara. Se va con el
      // sample y el inverso la trae de vuelta en el MISMO paso de undo (el mismo
      // patrón que `restorePlaylistTrack` con los clips de la pista).
      const transcript = project.transcripts?.[cmd.sampleId];
      if (transcript !== undefined) delete project.transcripts[cmd.sampleId];
      const reregister: Command = {
        type: 'registerSample',
        sample,
        ...(transcript !== undefined ? { transcript } : null),
      };
      // Las afinaciones que lo nombran, igual que la letra. Si era su ORIGINAL,
      // la afinación ya no se puede re-sintetizar ni re-analizar (y la poda al
      // abrir la tiraría): se va entera. Si era solo su RESULTADO, la afinación
      // sigue valiendo (sus notas, su original) y solo pierde esa caché. El
      // inverso devuelve cada una tal cual en el mismo paso de undo, DESPUÉS de
      // registrar el sample (`setVocalTune` exige su original registrado).
      const touched: VocalTune[] = [];
      const pool = project.vocalTunes;
      if (pool) {
        for (const [clipId, tune] of Object.entries(pool)) {
          if (tune.sourceSampleId === cmd.sampleId) {
            touched.push(tune);
            delete pool[clipId];
          } else if (tune.resultSampleId === cmd.sampleId) {
            touched.push(tune);
            const { resultSampleId: _gone, ...rest } = tune;
            pool[clipId] = rest;
          }
        }
        if (Object.keys(pool).length === 0) delete project.vocalTunes;
      }
      // Las tomas impresas que lo nombran (como cruda o como impresa) se van
      // enteras: sin una de las dos ya no hay entre qué conmutar, y la poda al
      // abrir la tiraría igual. El inverso la devuelve tras registrar el sample.
      const prints: PrintedTake[] = [];
      const printPool = project.printedTakes;
      if (printPool) {
        for (const [clipId, take] of Object.entries(printPool)) {
          if (take.rawSampleId === cmd.sampleId || take.printedSampleId === cmd.sampleId) {
            prints.push(take);
            delete printPool[clipId];
          }
        }
        if (Object.keys(printPool).length === 0) delete project.printedTakes;
      }
      if (touched.length === 0 && prints.length === 0) return reregister;
      return {
        type: 'batch',
        label: tr('Quitar sample', 'Remove sample'),
        commands: [
          reregister,
          ...touched.map((tune): Command => ({ type: 'setVocalTune', clipId: tune.clipId, tune })),
          ...prints.map((take): Command => ({ type: 'setPrintedTake', clipId: take.clipId, take })),
        ],
      };
    }
    case 'patchSample': {
      const sample = must(project.samples[cmd.sampleId], `sample ${cmd.sampleId}`);
      const inverse: Command = {
        type: 'patchSample',
        sampleId: cmd.sampleId,
        patch: pickOld(sample, cmd.patch),
      };
      applyPatch(sample, cmd.patch);
      return inverse;
    }

    // Transcripciones y teleprompter
    case 'setTranscript': {
      if (cmd.transcript !== null) {
        assertTranscriptDe(cmd.transcript, cmd.sampleId);
        // Letra de un sample que no existe = letra que nadie puede leer, y que
        // la poda del formato tiraría al volver a abrir. Se rechaza aquí con su
        // nombre. Quitar (`null`), en cambio, siempre se puede: es como se limpia
        // una huérfana que llegara por un merge.
        must(project.samples[cmd.sampleId], `sample ${cmd.sampleId}`);
      }
      const pool = transcriptsOf(project);
      const old = pool[cmd.sampleId] ?? null;
      if (cmd.transcript === null) delete pool[cmd.sampleId];
      else pool[cmd.sampleId] = cmd.transcript;
      return { type: 'setTranscript', sampleId: cmd.sampleId, transcript: old };
    }
    case 'setPrompterTrack': {
      if (cmd.trackId !== null) must(project.playlistTracks[cmd.trackId], `pista ${cmd.trackId}`);
      const inverse: Command = { type: 'setPrompterTrack', trackId: project.prompterTrackId ?? null };
      // `null` QUITA el campo en vez de guardar un null: ausente es "ninguna", y
      // así poner y deshacer deja el .orbit byte a byte como estaba.
      if (cmd.trackId === null) delete project.prompterTrackId;
      else project.prompterTrackId = cmd.trackId;
      return inverse;
    }

    // Tonalidad del tema y afinación de voz
    case 'setProjectKey': {
      const previous = project.key ?? null;
      // Los Autotune del mixer que seguían la tonalidad anterior pasan a la
      // nueva en ESTE paso (un solo undo); los que tienen tonalidad propia
      // forzada no se tocan (`autotuneFollowsKey`). Antes de mutar nada se
      // fotografían las perillas de todos: el inverso las devuelve tal cual,
      // también las de un Autotune forzado que casualmente coincida con la
      // tonalidad nueva (ese no se movió, pero el `setProjectKey` del inverso
      // lo tomaría por seguidor).
      const restore: Command[] = [];
      const follow: EffectSlot[] = [];
      project.mixer.forEach((track, trackIndex) => {
        // Inserts Y entrada (v3.20): el Autotune que se movió a la entrada para
        // grabar con él sigue la tonalidad igual que cuando era un insert —es la
        // voz que se va a quedar impresa en la toma—.
        for (const { chain, slotIndex, slot } of trackEffects(track)) {
          if (slot.kind !== 'autotune') continue;
          // `scale` antes que `root`: rehacer aplica estos inversos al revés, y
          // una perilla que no estaba vuelve a entrar en el mismo orden que la
          // puso la ida (root, scale) — si no, el .orbit no sale byte a byte.
          for (const key of ['scale', 'root'] as const) {
            const had = Object.hasOwn(slot.params, key);
            restore.push({
              type: chain === 'input' ? 'setInputEffectParam' : 'setEffectParam',
              trackIndex,
              slotIndex,
              key,
              value: had ? slot.params[key]! : 0,
              ...(had ? null : { dropKey: true }),
            });
          }
          if (autotuneFollowsKey(slot, previous)) follow.push(slot);
        }
      });
      // `null` QUITA el campo: ausente es «sin tonalidad», como en los .orbit de
      // antes, y poner y deshacer deja el archivo byte a byte como estaba.
      if (cmd.key === null) delete project.key;
      else project.key = cmd.key;
      const next = autotuneKeyParams(cmd.key);
      for (const slot of follow) {
        slot.params['root'] = next.root;
        slot.params['scale'] = next.scale;
      }
      const inverse: Command = { type: 'setProjectKey', key: previous };
      // Sin Autotune en el mixer el inverso sigue siendo el de siempre.
      return restore.length === 0
        ? inverse
        : { type: 'batch', label: tr('Tonalidad del tema', 'Song key'), commands: [inverse, ...restore] };
    }
    case 'setVocalTune': {
      if (cmd.tune !== null) {
        // La afinación vive en la clave de su clip y dice de qué clip es: si no
        // coinciden, la poda del formato y la vista de notas hablarían de clips
        // distintos. Y sin clip o sin sample de origen no hay nada que afinar.
        if (cmd.tune.clipId !== cmd.clipId) {
          throw new Error(`La afinación es del clip ${cmd.tune.clipId}, no del ${cmd.clipId}`);
        }
        must(project.clips[cmd.clipId], `clip ${cmd.clipId}`);
        must(project.samples[cmd.tune.sourceSampleId], `sample ${cmd.tune.sourceSampleId}`);
      }
      const pool = vocalTunesOf(project);
      const old = pool[cmd.clipId] ?? null;
      if (cmd.tune === null) delete pool[cmd.clipId];
      else pool[cmd.clipId] = cmd.tune;
      // El pool vacío se quita: un proyecto que nunca afinó nada se guarda igual
      // que antes de que existiera el campo.
      if (Object.keys(pool).length === 0) delete project.vocalTunes;
      return { type: 'setVocalTune', clipId: cmd.clipId, tune: old };
    }
    case 'patchTunedNote': {
      const tune = must(project.vocalTunes?.[cmd.clipId], `afinación del clip ${cmd.clipId}`);
      const note = must(tune.notes.find((n) => n.id === cmd.noteId), `nota ${cmd.noteId}`);
      // La forma del parche ya la miró la puerta; lo que no puede mirar es la nota
      // RESULTANTE (un `end` antes del `start` que ya tenía, un destino 300). Se
      // comprueba sobre una copia antes de tocar nada.
      const merged = { ...note };
      applyPatch(merged, cmd.patch);
      const problema = entityProblem(merged, 'tunedNote', `nota ${cmd.noteId}`);
      if (problema) throw new Error(`Nota inválida: ${problema.field} debe ser ${problema.expected}`);
      const inverse: Command = {
        type: 'patchTunedNote',
        clipId: cmd.clipId,
        noteId: cmd.noteId,
        patch: pickOld(note, cmd.patch),
      };
      applyPatch(note, cmd.patch);
      return inverse;
    }

    // Tomas impresas (v3.20)
    case 'setPrintedTake': {
      if (cmd.take !== null) {
        // Mismo trato que `setVocalTune`: la toma vive en la clave de su clip y
        // dice de qué clip es; sin clip o sin cualquiera de sus dos samples no hay
        // entre qué conmutar (y la poda al abrir la tiraría).
        if (cmd.take.clipId !== cmd.clipId) {
          throw new Error(`La toma impresa es del clip ${cmd.take.clipId}, no del ${cmd.clipId}`);
        }
        must(project.clips[cmd.clipId], `clip ${cmd.clipId}`);
        must(project.samples[cmd.take.rawSampleId], `sample ${cmd.take.rawSampleId}`);
        must(project.samples[cmd.take.printedSampleId], `sample ${cmd.take.printedSampleId}`);
      }
      const pool = printedTakesOf(project);
      const old = pool[cmd.clipId] ?? null;
      if (cmd.take === null) delete pool[cmd.clipId];
      else pool[cmd.clipId] = cmd.take;
      // Pool vacío = sin campo: un proyecto que nunca grabó impreso se guarda igual.
      if (Object.keys(pool).length === 0) delete project.printedTakes;
      return { type: 'setPrintedTake', clipId: cmd.clipId, take: old };
    }
    case 'usePrintedTake': {
      if (cmd.use !== 'raw' && cmd.use !== 'printed') {
        throw new Error(`usePrintedTake: "use" debe ser "raw" o "printed", no ${JSON.stringify(cmd.use)}`);
      }
      const take = must(printedTakeOf(project, cmd.clipId), `toma impresa del clip ${cmd.clipId}`);
      const clip = must(project.clips[cmd.clipId], `clip ${cmd.clipId}`);
      const sampleId = cmd.use === 'raw' ? take.rawSampleId : take.printedSampleId;
      must(project.samples[sampleId], `sample ${sampleId}`);
      const commands: Command[] = [{ type: 'patchClips', patches: [{ id: clip.id, sampleId }] }];
      if (cmd.use === 'raw') commands.push(...chainToInserts(project, clip, take));
      // Un lote: cambiar de toma y devolver la cadena a inserts es UN paso de undo,
      // y el inverso quita exactamente los inserts que puso.
      return applyCommand(project, {
        type: 'batch',
        label: cmd.use === 'raw' ? tr('Usar la voz cruda', 'Use the raw vocal') : tr('Usar la toma impresa', 'Use the printed take'),
        commands,
      });
    }

    // Lote
    case 'batch': {
      const inverses: Command[] = [];
      try {
        for (const sub of cmd.commands) {
          inverses.push(applyValidated(project, sub));
        }
      } catch (err) {
        // Rollback: un batch es todo-o-nada. Si un sub lanza (una entidad que
        // otro borró, un must() fallido), se deshace en orden inverso lo ya
        // aplicado y se relanza, para no dejar el proyecto mutado a medias sin
        // entrada de undo ni emit (la UI mostraría estado stale imposible de
        // deshacer).
        for (let i = inverses.length - 1; i >= 0; i--) {
          try {
            applyCommand(project, inverses[i]!);
          } catch {
            // mejor esfuerzo: seguir deshaciendo el resto
          }
        }
        throw err;
      }
      inverses.reverse();
      return { type: 'batch', label: cmd.label, commands: inverses };
    }
  }
}
