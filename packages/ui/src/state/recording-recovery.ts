/**
 * Recuperación de una toma que la app no llegó a cerrar.
 *
 * El diario (`state/recording-journal.ts`) deja PCM crudo en disco. Al
 * arrancar se listan los diarios huérfanos y se ofrece el más reciente que de
 * verdad se perdió (ver `take-journal.ts` para lo que NO se ofrece): se
 * convierte a WAV, se guarda en `recordings/` y, si el proyecto abierto es el
 * mismo en que se grabó, se inserta en una pista «Toma recuperada» en un solo
 * undo. Si el proyecto no coincide, el WAV queda en recordings y se dice el
 * nombre — el audio no se pierde, que es lo único irrepetible.
 *
 * Toma IMPRESA (docs/AUTOTUNE.md §3.3): si la ruta grababa con efectos de
 * entrada, el diario trae también la impresa (alineada) y la cadena. Se
 * recuperan las dos como al grabar: el clip suena con la impresa, la cruda
 * queda registrada y la `PrintedTake` las une (para «Usar la voz cruda»). Si
 * la cadena no se puede reconstruir, el clip sigue siendo la impresa y la cruda
 * queda como sample del proyecto, y el aviso lo dice.
 */

import {
  createPlaylistTrack,
  newId,
  type Clip,
  type Command,
  type SampleRef,
  tr,
} from '@orbit/core';
import { encodeWav } from '@orbit/engine';
import { create } from 'zustand';
import { sha1Hex } from '../browser/sound-actions';
import { store } from './app';
import { latencyBeats, placeRecordedClip } from './input-latency';
import { RECORDER_TOAST, useRecorderStore } from './recorder';
import {
  printedTakeCommands,
  rawTakeName,
  recoveredVersions,
  recoveryPrintedNote,
  type StereoTake,
} from './printed-capture';
import { activeRecordingJournalId } from './recording-journal';
import { JOURNAL_LIVE_MS, journalInProject, journalSampleId, pickRecoveryOffer } from './take-journal';
import { toast } from './toasts';
import { heightForTakeLanes, recordedTakeSegments } from './take-stack';

interface RecoveryState {
  /** El diario huérfano más reciente, si hay. */
  offer: JournalInfo | null;
  /** Hay un diario tan reciente que aún no se sabe si se perdió: se mira otra vez enseguida. */
  waiting: boolean;
  busy: boolean;
  error: string | null;
}

export const useTakeRecovery = create<RecoveryState>(() => ({
  offer: null,
  waiting: false,
  busy: false,
  error: null,
}));

/**
 * ¿Hay una toma interrumpida que ofrecer, o puede haberla? Al reabrir enseguida
 * el cartel tarda unos segundos en salir: sin contar esa espera, la pantalla de
 * inicio se ponía delante y lo tapaba.
 */
export function isTakeRecoveryPending(): boolean {
  const { offer, waiting } = useTakeRecovery.getState();
  return offer !== null || waiting;
}

/** ¿Ya se miró en este renderer? Ofrecer es cosa del arranque, una vez. */
let checked = false;
let recheck: ReturnType<typeof setTimeout> | null = null;

function journalApi(): OrbitApi['recording']['journal'] | undefined {
  return typeof window === 'undefined' ? undefined : window.orbit?.recording?.journal;
}

/**
 * Busca diarios huérfanos AL ARRANCAR. Silencioso si no hay escritorio.
 *
 * No ofrece nunca: el diario que este renderer está escribiendo, los de una
 * toma que ya está en el proyecto (se borran en silencio) ni los que alguien
 * está escribiendo ahora mismo (otra ventana grabando). Estos últimos se miran
 * otra vez pasado `JOURNAL_LIVE_MS`: si dejaron de crecer, sí se perdieron.
 * Con una toma en marcha o guardándose, no se ofrece nada.
 */
export async function checkRecordingRecovery(): Promise<void> {
  if (checked) return;
  checked = true;
  await lookForOrphans(true);
}

async function lookForOrphans(first: boolean, seen?: ReadonlyMap<string, number>): Promise<void> {
  const api = journalApi();
  if (!api) return;
  try {
    const list = await api.list();
    if (useRecorderStore.getState().phase !== 'idle') return;
    if (useTakeRecovery.getState().offer) return;
    // En la segunda mirada solo cuentan los que estaban frescos y no han
    // vuelto a crecer: lo que siga escribiéndose es de una toma viva.
    const candidates = seen
      ? list.filter((journal) => seen.get(journal.id) === journal.modifiedAt)
      : list;
    const pick = pickRecoveryOffer(candidates, {
      activeId: activeRecordingJournalId(),
      project: store.project,
      now: seen ? Number.POSITIVE_INFINITY : Date.now(),
    });
    for (const journal of pick.stale) void api.discard(journal.id).catch(() => undefined);
    if (pick.offer) {
      useTakeRecovery.setState({ offer: pick.offer, error: null });
      return;
    }
    if (first && pick.fresh.length > 0) {
      const again = new Map(pick.fresh.map((journal) => [journal.id, journal.modifiedAt]));
      if (recheck !== null) clearTimeout(recheck);
      useTakeRecovery.setState({ waiting: true });
      recheck = setTimeout(() => {
        recheck = null;
        void lookForOrphans(false, again).finally(() => useTakeRecovery.setState({ waiting: false }));
      }, JOURNAL_LIVE_MS + 500);
    }
  } catch {
    // Sin diarios legibles no hay nada que ofrecer; no es un error de arranque.
  }
}

