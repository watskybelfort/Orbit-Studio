/**
 * Autosave del proyecto: cada minuto, si hubo cambios desde el último punto
 * limpio, serializa y lo manda al main (pending.orbit + anillo de 5 backups).
 * El guardado manual marca el punto limpio y borra el pendiente; si al abrir
 * la app existe un pendiente, es que la sesión anterior murió (o se cerró) con
 * cambios sin guardar y se ofrece recuperarlo. El main lo aparta en otro archivo
 * hasta que se conteste, así que ofrecerlo no detiene el autoguardado.
 */

import { parseProject, serializeProject, type Command, type Project, tr } from '@orbit/core';
import { create } from 'zustand';
import { rehydrateSamples } from '../browser/sound-actions';
import { store } from './app';
import { useRecorderStore } from './recorder';
import { isCaptureAtRisk, stopTrackCapture, useTrackCapture } from './track-capture';
import { askConfirm, runDiscardFlow } from '../shell/confirm-dialog';
import { dismissToastByKey, toast } from './toasts';
// A nivel de FUNCIÓN (en `applyRecovery` y `confirmDiscard`), no de módulo:
// `project-file` importa este archivo y un uso de módulo aquí reventaría el ciclo.
import { saveProject, useProjectFile } from './project-file';

const INTERVAL_MS = 60_000;

let timer: ReturnType<typeof setInterval> | null = null;

/**
 * Dos marcas de agua distintas, y se separan a propósito.
 *
 * `savedVersion` es lo último que el USUARIO guardó (o abrió): es lo que decide
 * si hay cambios que se pueden perder. `autosavedVersion` es lo último que el
 * bucle escribió en `pending.orbit`, y sube solo cada minuto. Con una sola
 * variable —como estaba— el primer autosave dejaba el proyecto marcado como sin
 * cambios aunque no se hubiera guardado nada de verdad, y la guardia de salir
 * no habría avisado de nada.
 */
let savedVersion = -1;
let autosavedVersion = -1;

/** Guardar manualmente invalida respuestas anteriores incluso en la misma
 * sesión. historyEpoch cubre además nuevo/abrir/restaurar/recuperar/sala. */
let autosaveGeneration = 0;

/** El archivo pending es único. No puede haber un write antiguo terminando
 * después de clear, ni un clear terminando encima del autosave siguiente. */
let pendingIo: Promise<void> | null = null;

function queueAutosaveIo(run: () => Promise<void>): void {
  const operation = pendingIo ? pendingIo.then(run, run) : run();
  pendingIo = operation;
  const release = () => {
    if (pendingIo === operation) pendingIo = null;
  };
  void operation.then(release, release);
}

function clearPending(): void {
  const api = window.orbit?.autosave;
  if (!api) return;
  const epoch = store.historyEpoch;
  const generation = autosaveGeneration;
  const isCurrent = () => epoch === store.historyEpoch && generation === autosaveGeneration;
  queueAutosaveIo(async () => {
    if (!isCurrent()) return;
    try {
      await api.clear();
    } catch {
      if (isCurrent()) reportError(tr('No se pudo limpiar la recuperación automática guardada.', 'Couldn’t clear the saved autosave recovery.'));
    }
  });
}

/** Trabajo sin guardar de otra sesión, apartado en disco hasta que se conteste. */
export interface RecoveryOffer {
  id: string;
  json: string;
  mtimeMs: number;
  /** De la sesión que acaba de terminar; las demás ya se habían ofrecido. */
  fresh: boolean;
}

/**
 * Lo que quedó sin guardar, lo más nuevo primero. Llamar ANTES de
 * `initAutosave`: es lo que aparta el pendiente de antes para que el bucle
 * escriba en uno suyo.
 */
export function checkRecovery(): Promise<RecoveryOffer[]> {
  // Dos preguntas a la vez (StrictMode monta el arranque dos veces) son una: la
  // segunda ya no encontraría nada recién apartado.
  checking ??= readOffers().finally(() => {
    checking = null;
  });
  return checking;
}

let checking: Promise<RecoveryOffer[]> | null = null;

async function readOffers(): Promise<RecoveryOffer[]> {
  try {
    return (await window.orbit?.autosave?.check()) ?? [];
  } catch {
    return [];
  }
}

