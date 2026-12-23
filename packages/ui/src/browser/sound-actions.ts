/**
 * Acciones compartidas sobre sonidos de la librería: cargar al kernel, crear
 * canal sampler, colocar clip de audio en la playlist y rehidratar los samples
 * de un proyecto recién cargado. Las usan el Browser (clic/doble clic y
 * arrastre) y los destinos de drop (Channel Rack y Playlist).
 */

import {
  autoMapKeymap,
  createChannel,
  createKeymapZone,
  newChannelPlace,
  newId,
  normalizeKeymap,
  spreadKeymapRanges,
  swapSoundCommands,
  tr,
  MAX_KEYMAP_ZONES,
  type AutoMapOptions,
  type ChannelDropTarget,
  type ChannelSound,
  type Clip,
  type Command,
  type Id,
  type KeymapZone,
  type SampleRef,
} from '@orbit/core';

import {
  entrySamples,
  sampleIdFor,
  takeName,
  type SoundEntry,
  type SoundSample,
} from '@orbit/sound-library';
import { countSampleRefs, sampleIsUsed, SampleLoadCancelledError, type PreviewFit } from '@orbit/engine';
import { handlePlacedAudio, type PlacedAudioClip } from '../state/flow-match';
import { localizedDefaultName } from '../i18n/default-names';
import { engine, ensureAudioReady, store } from '../state/app';
import { routeNewChannel } from '../editors/mixer/auto-route';
import { reportMissingSamples } from '../state/missing-samples';
import { collectWorkletSamples, withPinnedSamples } from '../state/sample-gc';
import { useUiStore } from '../state/ui';
import { planBeatImport } from '../editors/playlist/beat-import';
import { heardOf, stopPreview } from './preview-state';
import { readSampleBytes, sha1Hex } from './sample-io';
import { playingParams } from './sound-playing';

// Compatibilidad: media UI sigue leyendo estas dos desde aquí.
export { readSampleBytes, sha1Hex } from './sample-io';

/** MIME propio para arrastrar sonidos del browser dentro de la app. */
export const SOUND_MIME = 'application/x-orbit-sound';

/**
 * El mismo arrastre, con TODAS las entradas.
 *
 * Son dos MIME y no uno por una razón concreta: en `dragover` el navegador
 * deja leer los TIPOS pero no el contenido, así que todos los destinos
 * comprueban `types.includes(SOUND_MIME)` para decidir si aceptan el drop.
 * Poner siempre el de siempre —con la primera entrada dentro— es lo que hace
 * que un arrastre de treinta muestras siga siendo un arrastre válido para
 * cualquier destino, sepa o no de grupos.
 */
export const SOUNDS_MIME = 'application/x-orbit-sounds';

/** Arrastre de un grupo de sonidos (uno también es un grupo). */
export function setDragEntries(dt: DataTransfer, entries: readonly SoundEntry[]): void {
  if (entries.length === 0) return;
  dt.setData(SOUND_MIME, JSON.stringify(entries[0]));
  if (entries.length > 1) dt.setData(SOUNDS_MIME, JSON.stringify(entries));
  dt.effectAllowed = 'copy';
}

export function setDragEntry(dt: DataTransfer, entry: SoundEntry): void {
  setDragEntries(dt, [entry]);
}

export function getDragEntry(dt: DataTransfer): SoundEntry | null {
  const raw = dt.getData(SOUND_MIME);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SoundEntry;
  } catch {
    return null;
  }
}

/**
 * Todo lo que trae el arrastre, en orden. Un destino que no sepa de grupos
 * puede seguir llamando a `getDragEntry` y le llegará la primera.
 */
export function getDragEntries(dt: DataTransfer): SoundEntry[] {
  const raw = dt.getData(SOUNDS_MIME);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      // Un payload roto no puede tirar el drop entero: se cae a la entrada
      // suelta, que es lo que había antes de que esto existiera.
      if (Array.isArray(parsed) && parsed.length > 0) return parsed as SoundEntry[];
    } catch {
      // sigue abajo
    }
  }
  const one = getDragEntry(dt);
  return one ? [one] : [];
}

/**
 * Lecturas de disco a la vez. Cargar un piano de treinta muestras hacía treinta
 * viajes al proceso principal en fila india; de cuatro en cuatro tarda lo que
 * tarda el disco y no lo que tarda el ida y vuelta multiplicado por treinta.
 * Cuatro y no treinta porque cada una decodifica un WAV entero en memoria.
 */
const LOAD_LIMIT = 4;

/** Cancelación explícita: el bridge no debe anunciar inserciones que no ocurrieron. */
export class SoundLoadCancelledError extends Error {
  constructor() {
    super(
      tr(
        'La carga de sonidos se canceló porque cambiaste de proyecto.',
        'Sound loading was cancelled because you switched projects.',
      ),
    );
    this.name = 'SoundLoadCancelledError';
  }
}

interface SoundLoadSession {
  isCurrent: () => boolean;
  check: () => void;
}

function soundLoadSession(): SoundLoadSession {
  const epoch = store.historyEpoch;
  const projectId = store.project.id;
  const isCurrent = () => store.historyEpoch === epoch && store.project.id === projectId;
  return { isCurrent, check: () => { if (!isCurrent()) throw new SoundLoadCancelledError(); } };
}

/** Los handlers UI recogen cancelación y solo publican errores de su sesión. */
export async function runSoundLoadAction(
  action: (check: () => void) => Promise<void>,
  onError: (message: string) => void,
): Promise<void> {
  const session = soundLoadSession();
  try {
    await action(session.check);
  } catch (error) {
    if (session.isCurrent() && !(error instanceof SoundLoadCancelledError)) {
      onError(error instanceof Error ? error.message : tr('No se pudieron cargar los sonidos.', "Couldn't load the sounds."));
    }
  }
}