/**
 * La toma ofrecida resultó estar ya en el proyecto (p. ej. tras Recuperar el
 * autosave): el cartel sobra y el diario también. Devuelve si la quitó.
 */
export function dropOfferIfInProject(): boolean {
  const offer = useTakeRecovery.getState().offer;
  if (!offer || !journalInProject(store.project, offer.id)) return false;
  useTakeRecovery.setState({ offer: null, error: null });
  void journalApi()?.discard(offer.id).catch(() => undefined);
  return true;
}

/**
 * Mientras haya una toma ofrecida, mira cada cambio del proyecto por si ya
 * entró (Recuperar el autoguardado la trae dentro) y entonces quita el cartel.
 *
 * Vivía en `App` como un efecto sobre el proyecto ENTERO, y eso obligaba al
 * shell a suscribirse a todo el proyecto y a repintarse —Browser y ventanas
 * incluidos— con cada comando (auditoría 04-H1). Aquí solo se escucha el store
 * mientras hay oferta. Devuelve la baja.
 */
export function watchOfferInProject(): () => void {
  let offStore: (() => void) | null = null;
  const sync = (hasOffer: boolean) => {
    if (hasOffer && !offStore) {
      offStore = store.subscribe(() => void dropOfferIfInProject());
      dropOfferIfInProject();
    } else if (!hasOffer && offStore) {
      offStore();
      offStore = null;
    }
  };
  const offOffer = useTakeRecovery.subscribe((s) => sync(s.offer !== null));
  sync(useTakeRecovery.getState().offer !== null);
  return () => {
    offOffer();
    offStore?.();
    offStore = null;
  };
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** La hora va en el ARCHIVO (se lee en disco); el clip se llama «Voz · toma recuperada». */
function clockOf(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
}

/** Solo para tests: vuelve a dejar el módulo como recién cargado. */
export function resetRecordingRecoveryForTest(): void {
  checked = false;
  if (recheck !== null) clearTimeout(recheck);
  recheck = null;
  useTakeRecovery.setState({ offer: null, waiting: false, busy: false, error: null });
}

/**
 * Recupera el diario ofrecido. Devuelve el texto que ve el usuario.
 */
export async function recoverInterruptedTake(): Promise<void> {
  const offer = useTakeRecovery.getState().offer;
  const api = journalApi();
  if (!offer || !api) return;
  // Ya está en el proyecto: recuperarla la duplicaría.
  if (dropOfferIfInProject()) return;
  useTakeRecovery.setState({ busy: true, error: null });
  const saved: string[] = [];
  try {
    const journal = await api.read(offer.id);
    let inserted = false;
    /** Rutas recuperadas con impresa: con su cadena, y sin poder rehacerla. */
    let printedRoutes = 0;
    let printedWithChain = 0;
    let printedNoChain: string[] = [];
    const commands: Command[] = [];
    /** Los `setPrintedTake` van aparte: si el bus los rechazara, la toma entra igual. */
    const printedCommands: Command[] = [];
    /** Nombre de la cruda de cada ruta con cadena (por si hay que avisar de que se perdió). */
    const chainRaws: string[] = [];
    const saveWav = async (audio: StereoTake, onDisk: string): Promise<{ file: string; hash: string }> => {
      const wav = encodeWav(audio.left, audio.right, journal.meta.sampleRate, 24);
      const hash = (await sha1Hex(wav.buffer.slice(
        wav.byteOffset,
        wav.byteOffset + wav.byteLength,
      ) as ArrayBuffer)) ?? newId();
      const file = await window.orbit!.recording.save(`${onDisk} ${hash}.wav`, wav);
      saved.push(file);
      return { file, hash };
    };
    for (const route of journal.routes) {
      const versions = recoveredVersions(route);
      const left = versions.raw.left;
      if (left.length === 0) continue;
      const human = route.name
        ? tr(`${route.name} · toma recuperada`, `${route.name} · recovered take`)
        : tr('Toma recuperada', 'Recovered take');
      const onDisk = `Toma recuperada ${clockOf(offer.startedAt)}${route.name ? ` ${route.name}` : ''}`;
      // La cruda siempre; la impresa al lado, con el mismo nombre que al grabar.
      const rawSaved = await saveWav(versions.raw, versions.printed ? `${onDisk} cruda` : onDisk);
      const printedSaved = versions.printed ? await saveWav(versions.printed, onDisk) : null;
      if (printedSaved) printedRoutes++;
      const { file, hash } = rawSaved;
      // Insertar solo si es el MISMO proyecto: las posiciones (beat, tempo,
      // loop) son de aquel estado, no del que haya abierto ahora.
      if (journal.meta.projectId !== store.project.id) continue;
      const arrangementId = journal.meta.arrangementId;
      if (!store.project.arrangements[arrangementId]) continue;

      const beatSec = 60 / journal.meta.tempo;
      const totalBeats = left.length / journal.meta.sampleRate / beatSec;
      const segments = recordedTakeSegments(journal.meta.start, totalBeats, journal.meta.loop);
      const first = placeRecordedClip(
        segments[0]!.start,
        segments[0]!.length * beatSec,
        journal.meta.latency,
        journal.meta.sampleRate,
        journal.meta.tempo,
      );
      const latencia = latencyBeats(journal.meta.latency, journal.meta.sampleRate, journal.meta.tempo);
      // Id derivado del diario: así se sabe luego que esta toma ya entró.
      const sampleId = store.project.samples[journalSampleId(offer.id, route.index)]
        ? newId()
        : journalSampleId(offer.id, route.index);
      const sample: SampleRef = {
        id: sampleId,
        name: printedSaved ? rawTakeName(human) : human,
        path: `recording:${file}`,
        hash,
        duration: left.length / journal.meta.sampleRate,
      };
      // La impresa es otro sample, y es la que suena en el clip (como al grabar).
      const printedSample: SampleRef | null = printedSaved
        ? {
            id: newId(),
            name: human,
            path: `recording:${printedSaved.file}`,
            hash: printedSaved.hash,
            duration: left.length / journal.meta.sampleRate,
          }
        : null;
      const tracks = Object.values(store.project.playlistTracks)
        .filter((track) => track.arrangementId === arrangementId)
        .sort((a, b) => a.order - b.order);
      const track = createPlaylistTrack(arrangementId, tracks.length, tr('Toma recuperada', 'Recovered take'));
      track.height = heightForTakeLanes(56, segments.length);
      commands.push({ type: 'registerSample', sample });
      if (printedSample) commands.push({ type: 'registerSample', sample: printedSample });
      commands.push({ type: 'addPlaylistTrack', track });
      const clips: Clip[] = segments.map((segment, index) => ({
        id: newId(),
        kind: 'audio',
        playlistTrackId: track.id,
        start: index === 0 ? first.start : Math.max(0, segment.start - latencia),
        length: index === 0 ? first.lengthBeats : segment.length,
        muted: index < segments.length - 1,
        sampleId: printedSample?.id ?? sampleId,
        audioOffset: index === 0 ? first.audioOffset : segment.offsetBeats * beatSec,
        audioGain: 1,
        ...(index > 0 ? { lane: index } : null),
      }));
      commands.push({ type: 'addClips', clips });
      if (printedSample) {
        if (versions.chain) {
          // Después de los dos registerSample y del addClips: el comando exige
          // que existan. Mismo batch = un solo undo, igual que al grabar.
          printedCommands.push(...printedTakeCommands(clips.map((c) => c.id), sampleId, printedSample.id, versions.chain));
          chainRaws.push(sample.name);
          printedWithChain++;
        } else {
          printedNoChain.push(sample.name);
        }
      }
      inserted = true;
    }

    if (inserted) {
      const label = tr('Recuperar toma interrumpida', 'Recover interrupted take');
      try {
        store.dispatch({ type: 'batch', label, commands: [...commands, ...printedCommands] }, { label });
      } catch (err) {
        if (printedCommands.length === 0) throw err;
        // Una cadena del diario que el bus no acepta (p. ej. un efecto que ya
        // no existe) no puede costar la toma: entra sin el vínculo y se dice.
        store.dispatch({ type: 'batch', label, commands }, { label });
        printedNoChain = [...printedNoChain, ...chainRaws];
        printedWithChain = 0;
      }
    }
    await api.discard(offer.id);
    useTakeRecovery.setState({ offer: null, busy: false });
    // Por la cola de avisos, con la clave del grabador. Si no se pudo insertar,
    // el aviso dice dónde quedó el archivo: no caduca hasta que se cierra.
    toast({
      text:
        (inserted
          ? tr(
              `Toma interrumpida recuperada en la pista «Toma recuperada» (${saved.join(', ')}).`,
              `Interrupted take recovered on the “Recovered take” track (${saved.join(', ')}).`,
            )
          : tr(
              `Toma interrumpida recuperada como ${saved.join(', ')}. Está en recordings; arrástrala al proyecto.`,
              `Interrupted take recovered as ${saved.join(', ')}. It’s in recordings; drag it into the project.`,
            )) +
        recoveryPrintedNote(inserted, printedRoutes, printedWithChain, printedNoChain),
      kind: 'success',
      dedupeKey: RECORDER_TOAST,
      sticky: !inserted,
    });
  } catch (err) {
    useTakeRecovery.setState({
      busy: false,
      error: err instanceof Error ? err.message : tr('No se pudo recuperar la toma', 'Couldn’t recover the take'),
    });
  }
}

/** Descarta el diario ofrecido (el usuario no la quiere). */
export async function discardInterruptedTake(): Promise<void> {
  const offer = useTakeRecovery.getState().offer;
  const api = journalApi();
  useTakeRecovery.setState({ offer: null, error: null });
  if (offer && api) await api.discard(offer.id).catch(() => undefined);
}