/** Lo ofrecido pasa a ser la red de esta sesión. Si falla, el próximo ciclo escribe la suya. */
function adoptOffer(offer: RecoveryOffer): void {
  const api = window.orbit?.autosave;
  if (!api) return;
  queueAutosaveIo(async () => {
    try {
      await api.adopt(offer.id);
    } catch {
      // Lo recuperado ya está abierto y cuenta como sin guardar.
    }
  });
}

/**
 * Restaura el pendiente en el store (queda como proyecto sin guardar).
 *
 * Devuelve `false` si el autosave no se puede leer. El escenario para el que
 * existe el autosave es justo que la sesión anterior muriera A MITAD de
 * escribirlo, así que un archivo a medias es lo esperable, no lo raro: sin
 * este try/catch la excepción escapaba del onClick, el cartel se quedaba ahí y
 * el botón "Recuperar" no hacía absolutamente nada, sin decir por qué.
 *
 * Con cambios sin guardar encima, pregunta con el diálogo propio
 * (Guardar y continuar / No guardar / Cancelar) y entonces devuelve una
 * PROMESA con la misma respuesta. Sin cambios, contesta en el acto: el cartel
 * de arranque, que es el caso normal, no espera a ningún microtask.
 */
export function applyRecovery(offer: RecoveryOffer): boolean | Promise<boolean> {
  let project: Project;
  try {
    project = parseProject(offer.json);
  } catch (err) {
    // Sin toast: el motivo lo enseña el propio cartel de recuperación, que
    // sigue en pantalla (App pinta `recoveryError` dentro de él).
    useAutosave.setState({
      recoveryError:
        err instanceof Error
          ? tr(`El autosave no se pudo recuperar: ${err.message}`, `Couldn’t recover the autosave: ${err.message}`)
          : tr('El autosave está corrupto y no se pudo recuperar.', 'The autosave is corrupt and couldn’t be recovered.'),
    });
    return false;
  }
  // Recuperar reemplaza el proyecto ENTERO (historial incluido), como abrir un
  // `.orbit` o cargar una plantilla, así que pasa por la misma guardia que
  // esos caminos. Si el usuario cancela, no se toca nada y el cartel se queda
  // — con su pendiente — para que pueda decidir después.
  const apply = (): true => {
    store.replaceProject(project);
    // Hasta que el usuario guarde, lo recuperado sigue siendo la red.
    adoptOffer(offer);
    useAutosave.setState({ error: null, recoveryError: null });
    dismissToastByKey(AUTOSAVE_TOAST_KEY);
    // El proyecto recuperado NO es el archivo que estaba abierto: es trabajo SIN
    // guardar, y el propio autosave es su única red hasta que el usuario guarde.
    // Conservar la ruta anterior —lo que
    // hacía esto hasta ahora— deja un `Ctrl+S` que escribe POR ENCIMA de la otra
    // canción: pérdida de proyecto confirmada (BUG 019). Con `path: null`,
    // Guardar pide destino y el archivo de antes queda intacto.
    useProjectFile.setState({ path: null, recovered: true });
    // Los samples referenciados se resuben al kernel (arranca vacío).
    void rehydrateSamples();
    return true;
  };
  if (!isDirty()) return apply();
  return confirmDiscard(tr('Recuperar el trabajo de la sesión anterior', 'Recover work from the previous session')).then((ok) => (ok ? apply() : false));
}

/**
 * Lo último que falló al escribir el autosave, lo último que falló al recuperar
 * (lo dice el propio cartel) y si hay cambios sin guardar (para el punto de la
 * barra de título y la guardia de salir).
 */
export const useAutosave = create<{ error: string | null; recoveryError: string | null; dirty: boolean }>(() => ({
  error: null,
  recoveryError: null,
  dirty: false,
}));

/** ¿Hay trabajo que se perdería ahora mismo? */
export function isDirty(): boolean {
  // Una toma EN CURSO no está en el proyecto todavía (el clip nace al parar):
  // si el guardián de cierre solo mira `store.version`, cerrar con el micro
  // abierto se lleva la toma sin preguntar. `saving` también cuenta: el WAV
  // está en vuelo.
  const phase = useRecorderStore.getState().phase;
  if (phase === 'recording' || phase === 'countin' || phase === 'saving') return true;
  // Lo mismo con la salida de una pista del mixer: es una pasada en vivo.
  if (isCaptureAtRisk()) return true;
  return store.version !== savedVersion;
}