/** Recorre en paralelo pero de `limit` en `limit`, conservando el orden. */
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  let failure: unknown;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < items.length && !failed; i = next++) {
      try {
        out[i] = await fn(items[i]!, i);
      } catch (error) {
        if (!failed) failure = error;
        failed = true;
      }
    }
  };
  // Recoger el fallo dentro del worker permite esperar a TODOS los ya iniciados.
  // Rechazar antes soltaría los pins del lote mientras otros siguen leyendo o
  // subiendo muestras. Tras el primer fallo no se empiezan más trabajos.
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => worker()),
  );
  if (failed) throw failure;
  return out;
}

/**
 * Lee de disco un archivo de una entrada. El esquema lo decide el id de la
 * entrada (pack de fábrica, pack generado o carpeta del usuario); el archivo
 * se pasa aparte porque un instrumento multisample tiene varios.
 */
async function readEntryFile(entry: SoundEntry, file: string): Promise<ArrayBuffer> {
  const api = window.orbit;
  if (!api) throw new Error(tr('Librería no disponible fuera de Electron', 'Library unavailable outside Electron'));
  if (entry.id.startsWith('user:')) return api.folder.read(file);
  if (entry.id.startsWith('pack:')) return api.pack.read(file);
  // Lo importado del Explorador vive en la carpeta de la app, con las tomas y
  // los bounces: ya es un sample nuestro y se lee por donde se leen esos.
  if (entry.id.startsWith('recording:')) return api.recording.read(file);
  return api.library.read(file);
}

/**
 * La ruta con esquema que se guarda en el proyecto (y con la que rehidrata):
 * `factory:`/`pack:`/`user:`/`recording:`. También la usa el compositor para
 * leer un sonido de la librería que se pide como referencia.
 */
export function pathOf(entry: SoundEntry, file: string): string {
  if (entry.id.startsWith('user:')) return `user:${file}`;
  if (entry.id.startsWith('pack:')) return `pack:${file}`;
  if (entry.id.startsWith('recording:')) return `recording:${file}`;
  return `factory:${file}`;
}

/**
 * El nombre del que el auto-mapa saca la nota.
 *
 * Normalmente el del ARCHIVO: el de la entrada puede venir ya bonito y sin la
 * nota (`Piano Suave` contra `Piano_C3.wav`). Con lo importado del Explorador
 * es al revés — el archivo se guarda con un nombre de contenido
 * (`importado-<hash>.wav`) para que dos `kick.wav` distintos no se pisen, y ese
 * nombre no solo no dice la nota: engaña, porque un hash en hexadecimal está
 * lleno de letras que son notas y de números que parecen octavas. El nombre que
 * traía el archivo viaja en `name`.
 */
export function autoMapNameOf(entry: SoundEntry): string {
  if (entry.id.startsWith('recording:')) return entry.name;
  return entry.file || entry.name;
}

/** Lee los bytes de la grabación PRINCIPAL de un sonido y la sube al kernel. */
export async function loadIntoEngine(entry: SoundEntry): Promise<ArrayBuffer> {
  const session = soundLoadSession();
  const bytes = await readEntryFile(entry, entry.file);
  session.check();
  await engine.loadSample(entry.id, bytes, session.isCurrent);
  session.check();
  return bytes;
}

/**
 * Mantiene el audio vivo hasta mandar el preview; el kernel protege la voz desde
 * ahí. `fitFor` decide, con el audio ya leído, cómo suena un loop (PRO-06).
 */
export async function previewSound(
  entry: SoundEntry,
  gain: number,
  isRequested: () => boolean,
  fitFor?: (bytes: ArrayBuffer, duration: number) => Promise<{ fit: PreviewFit; gain?: number }>,
): Promise<boolean> {
  const session = soundLoadSession();
  const isCurrent = () => session.isCurrent() && isRequested();
  let played = false;
  try {
    return await withPinnedSamples([entry.id], async () => {
      if (!isCurrent()) return false;
      await ensureAudioReady();
      if (!isCurrent()) return false;
      const bytes = await readEntryFile(entry, entry.file);
      if (!isCurrent()) return false;
      const { duration } = await engine.loadSample(entry.id, bytes, isCurrent);
      if (!isCurrent()) return false;
      if (fitFor) {
        const how = await fitFor(bytes, duration);
        if (!isCurrent()) return false;
        engine.previewSample(entry.id, how.gain ?? gain, how.fit);
      } else {
        engine.previewSample(entry.id, gain);
      }
      played = true;
      return true;
    });
  } catch (error) {
    // Cerrar el Browser, otro clic o reemplazar el proyecto también retiran
    // la propiedad de los errores de init/lectura/decodificación pendientes.
    if (isCurrent()) throw error;
    return false;
  } finally {
    if (!played) {
      // Ya se soltó NUESTRO pin; el proyecto vigente y otros consumidores
      // conservan los suyos. Un barrido fallido no tapa el error original.
      try { collectWorkletSamples(engine, store.project); } catch { /* mejor esfuerzo */ }
    }
  }
}

/**
 * Duración real del sonido, en segundos.
 *
 * `entry.durationSec` es 0 en todo lo de "Tus carpetas" hasta que la cola de
 * análisis —perezosa y de uno en uno— le llega. Arrastrar a la playlist uno que
 * aún no había tocado dejaba un clip de 0,25 beats: de un loop de cuatro
 * segundos sonaban 125 ms. El motor acaba de decodificarlo aquí al lado, así
 * que la duración de verdad la tiene él.
 */
async function realDuration(
  declared: number,
  sampleId: string,
  bytes: ArrayBuffer,
  session: SoundLoadSession,
): Promise<number> {
  session.check();
  if (declared > 0) return declared;
  try {
    const { duration } = await engine.loadSample(sampleId, bytes, session.isCurrent);
    session.check();
    return duration;
  } catch (error) {
    if (error instanceof SampleLoadCancelledError) throw error;
    session.check();
    return declared;
  }
}

/** Una grabación concreta, ya leída y subida al kernel. */
export interface LoadedPart {
  /** La grabación tal como la declara el manifest. */
  sample: SoundSample;
  /** Id con el que vive en el kernel y en el proyecto. */
  id: string;
  bytes: ArrayBuffer;
}

/** Un sonido ya leído de disco, con TODAS sus grabaciones. */
export interface LoadedSound {
  entry: SoundEntry;
  parts: LoadedPart[];
}

/**
 * La grabación principal: la que se escucha, la que se coloca en la playlist y
 * la que se queda en `sampleId` cuando el canal es multisample (quitar el
 * keymap devuelve el canal a un sonido, no a nada).
 */
function mainPart(loaded: LoadedSound): LoadedPart {
  return loaded.parts.find((p) => p.sample.file === loaded.entry.file) ?? loaded.parts[0]!;
}

/** Una lectura de disco de las que reparte `loadAll`, con el id que le toca. */
interface LoadJob {
  /** Índice de su entrada en el grupo. */
  at: number;
  sample: SoundSample;
  /** Id con el que va a vivir en el kernel y en el proyecto. */
  id: string;
}

/**
 * Las lecturas que hace falta hacer para un grupo, aplanadas y con su id.
 *
 * Se aplana antes de repartir el trabajo para que el límite cuente lecturas de
 * VERDAD: un instrumento de tres grabaciones son tres viajes al disco, no uno,
 * y contarlo como uno dejaba doce lecturas en vuelo cuando el límite decía
 * cuatro.
 *
 * Va aparte de `loadAll` porque la lista de ids se necesita ANTES de subir nada
 * —es lo que sujeta `withLoadedSounds`—, y sacarla de aquí en vez de repetir la
 * enumeración evita la única forma de que esa sujeción proteja ids distintos de
 * los que se suben.
 */
function loadJobs(entries: readonly SoundEntry[]): LoadJob[] {
  const jobs: LoadJob[] = [];
  entries.forEach((entry, at) => {
    for (const sample of entrySamples(entry)) {
      jobs.push({ at, sample, id: sampleIdFor(entry, sample.file) });
    }
  });
  return jobs;
}

/** Sube al kernel un grupo de sonidos con todas sus grabaciones, de cuatro en cuatro y en orden. */
async function loadAll(entries: readonly SoundEntry[], jobs: LoadJob[], session: SoundLoadSession): Promise<LoadedSound[]> {
  const out: LoadedSound[] = entries.map((entry) => ({ entry, parts: [] }));
  const done = await mapLimited(jobs, LOAD_LIMIT, async ({ at, sample, id }) => {
    session.check();
    const entry = entries[at]!;
    const bytes = await readEntryFile(entry, sample.file);
    session.check();
    await engine.loadSample(id, bytes, session.isCurrent);
    session.check();
    return { at, part: { sample, id, bytes } };
  });
  // `mapLimited` conserva el orden, así que las grabaciones de cada
  // instrumento vuelven en el orden en que las declara el manifest.
  for (const { at, part } of done) out[at]!.parts.push(part);
  return out;
}

/**
 * Carga un grupo y lo mantiene SUJETO mientras `run` decide qué hacer con él.
 *
 * Es la única puerta a `loadAll`, y eso es la mitad del arreglo: el hueco no
 * estaba dentro de `loadAll` sino a los dos lados, así que una función que
 * cargue y devuelva deja el agujero abierto por construcción. Lo que hay entre
 * subir y registrar, en las tres rutas que cargan sonidos (sampler, keymap,
 * clip de audio):
 *
 *  - dentro de `loadAll`, el propio reparto de cuatro en cuatro — el sample 1
 *    ya está en el kernel mientras se leen del disco el 5 y el 6, y nada lo
 *    nombra todavía;
 *  - `registerCommands`, que hace un `sha1Hex` (o sea un `crypto.subtle.digest`)
 *    y un `realDuration` POR grabación: un piano de treinta muestras son treinta
 *    cesiones del hilo con las treinta ya subidas;
 *  - y el reparto del keymap o el cálculo de longitudes, hasta el `dispatch`.
 *
 * Un `collectSessionSamples()` en cualquiera de esos puntos —el Ctrl+Z de
 * `useShortcuts` lo llama— le dice al motor que suelte todo lo subido: el
 * sampler nace mudo o el keymap con zonas sin audio, y no se vuelve a subir en
 * esta sesión porque quien lo iba a hacer ya pasó.
 *
 * Los ids se sujetan ANTES de empezar a leer, no según van subiendo, para que
 * una lectura que revienta a mitad no deje sujeto lo que ya subió: el `finally`
 * suelta la lista entera, igual de larga que si hubiera terminado.
 */