/**
 * Recalcula el flag. Se llama en cada cambio del proyecto, así que compara
 * antes de escribir: sin la guarda, un arrastre de perilla dispararía cientos
 * de `setState` idénticos y con ellos el render de media app.
 */
function refreshDirty(): void {
  const dirty = isDirty();
  if (useAutosave.getState().dirty !== dirty) {
    useAutosave.setState({ dirty });
    // El main necesita saberlo para poder parar el cierre de la ventana: el
    // renderer no se entera de un Alt+F4 ni de la X del sistema.
    void window.orbit?.app.setDirty(dirty);
  }
}

/** Descarta lo que se ofrecía. El autoguardado de esta sesión no se toca. */
export function discardRecovery(offer: RecoveryOffer): void {
  useAutosave.setState({ recoveryError: null });
  const api = window.orbit?.autosave;
  if (!api) return;
  queueAutosaveIo(async () => {
    try {
      await api.discard(offer.id);
    } catch {
      reportError(tr('No se pudo limpiar la recuperación automática guardada.', 'Couldn’t clear the saved autosave recovery.'));
    }
  });
}

/**
 * Lo que acaba de apartar el arranque es el autoguardado del MISMO proyecto que
 * ha cruzado el recargo del cambio de idioma: no es «trabajo de la sesión
 * anterior» y no se ofrece. Con cambios sin guardar vuelve a ser su red; sin
 * ellos, sobra (04-H12). Llamar con el proyecto ya reconstruido.
 */
export function settleRecoveryOffer(offer: RecoveryOffer): void {
  if (isDirty()) adoptOffer(offer);
  else discardRecovery(offer);
}

/**
 * Quita el autoguardado de esta sesión y ESPERA a que el disco termine. Para
 * quien va a recargar justo después (cambio de idioma con «No guardar»): sin
 * esperar, el recargo podía encontrarlo aún vivo y ofrecerlo como «Recuperar».
 */
export async function clearPendingAndWait(): Promise<void> {
  autosaveGeneration++;
  clearPending();
  while (pendingIo) await pendingIo.catch(() => undefined);
}

/** El estado actual pasa a ser el punto limpio (tras guardar o abrir). */
export function markClean(): void {
  markCleanAt(store.version);
}

/**
 * Marca como guardada una VERSIÓN concreta del store, no la de ahora. Lo usa
 * saveProject: el JSON se serializa ANTES del diálogo de guardado, así que si el
 * proyecto cambia mientras el diálogo está abierto (sala, Claude, el usuario),
 * marcar limpio el estado de DESPUÉS enterraría esos cambios sin que el guardián
 * de "sin guardar" avise. Marcando la versión serializada, isDirty vuelve a ser
 * true si el proyecto avanzó.
 */
export function markCleanAt(version: number): void {
  autosaveGeneration++;
  savedVersion = version;
  autosavedVersion = version;
  refreshDirty();
  // El pendiente solo se borra si lo guardado ES el estado
  // actual; si el proyecto avanzó durante el diálogo, esos cambios aún no están
  // en disco y su pending debe seguir vivo.
  if (store.version === version) {
    useAutosave.setState({ error: null });
    dismissToastByKey(AUTOSAVE_TOAST_KEY);
    clearPending();
  }
}

export function initAutosave(): void {
  const api = window.orbit;
  if (!api?.autosave || timer) return;
  savedVersion = store.version;
  autosavedVersion = store.version;
  refreshDirty();
  // El flag de "sin guardar" se recalcula en cada cambio del proyecto. El
  // ProjectStore solo emite cuando el proyecto cambia de verdad (dispatch,
  // undo/redo, replaceProject), no con los medidores del kernel.
  store.subscribe(refreshDirty);
  // La fase de grabación no cambia el proyecto hasta que se coloca la toma,
  // pero sí es trabajo sin guardar: el aviso de cierre tiene que verla.
  useRecorderStore.subscribe(refreshDirty);
  useTrackCapture.subscribe(refreshDirty);
  /**
   * Una toma recién inserida se guarda YA, sin esperar al minuto del ciclo.
   *
   * El WAV está en disco y el proyecto todavía no lo nombra: un crash en esa
   * ventana dejaba el audio huérfano (sin `recording:list` que lo ofreciera).
   * Se detecta por el comando, sin importar `recorder` desde aquí (ese import
   * sería circular).
   */
  const flushAfterSample = (cmd: Command): void => {
    const touchesTake = (c: Command): boolean => {
      if (c.type === 'registerSample') return c.sample.path.startsWith('recording:');
      return c.type === 'batch' && c.commands.some(touchesTake);
    };
    if (touchesTake(cmd)) queueAutosave();
  };
  store.subscribeCommands(flushAfterSample);
  store.subscribeBeforeReplace(() => {
    autosaveGeneration++;
    useAutosave.setState({ error: null });
    dismissToastByKey(AUTOSAVE_TOAST_KEY);
  });
  timer = setInterval(queueAutosave, INTERVAL_MS);
}