async function withLoadedSounds<T>(
  entries: readonly SoundEntry[],
  run: (loaded: LoadedSound[], session: SoundLoadSession) => Promise<T>,
): Promise<T> {
  const session = soundLoadSession();
  const jobs = loadJobs(entries);
  // Los ids salen de `loadJobs` antes de leer nada, y el envoltorio los suelta
  // todos en su `finally`: una lectura que revienta a mitad no deja sujeto lo
  // que ya subió, igual de larga la lista que si hubiera terminado.
  try {
    return await withPinnedSamples(
      jobs.map((job) => job.id),
      async () => {
        const loaded = await loadAll(entries, jobs, session);
        session.check();
        return run(loaded, session);
      },
    );
  } catch (error) {
    // mapLimited ya terminó TODOS los workers y el finally soltó nuestros pins.
    // Recolectar contra el proyecto actual conserva muestras registradas y las
    // que otro consumidor aún sujeta; descargar por id rompería esa propiedad.
    try {
      collectWorkletSamples(engine, store.project);
    } catch {
      // Un fallo del recolector no debe sustituir el error original de carga.
    }
    session.check();
    throw error;
  }
}

/**
 * Los `registerSample` que hacen falta para un grupo, sin repetir.
 *
 * El `seen` no sobra: dentro de un lote el proyecto todavía no ha cambiado
 * —los comandos no se han despachado—, así que dos entradas del mismo sonido
 * pasarían las dos la comprobación y el batch llevaría el sample dos veces.
 */
async function registerCommands(loaded: readonly LoadedSound[], session: SoundLoadSession): Promise<Command[]> {
  const seen = new Set<string>();
  const out: Command[] = [];
  for (const sound of loaded) {
    for (const part of sound.parts) {
      if (seen.has(part.id)) continue;
      seen.add(part.id);
      out.push(...(await registerPart(sound.entry, part, session)));
      session.check();
    }
  }
  return out;
}

/** registerSample si el proyecto aún no conoce esta grabación. */
async function registerPart(entry: SoundEntry, part: LoadedPart, session: SoundLoadSession): Promise<Command[]> {
  session.check();
  if (store.project.samples[part.id] !== undefined) return [];
  const hash = (await sha1Hex(part.bytes)) ?? part.id;
  session.check();
  const duration = await realDuration(part.sample.durationSec, part.id, part.bytes, session);
  session.check();
  const sample: SampleRef = {
    id: part.id,
    // El mismo nombre que le pone el compositor (`takeName` de la librería).
    name: takeName(entry, part.sample),
    path: pathOf(entry, part.sample.file),
    hash,
    // La de verdad, no la que traiga la entrada: lo de "Tus carpetas" llega con
    // 0 hasta que la cola de análisis pasa por ahí.
    duration,
  };
  return [{ type: 'registerSample', sample }];
}

/** Otro drop pudo registrar el mismo sonido durante hash/duración. Duplicar
 * ese alta haría que su undo desregistrara el sample que usa el primer drop. */
function keepNewRegistration(command: Command): boolean {
  return command.type !== 'registerSample' || store.project.samples[command.sample.id] === undefined;
}

/**
 * Las zonas de una grabación del pack: su tecla y su franja de fuerza.
 *
 * Las dos salen del manifest y ninguna se adivina. El pack SABE a qué nota y
 * con qué pulsación se grabó cada toma; leer la nota del nombre del archivo
 * sería tirar un dato cierto por uno probable, y repartir las franjas a partes
 * iguales por el ORDEN en que llegan daría lo mismo hoy y dependería de ese
 * orden mañana.
 *
 * Sin franja declarada —los packs del usuario, y cualquier pack anterior a las
 * capas— la zona coge la fuerza entera y el instrumento se reparte solo por
 * teclas, exactamente como antes.
 */
function zonaDeToma(part: LoadedPart): KeymapZone {
  return createKeymapZone(part.id, {
    keyRoot: part.sample.rootMidi,
    velLow: part.sample.velLow ?? 0,
    velHigh: part.sample.velHigh ?? 1,
  });
}

/**
 * El keymap de un instrumento con varias grabaciones, o `undefined` si trae
 * una sola (y entonces el canal es el sampler de un sample de siempre).
 *
 * Se exporta porque es puro y porque es LA decisión de esta ruta: cómo cae en
 * el teclado el instrumento que sueltas. Todo lo que lo rodea habla con el
 * kernel y con el store, así que esto es lo único que se puede mirar de cerca.
 */
export function keymapOf(sound: LoadedSound): KeymapZone[] | undefined {
  if (sound.parts.length < 2) return undefined;
  // `spreadKeymapRanges` reparte por RAÍCES distintas, no por zonas: las dos
  // capas de una nota comparten su trozo de teclado y se separan por fuerza.
  return normalizeKeymap(spreadKeymapRanges(sound.parts.map(zonaDeToma)));
}

/**
 * Lo que un canal recibe de un sonido: lo mismo si nace con él o si se lo
 * cambian. El kernel resuelve la voz por `Channel.sampleId`, así que tiene que ser
 * el id con el que `engine.loadSample` lo subió (el del manifest). Un instrumento
 * con varias grabaciones entra YA montado como multisample: es la diferencia
 * entre un piano y una muestra de piano estirada por todo el teclado.
 */
function soundFor(sound: LoadedSound): ChannelSound {
  const keymap = keymapOf(sound);
  return {
    sampleId: mainPart(sound).id,
    name: sound.entry.name,
    ...(keymap ? { keymap } : null),
    params: playingParams(sound.entry, keymap !== undefined),
  };
}

/** Lo que dura una prueba de sonidos en un canal: se escuchan, y es un solo deshacer. */
const SWAP_WINDOW_MS = 60_000;

/**
 * Pone otro sonido en un canal sin tocar sus notas ni su mezcla (PRO-07). Los
 * cambios seguidos en el mismo canal son UN deshacer. `stillWanted` se mira con el
 * sonido ya cargado: si entre medias se pidió otro, este no llega a entrar.
 */
export async function swapChannelSound(
  channelId: Id,
  entry: SoundEntry,
  stillWanted: () => boolean = () => true,
): Promise<void> {
  await withLoadedSounds([entry], async (loaded, session) => {
    const registered = await registerCommands(loaded, session);
    session.check();
    if (!stillWanted()) return;
    const name = localizedDefaultName(store.project.channels[channelId]?.name ?? '');
    const swap = swapSoundCommands(store.project, channelId, soundFor(loaded[0]!));
    if (swap.length === 0) throw new Error(tr('El canal de destino ya no existe.', 'The target channel no longer exists.'));
    const label = tr(`Cambiar el sonido de «${name}»`, `Change the sound of “${name}”`);
    store.dispatch(
      { type: 'batch', label, commands: [...registered.filter(keepNewRegistration), ...swap] },
      { label, mergeKey: `swap:${channelId}`, mergeWindowMs: SWAP_WINDOW_MS },
    );
  });
}

/** Doble clic o drop en el rack: canal sampler nuevo por el bus de comandos. */
export async function addSamplerChannel(
  entry: SoundEntry,
  options: AddSamplerChannelsOptions = {},
): Promise<void> {
  return addSamplerChannels([entry], options);
}

/**
 * Opciones del alta de samplers: ruteo y origen/etiqueta del historial.
 *
 * Las usa el puente de Claude (`load_sample`) para que los canales Y su pista
 * de mixer entren en UN solo dispatch: con origin 'claude' el cambio es
 * deshacible con `undo('claude')`, y el ruteo va dentro del mismo comando en
 * vez de ser una segunda entrada aparte. La UI las omite y todo queda como
 * siempre (origin 'local').
 */
export interface AddSamplerChannelsOptions {
  /** Dónde se soltaron en el rack (por defecto, al final). */
  at?: ChannelDropTarget;
  /** Pista de mixer a la que van TODOS los canales creados. */
  mixerTrack?: number;
  /** Origen del historial (por defecto 'local', el del usuario). */
  origin?: string;
  /** Etiqueta del paso de historial. */
  label?: string;
}

/**
 * Varios sonidos al rack de una vez: un canal por sonido, en UN solo deshacer.
 *
 * Que sea un solo deshacer no es cosmética: soltar ocho piezas de batería y
 * tener que darle ocho veces a Ctrl+Z para volver atrás es lo que hace que la
 * gente no use el arrastre múltiple.
 */
export async function addSamplerChannels(
  entries: readonly SoundEntry[],
  options: AddSamplerChannelsOptions = {},
): Promise<void> {
  if (entries.length === 0) return;
  await withLoadedSounds(entries, async (loaded, session) => {
    const commands: Command[] = await registerCommands(loaded, session);
    session.check();

    let count = store.project.channelOrder.length;
    const place = newChannelPlace(store.project, options.at ?? { kind: 'loose' });
    let lastId: Id | null = null;
    /** Inserts ya dados en este lote (aún no despachados). */
    const taken = new Set<number>();
    for (const [n, sound] of loaded.entries()) {
      const { entry } = sound;
      const { sampleId, name, keymap, params } = soundFor(sound);
      const channel = createChannel('sampler', count++, name);
      channel.sampleId = sampleId;
      Object.assign(channel.params, params);
      if (keymap) channel.keymap = keymap;
      if (place.groupId) channel.groupId = place.groupId;
      if (entry.gainSuggestion !== undefined) {
        channel.volume = Math.min(2, entry.gainSuggestion);
      }
      // El ruteo va en el MISMO comando que la creación: si se pidió una pista,
      // el canal nace ya en ella y el paso de undo es uno solo.
      if (options.mixerTrack !== undefined) channel.mixerTrack = options.mixerTrack;
      // C-10: con «Cada canal a su insert» encendido, lo cargado desde el
      // Browser nace en su pista libre (antes, siempre en el Master), en el
      // mismo comando: un solo deshacer.
      else routeNewChannel(store.project, channel, taken);
      commands.push({ type: 'addChannel', channel, index: place.index + n });
      lastId = channel.id;
    }

    const label =
      options.label ??
      (entries.length === 1
        ? tr(`Añadir sampler "${entries[0]!.name}"`, `Add sampler "${entries[0]!.name}"`)
        : tr(`Añadir ${entries.length} samplers`, `Add ${entries.length} samplers`));
    const currentCommands = commands.filter(keepNewRegistration);
    store.dispatch(
      currentCommands.length === 1 ? currentCommands[0]! : { type: 'batch', label, commands: currentCommands },
      { label, ...(options.origin !== undefined ? { origin: options.origin } : {}) },
    );
    stopPreview();
    // Igual que el rack: el último canal añadido queda seleccionado.
    if (lastId !== null) useUiStore.setState({ pianoRollChannelId: lastId });
  });
}

/**
 * Drop de uno o varios sonidos sobre el keymap de un canal: sube los samples,
 * los registra y añade sus zonas, con las notas leídas de los nombres.
 *
 * Las zonas nuevas se reparten ENTRE ELLAS y con las que ya había: soltar seis
 * muestras más sobre un piano de doce tiene que dejar un piano de dieciocho
 * bien repartido, no seis zonas encima tapando lo anterior.
 */