/**
 * Escribe la recuperación automática ahora si hay cambios pendientes.
 * Idempotente: dos llamadas seguidas no escriben dos veces.
 */
function queueAutosave(): void {
  const api = window.orbit;
  if (!api?.autosave) return;
  if (pendingIo) return;
  if (store.version === autosavedVersion) return;
  const version = store.version;
  const epoch = store.historyEpoch;
  const generation = autosaveGeneration;
  const isCurrent = () => epoch === store.historyEpoch && generation === autosaveGeneration;
  queueAutosaveIo(async () => {
    try {
      // La foto y su versión se toman juntas, antes de cruzar el IPC.
      const json = serializeProject(store.project);
      await api.autosave.write(json);
      if (!isCurrent()) return;
      autosavedVersion = version;
      if (useAutosave.getState().error !== null) {
        useAutosave.setState({ error: null });
        dismissToastByKey(AUTOSAVE_TOAST_KEY);
      }
    } catch (err) {
      if (!isCurrent()) return;
      const detail = err instanceof Error ? `: ${err.message}` : '';
      reportError(
        tr(
          `No se pudo guardar la recuperación automática${detail}. Se reintentará en un minuto; puedes guardar el proyecto con Ctrl+S.`,
          `Couldn’t save the autosave recovery${detail}. It will retry in a minute; you can save the project with Ctrl+S.`,
        ),
      );
      // No se adelanta el checkpoint ni se reintenta en caliente: el próximo
      // tick vuelve a escribir aunque nadie haya editado nada más.
    }
  });
}

/**
 * Guardia previa a algo que pisa el proyecto (nuevo, abrir, plantilla,
 * recuperar). Resuelve `false` si el usuario cancela o si eligió guardar y el
 * guardado no dejó el proyecto limpio (canceló «Guardar como», falló el
 * disco): eso nunca puede acabar en un descarte silencioso. Sin cambios
 * pendientes no pregunta.
 *
 * Diálogo propio (`shell/confirm-dialog.ts`), no `window.confirm`: el nativo
 * sale en el idioma del sistema, fuera del tema, y solo ofrecía
 * Aceptar/Cancelar — para no perder trabajo había que cancelar, guardar y
 * repetir.
 */
export function confirmDiscard(what: string): Promise<boolean> {
  return runDiscardFlow(what, { isDirty, ask: askConfirm, save: saveWithCapture });
}

/**
 * Guardar porque se va a cerrar o a pisar el proyecto. Si se está grabando la salida de una
 * pista, se para antes y la toma entra en lo que se guarda; si no, el proyecto seguiría con
 * trabajo pendiente y «Guardar y salir» se quedaría sin salir.
 */
export async function saveWithCapture(): Promise<void> {
  await stopTrackCapture();
  await saveProject();
}

/**
 * Corre `run` si se puede pisar el proyecto. Sin cambios, en el acto (mismo
 * tick: nadie más puede colarse entre la comprobación y el reemplazo); con
 * cambios, después de que el usuario conteste.
 */
export function withDiscardGuard(what: string, run: () => void | Promise<void>): void | Promise<void> {
  if (!isDirty()) return run();
  return confirmDiscard(what).then((ok) => (ok ? run() : undefined));
}

/** Clave del aviso de autosave: un fallo nuevo actualiza el anterior. */
const AUTOSAVE_TOAST_KEY = 'autosave';

/**
 * El fallo queda en el store y sale como aviso de error, que no caduca: un autosave que no
 * escribe es una red rota y no puede desaparecer a los cuatro segundos.
 */
function reportError(message: string): void {
  useAutosave.setState({ error: message });
  toast({ text: message, kind: 'error', dedupeKey: AUTOSAVE_TOAST_KEY });
}