export async function addKeymapZones(
  channelId: Id,
  entries: readonly SoundEntry[],
  options: AutoMapOptions = {},
): Promise<KeymapDropResult> {
  const channel = store.project.channels[channelId];
  if (!channel || entries.length === 0) return { added: 0, unreadable: [], dropped: 0 };

  return withLoadedSounds(entries, async (loaded, session) => {
    const commands: Command[] = await registerCommands(loaded, session);
    session.check();
    const current = store.project.channels[channelId];
    if (!current) throw new Error(tr('El canal de destino ya no existe.', 'The target channel no longer exists.'));

    // Lo que el pack YA SABE no se adivina. Un instrumento del manifest trae la
    // nota de cada grabación escrita; leerla del nombre del archivo sería
    // cambiar un dato cierto por uno probable, y el desplazamiento de octavas
    // —que existe para arreglar librerías con otra convención— lo movería de su
    // sitio. Lo que no la trae sí pasa por el auto-mapa.
    const sabidas: KeymapZone[] = [];
    const adivinar: { id: Id; name: string }[] = [];
    for (const sound of loaded) {
      if (sound.entry.samples && sound.entry.samples.length > 0) {
        for (const part of sound.parts) sabidas.push(zonaDeToma(part));
      } else {
        // El auto-mapa necesita el NOMBRE DEL ARCHIVO, que es donde va la nota;
        // el de la entrada puede venir ya bonito y sin ella. De una ruta solo
        // mira el último tramo — la nota no está en el nombre de la carpeta.
        adivinar.push({ id: mainPart(sound).id, name: autoMapNameOf(sound.entry) });
      }
    }
    const { zones: adivinadas, unreadable } =
      adivinar.length > 0
        ? autoMapKeymap(adivinar, options)
        : { zones: [] as KeymapZone[], unreadable: [] as string[] };
    const zones = [...sabidas, ...adivinadas];
    if (zones.length === 0) return { added: 0, unreadable, dropped: 0 };

    // El tope se aplica ANTES de repartir, no después. Repartir y luego recortar
    // dejaba el teclado con agujeros: los rangos se habían calculado contando
    // con zonas que después desaparecían. Y se recorta por el final, así que lo
    // que ya estaba en el canal se conserva — quien acaba de soltar sabe que ha
    // soltado de más, pero no espera perder lo de antes.
    const all = [...(current.keymap ?? []), ...zones];
    const dropped = Math.max(0, all.length - MAX_KEYMAP_ZONES);
    // Las que ya estaban conservan su raíz y su ganancia; lo que se recalcula
    // son los rangos, que es lo que cambia al entrar gente nueva.
    const merged = spreadKeymapRanges(all.slice(0, MAX_KEYMAP_ZONES));
    commands.push({
      type: 'patchChannel',
      channelId,
      patch: { keymap: normalizeKeymap(merged) ?? [] },
    });

    const added = zones.length - dropped;
    const label = tr(`${current.name}: ${added} muestra(s) al keymap`, `${current.name}: ${added} sample(s) to the keymap`);
    const currentCommands = commands.filter(keepNewRegistration);
    store.dispatch(
      currentCommands.length === 1 ? currentCommands[0]! : { type: 'batch', label, commands: currentCommands },
      { label },
    );
    return { added, unreadable, dropped };
  });
}

/** Qué pasó al soltar un grupo de muestras sobre un keymap. */
export interface KeymapDropResult {
  /** Zonas que entraron de verdad. */
  added: number;
  /** Nombres de los que no se supo leer la nota (se quedan fuera). */
  unreadable: string[];
  /** Zonas que no cupieron bajo el tope del keymap. */
  dropped: number;
}

/** Nombres que se listan enteros antes de resumir el resto. */
const MAX_LISTED = 4;

/**
 * Lo que se le dice a quien acaba de soltar un montón de muestras.
 *
 * Las tres cosas que pueden pasar se cuentan las tres, y a la vez: en un drop
 * de treinta muestras es perfectamente normal que entren veinte, que ocho no
 * traigan nota legible y que dos no quepan. Decir solo la primera —"20
 * muestras al keymap"— deja diez desaparecidas sin explicación, y eso se
 * descubre tocando el instrumento y encontrando huecos.
 */
export function describeKeymapDrop(result: KeymapDropResult): string {
  const parts: string[] = [];
  if (result.added > 0) {
    parts.push(
      tr(
        `${result.added} muestra${result.added === 1 ? '' : 's'} al keymap.`,
        `${result.added} sample${result.added === 1 ? '' : 's'} to the keymap.`,
      ),
    );
  }
  if (result.unreadable.length > 0) {
    const shown = result.unreadable.slice(0, MAX_LISTED).join(', ');
    const rest = result.unreadable.length - MAX_LISTED;
    parts.push(
      tr(
        `No he sabido leer la nota de ${result.unreadable.length}: ${shown}` +
          `${rest > 0 ? ` y ${rest} más` : ''}. Ponlas a mano abajo.`,
        `Couldn't read the note of ${result.unreadable.length}: ${shown}` +
          `${rest > 0 ? ` and ${rest} more` : ''}. Set them by hand below.`,
      ),
    );
  }
  if (result.dropped > 0) {
    parts.push(
      tr(
        `${result.dropped} no cabían: el keymap admite ${MAX_KEYMAP_ZONES} zonas.`,
        `${result.dropped} didn't fit: the keymap holds ${MAX_KEYMAP_ZONES} zones.`,
      ),
    );
  }
  return parts.length > 0 ? parts.join(' ') : tr('No ha entrado ninguna muestra.', 'No samples went in.');
}

/**
 * Varios sonidos a la playlist: uno detrás de otro en la misma pista, desde
 * donde se soltaron, en un solo deshacer.
 *
 * Uno detrás de otro y no apilados en el mismo punto: soltar cuatro trozos de
 * una voz picada, o cuatro compases de un loop, es montar una secuencia. Cada
 * uno arranca donde acaba el anterior con su longitud REAL, así que no se
 * cuadran a la rejilla — si las piezas son de compás exacto ya caen en su
 * sitio, y si no lo son, moverlas a una rejilla las descolocaría.
 */
export async function addAudioClips(
  entries: readonly SoundEntry[],
  trackId: Id,
  startBeat: number,
  setup: readonly Command[] = [],
): Promise<void> {
  if (entries.length === 0) return;
  // `setup` (crear o renombrar la pista, ver `planBeatImport`) va DENTRO del
  // mismo dispatch que los clips: un solo deshacer para «poner el loop». Si
  // crea la pista de destino, esa pista todavía no está en el proyecto.
  const pendingTrack = setup.find(
    (c): c is Extract<Command, { type: 'addPlaylistTrack' }> => c.type === 'addPlaylistTrack' && c.track.id === trackId,
  )?.track;
  const target = store.project.playlistTracks[trackId] ?? pendingTrack;
  if (!target) throw new Error(tr('La pista de destino ya no existe.', 'The target track no longer exists.'));
  const arrangementId = target.arrangementId;
  const session = soundLoadSession();
  const placed = await withLoadedSounds(entries, async (loaded, loadSession) => {
    const commands: Command[] = await registerCommands(loaded, loadSession);
    loadSession.check();

    const durations: number[] = [];
    for (const sound of loaded) {
      const part = mainPart(sound);
      durations.push(await realDuration(part.sample.durationSec, part.id, part.bytes, loadSession));
      loadSession.check();
    }
    const current = store.project.playlistTracks[trackId] ?? pendingTrack;
    if (!current || current.arrangementId !== arrangementId || !store.project.arrangements[arrangementId]) {
      throw new Error(tr('La pista o el arreglo de destino ya no existe.', 'The target track or arrangement no longer exists.'));
    }
    const tempo = store.project.tempo;

    const clips: Clip[] = [];
    let at = startBeat;
    for (const [index, sound] of loaded.entries()) {
      // En la playlist va la grabación PRINCIPAL: un clip de audio es un trozo
      // de sonido, no un instrumento. El keymap es cosa del canal.
      const part = mainPart(sound);
      const lengthBeats = Math.max(0.25, (durations[index]! * tempo) / 60);
      clips.push({
        id: newId(),
        kind: 'audio',
        playlistTrackId: trackId,
        start: at,
        length: lengthBeats,
        muted: false,
        sampleId: part.id,
        audioOffset: 0,
        audioGain: Math.min(2, sound.entry.gainSuggestion ?? 1),
      });
      at += lengthBeats;
    }

    const label =
      entries.length === 1
        ? tr(`Colocar audio "${entries[0]!.name}"`, `Place audio "${entries[0]!.name}"`)
        : tr(`Colocar ${entries.length} audios`, `Place ${entries.length} audio clips`);
    commands.push({ type: 'addClips', clips });
    const currentCommands = [...setup, ...commands.filter(keepNewRegistration)];
    store.dispatch(
      currentCommands.length === 1 ? currentCommands[0]! : { type: 'batch', label, commands: currentCommands },
      { label },
    );

    // El loop ya está en el tema: que no suene dos veces.
    stopPreview();
    // Ya registrados por el dispatch: se guardan las referencias para medirlos
    // cuando el clip esté en pantalla.
    const out: PlacedAudioClip[] = [];
    for (const [index, sound] of loaded.entries()) {
      if (store.project.samples[mainPart(sound).id]) {
        const heard = heardOf(sound.entry.id);
        out.push({
          entryName: sound.entry.name,
          clipId: clips[index]!.id,
          category: sound.entry.category,
          ...(heard ? { heard } : null),
        });
      }
    }
    return out;
  });

  // Lo que pasa después —analizar, cuadrar al proyecto o, si está vacío,
  // ofrecer usar el tempo del loop— vive en `state/flow-match.ts`: soltar en
  // la Playlist e «Importar audio» llegan los dos aquí y salen por la MISMA
  // tubería. Sin `await`: el clip tiene que aparecer ya.
  const announce = placed.length === 1;
  const placedTogether = placed.map((p) => p.clipId);
  for (const item of placed) {
    void handlePlacedAudio(item, { placedTogether, announce, isCurrent: session.isCurrent }).catch(() => {
      // El cuadre es opcional: un fallo aquí nunca deshace el clip colocado.
    });
  }
}

/**
 * Doble clic en un loop del Navegador: a la Playlist, en el cursor, por la
 * MISMA tubería que soltarlo allí (`addAudioClips` → `handlePlacedAudio`), así
 * que se cuadra igual que al arrastrarlo. Dónde cae lo decide
 * `planBeatImport`, como en Archivo → Importar audio: con la playlist vacía,
 * compás 1 de la pista «Beat»; si no, el cursor en una pista libre. Pista y
 * clip entran en un solo deshacer. Deja la Playlist abierta para que se vea.
 */
export async function placeInPlaylist(entry: SoundEntry): Promise<void> {
  const ui = useUiStore.getState();
  // El cursor de la canción; en modo patrón el de la playlist no se ve.
  const caret = ui.playMode === 'song' ? ui.positionBeats : 0;
  const plan = planBeatImport(store.project, caret);
  await addAudioClips([entry], plan.trackId, plan.startBeat, plan.setup);
  useUiStore.getState().openWindow('playlist');
}

/**
 * Sube al kernel todos los samples que el proyecto referencia (tras abrir un
 * .orbit o recuperar un autosave, el kernel arranca vacío y los samplers y
 * clips de audio no sonarían): pack de fábrica y grabaciones. Mejor esfuerzo:
 * lo que falle no tumba el resto — pero SÍ se devuelve, porque quien abrió
 * "desde una plantilla" necesita saber qué faltó en vez de heredar un canal
 * mudo sin explicación. Lo que falta también se publica aquí mismo
 * (`state/missing-samples.ts`: el aviso, los clips marcados y «Buscar
 * carpeta…»), así que quien abre un .orbit puede descartarlo con `void`.
 *
 * Esto resuelve SOLO por ruta local, así que no vale para colaboración: en la
 * máquina del otro las rutas `user:`/`recording:` no existen. Ese caso lo lleva
 * collab/sample-sync.ts, que además busca el contenido publicado en la sala por
 * hash y sube lo nuestro. Si añades una vía nueva de registro de samples, la
 * cubre sola: reconcilia el proyecto entero, no comandos sueltos.
 */
export async function rehydrateSamples(): Promise<SampleRef[]> {
  const session = soundLoadSession();
  const missing: SampleRef[] = [];
  for (const ref of Object.values(store.project.samples)) {
    if (!session.isCurrent()) return [];
    const { path, hash } = ref;
    const isCurrent = () => session.isCurrent() &&
      store.project.samples[ref.id]?.path === path && store.project.samples[ref.id]?.hash === hash;
    try {
      const bytes = await readSampleBytes(path);
      if (!isCurrent()) continue;
      if (bytes) await engine.loadSample(ref.id, bytes, isCurrent);
      else missing.push(ref);
    } catch {
      // sample no disponible en esta máquina
      if (isCurrent()) missing.push(ref);
    }
  }
  if (!session.isCurrent()) return [];
  // Y lo del proyecto ANTERIOR, que ya no lo usa nadie, que lo suelte el
  // worklet. Este es el sitio porque por aquí pasan las cuatro puertas que
  // cambian el proyecto entero —abrir un `.orbit`, recuperar el autosave,
  // restaurar una versión y arrancar desde plantilla—, que es justo el caso en
  // que se queda colgado el audio del proyecto de antes.
  //
  // Va DESPUÉS del bucle a propósito: primero se sube lo que hace falta ahora y
  // solo entonces se suelta el resto. Al revés, un sample compartido entre los
  // dos proyectos se soltaría para volver a leerse del disco a continuación.
  collectWorkletSamples(engine, store.project);
  reportMissingSamples(missing);
  return missing;
}

/**
 * Recolección EN SESIÓN: además de pedirle al worklet que suelte lo que
 * sobra, DESREGISTRA los samples que ya no usa ningún canal, slicer, zona de
 * keymap ni clip de audio — pero solo los que además ningún undo, redo ni
 * rama archivada puede volver a nombrar. Sin esa segunda condición,
 * `unregisterSample` justo después de `removeChannel` desregistraría el
 * sample que ese mismo borrado acaba de dejar suelto, y deshacerlo devolvería
 * un canal mudo (ver auditoría v3.5, tarea db8986f2 / ac6c9c8f).
 *
 * Es la mitad que le faltaba a `rehydrateSamples()`: aquella libera memoria
 * al REEMPLAZAR el proyecto entero (abrir un `.orbit`, plantilla, autosave,
 * restaurar versión), donde el proyecto anterior ya no tiene historial que
 * proteger nada — su undo se tiró con él. Esta libera memoria DENTRO de la
 * MISMA sesión —borrar un canal, deshacer, rehacer—, donde sí hay que
 * respetar la ventana de undo: el sample que se acaba de soltar sigue vivo en
 * el inverso de ESE mismo cambio (`restoreChannel` guarda el canal entero,
 * `sampleId` incluido) hasta que esa entrada cae del historial (tope de 500)
 * o de la rama en la que quedó archivada.
 *
 * El desregistro se despacha como un comando normal —así llega igual a los
 * demás clientes de una sala en vez de que cada uno decida por su cuenta y
 * los registros de samples diverjan entre ellos— pero con origin `'gc'` y NO
 * `'local'`: el bus archiva el futuro (`redoStack`) de un origen entero cada
 * vez que dispatch ve un comando nuevo de ESE origen, para poder ofrecerlo
 * luego como rama. Despachar esto como `'local'` justo después de un
 * Ctrl+Z archivaría el propio redo que el usuario acaba de dejar pendiente
 * SOLO por la casualidad de que hubiera un huérfano de sesiones anteriores
 * esperando su turno — rompería "deshacer y volver a rehacer" sin que el
 * usuario hiciera nada más. `'gc'` no es `'local'` (no le toca su redo) y no
 * es `remote:*` (sí se re-anexa al log de colaboración, ver `command-log.ts`).
 */
export function collectSessionSamples(): void {
  const project = store.project;
  const orphaned: string[] = [];
  for (const [id, count] of countSampleRefs(project)) {
    // `sampleIsUsed(count, false)` ignora el registro: cuenta solo canales,
    // slicers, zonas de keymap y clips. `registered` aparte, porque un
    // sample sin ninguna de esas referencias pero SIN registrar no es un
    // huérfano de este caso — no hay nada que desregistrar.
    if (count.registered && !sampleIsUsed(count, false)) orphaned.push(id);
  }
  const releasable = store.unreachableIds(orphaned);
  if (releasable.length > 0) {
    const commands: Command[] = releasable.map((sampleId) => ({
      type: 'unregisterSample',
      sampleId,
    }));
    const label =
      releasable.length === 1
        ? tr('Liberar sample sin uso', 'Free unused sample')
        : tr(`Liberar ${releasable.length} samples sin uso`, `Free ${releasable.length} unused samples`);
    store.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      { label, origin: 'gc' },
    );
  }
  collectWorkletSamples(engine, store.project);
}
