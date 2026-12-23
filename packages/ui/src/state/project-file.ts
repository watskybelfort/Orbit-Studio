/**
 * Archivo del proyecto (.orbit): ruta actual, abrir/guardar por IPC y avisos
 * para la UI por la cola de `toasts.ts` (sin alert()). Fuera de Electron los
 * comandos avisan de que requieren la app de escritorio.
 */

import {
  createChannel,
  createEmptyProject,
  createPattern,
  decodeMidi,
  parseProject,
  patternInUse,
  serializeProject,
  type Command,
  type Note,
  type SampleRef,
  tr,
} from '@orbit/core';
import { saveVersionSnapshot } from './versions';
import { localizedDefaultName } from '../i18n/default-names';
import { create } from 'zustand';
import { FACES_KEY, parseFaces, projectFace, withFace, type Face } from './recent-faces';
import { rehydrateSamples } from '../browser/sound-actions';
import { engine, setActivePattern, store } from './app';
import { collectWorkletSamples } from './sample-gc';
import { missingNames, usedByProject } from './missing-samples';
import { projectLoadRequests } from './project-load-request';
import { retryUnsavedTakes, useTrackCapture } from './track-capture';
import { confirmDiscard, isDirty, markClean, markCleanAt, withDiscardGuard } from './autosave';
import { saveProblem } from './save-problem';
import { lastLocalUndo, toast, toastWithUndo, type ToastKind } from './toasts';
import {
  describeTemplateLoad,
  describeTemplateSave,
  externalSamples,
  findStoredTemplate,
  instantiateTemplate,
  saveCurrentProjectAsTemplate,
} from './project-templates';

interface ProjectFileState {
  /** Ruta del .orbit abierto; null = proyecto sin guardar. */
  path: string | null;
  /**
   * El proyecto vino del autoguardado (Recuperar) y aún no tiene archivo: el
   * título lo dice «(sin guardar)» y Guardar pregunta dónde.
   */
  recovered: boolean;
}

export const useProjectFile = create<ProjectFileState>(() => ({
  path: null,
  recovered: false,
}));

/**
 * El título de la ventana. Con archivo abierto manda su nombre: antes ganaba
 * `meta.title`, y abrir «cero estres.orbit» sobre la plantilla seguía diciendo
 * «Nuevo proyecto — Orbit Studio». La carpeta ya NO va: la ruta absoluta
 * enseñaba la carpeta del usuario del sistema en cualquier captura o directo
 * (crítico C-23). Sin archivo, el título del proyecto —el de fábrica, en el
 * idioma de la interfaz (C-14)—; si además vino del autoguardado, «(sin
 * guardar)». El punto delante dice que hay cambios sin guardar.
 */
export function projectWindowTitle(opts: {
  title: string;
  path: string | null;
  recovered: boolean;
  dirty: boolean;
}): string {
  return `${opts.dirty ? '● ' : ''}${projectName(opts)}${opts.recovered && !opts.path ? tr(' (sin guardar)', ' (unsaved)') : ''} — Orbit Studio`;
}

/** Cómo se llama el proyecto: su archivo o, si aún no tiene, su título. */
export function projectName(opts: { title: string; path: string | null }): string {
  if (opts.path) {
    const cut = Math.max(opts.path.lastIndexOf('/'), opts.path.lastIndexOf('\\'));
    return opts.path.slice(cut + 1).replace(/\.orbit$/i, '');
  }
  return localizedDefaultName(opts.title.trim()) || tr('Sin título', 'Untitled');
}

/**
 * Un aviso de archivo. Antes era un hueco con temporizador propio que se
 * pisaba con los de consolidar o exportar; ahora entra en la cola común. La
 * clave agrupa los de este módulo: un Ctrl+S repetido actualiza el «Guardado»
 * en vez de apilar otro.
 */
function notify(text: string, kind: ToastKind = 'info'): void {
  toast({ text, kind, dedupeKey: 'project-file' });
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/**
 * Proyecto vacío. Con cambios sin guardar pregunta antes (Guardar y continuar
 * / No guardar / Cancelar); sin cambios, reemplaza en el acto.
 */
export function newProject(): void | Promise<void> {
  return withDiscardGuard(tr('Empezar un proyecto nuevo', 'Start a new project'), () => {
    store.replaceProject(createEmptyProject());
    useProjectFile.setState({ path: null, recovered: false });
    markClean();
    // El proyecto anterior se fue entero y con él su historial, así que ningún
    // undo puede reclamar ya sus samples: es el momento en que de verdad sobran
    // en el worklet. Los otros caminos de reemplazo total (abrir un .orbit,
    // plantilla, autosave, restaurar versión) ya recolectan al rehidratar; este
    // no rehidrata nada —arranca vacío— y se quedaba sin soltar nada.
    collectWorkletSamples(engine, store.project);
    notify(tr('Proyecto nuevo.', 'New project.'), 'success');
  });
}

/**
 * Proyecto nuevo desde una plantilla GUARDADA (de fábrica o del usuario, ver
 * `state/project-templates.ts`): un `.orbit` con nombre, no un generador de
 * código. `instantiateTemplate` le da id propio para que su historial de
 * versiones no se mezcle con el de otra canción nacida de la misma plantilla.
 *
 * Si trae samples que no son del pack de fábrica se intentan cargar igual, y
 * si alguno no aparece en este equipo se avisa CON NOMBRES — abrir un
 * proyecto con canales mudos y sin decir por qué es peor que no abrirlo.
 */
export async function newProjectFromStoredTemplate(id: string): Promise<void> {
  const template = findStoredTemplate(id);
  if (!template) {
    notify(tr('Esa plantilla ya no está.', 'That template is gone.'), 'warning');
    return;
  }
  // Sin cambios no hay `await`: el reemplazo sigue en el mismo tick del clic.
  if (isDirty() && !(await confirmDiscard(tr(`Cargar la plantilla "${template.name}"`, `Load the template “${template.name}”`)))) return;
  let project;
  try {
    project = instantiateTemplate(template);
  } catch (err) {
    notify(err instanceof Error ? err.message : tr('Esa plantilla no se pudo leer.', 'That template couldn’t be read.'), 'error');
    return;
  }
  store.replaceProject(project);
  useProjectFile.setState({ path: null, recovered: false });
  markClean();
  const first = patternInUse(store.project);
  if (first) setActivePattern(first);
  const missing = await rehydrateSamples();
  notify(describeTemplateLoad(template.name, missing), missing.length > 0 ? 'warning' : 'success');
}

/**
 * Guarda el proyecto actual como plantilla con nombre (rama "Plantillas" del
 * Browser). Si usa samples que no son del pack de fábrica, lo dice ya en el
 * guardado: mejor saber ahí que esa plantilla no viaja sola que descubrirlo
 * mudo al abrirla en otro equipo.
 */
export function saveProjectAsTemplate(name: string, description = ''): void {
  const clean = name.trim();
  if (clean === '') {
    notify(tr('La plantilla necesita un nombre.', 'The template needs a name.'), 'warning');
    return;
  }
  const template = saveCurrentProjectAsTemplate(store.project, clean, description);
  const external = externalSamples(store.project);
  notify(describeTemplateSave(template.name, external), external.length > 0 ? 'warning' : 'success');
}

/** Lo que hay que hacer con un .orbit ya leído, venga del diálogo o de los recientes. */
function applyOpened(result: { path: string; json: string }): void {
  const project = parseProject(result.json);
  store.replaceProject(project);
  useProjectFile.setState({ path: result.path, recovered: false });
  markClean();
  // Los samples referenciados se resuben al kernel (arranca vacío).
  void rehydrateSamples();
  void rememberFace(result.path, projectFace(project));
  void refreshRecents();
  notify(tr(`Abierto ${fileName(result.path)}.`, `Opened ${fileName(result.path)}.`), 'success');
}

/**
 * Diálogo, recientes y restaurar comparten la intención más reciente. Cancelar
 * su lectura invalida las anteriores, sin tocar el proyecto que sigue abierto.
 * Se llama DESPUÉS de confirmDiscard: rechazar esa guardia no inicia nada.
 *
 * historyEpoch identifica el escritorio musical reemplazado: cambia también
 * al recuperar/restaurar el MISMO id o entrar en una sala. version cambia al
 * editar y no sirve aquí; el id tampoco distingue una restauración. No hace
 * falta bloquear edición ni suscribirse a cada mutación del store.
 */
async function readAndApplyLatest(
  read: () => Promise<{ path: string; json: string } | null>,
  onError: (err: unknown) => void,
): Promise<void> {
  const request = projectLoadRequests.begin(store.historyEpoch);
  const isCurrent = () => request.isCurrent(store.historyEpoch);
  let result;
  try {
    result = await read();
  } catch (err) {
    // Un error obsoleto tampoco puede pisar avisos o refrescar recientes.
    // Avisar aquí evita otro await entre validar la identidad y pintar el error.
    if (isCurrent()) onError(err);
    return;
  }
  if (!result || !isCurrent()) return;
  // Tramo síncrono: parsear/aplicar solo después de las dos guardas. Sus
  // errores sí se comunican, aunque el reemplazo ya haya subido historyEpoch.
  try {
    applyOpened(result);
  } catch (err) {
    onError(err);
  }
}

export async function openProject(): Promise<void> {
  const api = window.orbit;
  if (!api) {
    notify(tr('Abrir proyectos requiere la app de escritorio.', 'Opening projects requires the desktop app.'), 'warning');
    return;
  }
  if (isDirty() && !(await confirmDiscard(tr('Abrir otro proyecto', 'Open another project')))) return;
  await readAndApplyLatest(() => api.project.open(), (err) => {
    notify(err instanceof Error ? err.message : tr('No se pudo abrir el proyecto.', 'Couldn’t open the project.'), 'error');
  });
}

// ── Proyectos recientes ──────────────────────────────────────────────────────

export interface RecentProject {
  path: string;
  name: string;
  /** false = la ruta ya no existe (disco desconectado, archivo movido). */
  exists: boolean;
}

/**
 * La lista la sirve el main, que es su dueño: vive en settings.json por un canal
 * propio y `settings:set` no la puede escribir. Aquí solo se cachea para poder
 * pintarla sin esperar al IPC cada vez que se abre el menú.
 */
export const useRecentProjects = create<{ list: RecentProject[] }>(() => ({ list: [] }));

export async function refreshRecents(): Promise<void> {
  const api = window.orbit;
  if (!api) return;
  try {
    useRecentProjects.setState({ list: await api.project.recent() });
  } catch {
    useRecentProjects.setState({ list: [] });
  }
}

/** Guarda cómo se ve ese proyecto en Inicio. Si no se puede, sale sin su dibujo. */
async function rememberFace(path: string, face: Face): Promise<void> {
  const api = window.orbit;
  if (!api) return;
  try {
    const settings = await api.settings.get();
    await api.settings.set({ [FACES_KEY]: withFace(parseFaces(settings[FACES_KEY]), path, face) });
  } catch {
    // Es un adorno: guardar y abrir no dependen de él.
  }
}

/** Abre un reciente sin diálogo. Si ya no está, el main lo olvida y se avisa. */
export async function openRecentProject(path: string): Promise<void> {
  const api = window.orbit;
  if (!api) {
    notify(tr('Abrir proyectos requiere la app de escritorio.', 'Opening projects requires the desktop app.'), 'warning');
    return;
  }
  if (isDirty() && !(await confirmDiscard(tr('Abrir ese proyecto', 'Open that project')))) return;
  await readAndApplyLatest(() => api.project.openRecent(path), (err) => {
    void refreshRecents();
    notify(err instanceof Error ? err.message : tr('No se pudo abrir ese reciente.', 'Couldn’t open that recent project.'), 'error');
  });
}

/** Vacía la lista de recientes (sin tocar los archivos). */
export async function clearRecents(): Promise<void> {
  const api = window.orbit;
  if (!api) return;
  try {
    await api.project.forgetRecent();
  } catch (err) {
    notify(err instanceof Error ? err.message : tr('No se pudo vaciar la lista de recientes.', 'Couldn’t clear the recent list.'), 'error');
  } finally {
    void refreshRecents();
  }
}

/**
 * Importa un .mid: un canal nuevo por pista (drums si va por el canal GM 9,
 * Orbit Synth si no) y un patrón nuevo con todas las notas; aplica el tempo
 * del archivo. Todo en un solo undo.
 */
export async function importMidi(): Promise<void> {
  const api = window.orbit;
  if (!api) {
    notify(tr('Importar MIDI requiere la app de escritorio.', 'Importing MIDI requires the desktop app.'), 'warning');
    return;
  }
  try {
    const result = await api.midi.open();
    if (!result) return; // cancelado
    const midi = decodeMidi(new Uint8Array(result.data));
    if (midi.tracks.length === 0) {
      notify(tr('Ese MIDI no trae notas.', 'That MIDI file has no notes.'), 'warning');
      return;
    }

    const project = store.project;
    let maxEnd = 1;
    for (const t of midi.tracks) {
      for (const n of t.notes) maxEnd = Math.max(maxEnd, n.start + n.duration);
    }

    const commands: Command[] = [];
    const notes: Record<string, Note[]> = {};
    midi.tracks.forEach((t, i) => {
      const channel = createChannel(
        t.midiChannel === 9 ? 'drums' : 'synth',
        project.channelOrder.length + i,
        t.name,
      );
      commands.push({ type: 'addChannel', channel });
      notes[channel.id] = t.notes;
    });

    const baseName = result.name.replace(/\.(mid|midi)$/i, '');
    const pattern = createPattern(project.patternOrder.length, `MIDI: ${baseName}`);
    pattern.length = Math.max(4, Math.ceil(maxEnd));
    pattern.notes = notes;
    commands.push({ type: 'addPattern', pattern });
    commands.push({ type: 'setTempo', tempo: midi.tempo });

    const label = tr(`Importar MIDI "${result.name}"`, `Import MIDI “${result.name}”`);
    store.dispatch({ type: 'batch', label, commands }, { label });
    setActivePattern(pattern.id);
    // Un import crea canales, un patrón y cambia el tempo: el aviso ofrece
    // deshacerlo en un clic (mismo paso del historial que Ctrl+Z).
    toastWithUndo(
      tr(
        `Importado ${result.name}: ${midi.tracks.length} pista(s) a ${Math.round(midi.tempo)} BPM.`,
        `Imported ${result.name}: ${midi.tracks.length} track(s) at ${Math.round(midi.tempo)} BPM.`,
      ),
      lastLocalUndo(store),
      // Clave propia, no la de 'project-file': un Ctrl+S justo después
      // actualizaría ESTE aviso con el «Guardado» y se llevaría el Deshacer.
      'midi-import',
    );
  } catch (err) {
    notify(err instanceof Error ? err.message : tr('No se pudo importar el MIDI.', 'Couldn’t import the MIDI.'), 'error');
  }
}

interface SaveSession { epoch: number; path: string | null }
let saveSession: SaveSession | null = null;
let saveQueue: Promise<void> | null = null;

/**
 * El nombre que se propone al guardar: el del archivo abierto, y si no lo hay,
 * el del proyecto. Nunca el de la plantilla de la que salió («Nuevo proyecto»).
 */
function saveTitle(): string {
  const openPath = useProjectFile.getState().path;
  return (openPath ? fileName(openPath).replace(/\.orbit$/i, '') : '') || store.project.meta.title || tr('proyecto', 'project');
}

/** «Mi tema» → «Mi tema.orbit», sin lo que Windows no admite en un nombre. */
function orbitFile(title: string): string {
  return `${title.replace(/[<>:"/\\|?*]/g, '-')}.orbit`;
}

/**
 * Copia del proyecto para cuando la interfaz ha fallado (`shell/AppCrash.tsx`).
 *
 * No es «Guardar como»: el archivo abierto sigue siendo el mismo y los cambios
 * siguen pendientes, porque salir de un apuro no es decidir dónde vive el
 * proyecto. Tampoco avisa por la cola de avisos —ahí no hay quien la pinte—:
 * devuelve el nombre del archivo, o null si se canceló, y lanza si no se pudo.
 */
export async function saveProjectCopy(): Promise<string | null> {
  const api = window.orbit;
  if (!api) throw new Error(tr('Guardar proyectos requiere la app de escritorio.', 'Saving projects requires the desktop app.'));
  try {
    const path = await api.project.save(null, serializeProject(store.project), orbitFile(`${saveTitle()} (${tr('copia', 'copy')})`));
    return path ? fileName(path) : null;
  } catch (err) {
    throw new Error(saveProblem(err, null), { cause: err });
  }
}

/** No se pudo guardar: por qué, y la salida a mano. */
function saveFailed(err: unknown, path: string | null): void {
  toast({
    text: saveProblem(err, path && fileName(path)),
    kind: 'error',
    dedupeKey: 'project-file',
    action: { label: tr('Guardar como…', 'Save as…'), run: () => void saveProject(true) },
  });
}

/**
 * «Guardar con sus audios»: una carpeta nueva con el proyecto y sus audios,
 * para abrirlo en otro PC. Es una COPIA para llevar, como la de arriba: lo que
 * está abierto sigue en su archivo y con sus cambios pendientes. Si pasara a
 * trabajar sobre ella, la siguiente toma se guardaría solo en este equipo y la
 * carpeta dejaría de estar completa sin decirlo.
 */
export async function saveProjectWithAudios(): Promise<void> {
  const api = window.orbit;
  if (!api) {
    notify(tr('Guardar proyectos requiere la app de escritorio.', 'Saving projects requires the desktop app.'), 'warning');
    return;
  }
  try {
    if (useTrackCapture.getState().unsaved > 0) await retryUnsavedTakes();
    const samples = store.project.samples;
    const saved = await api.project.saveWithAudios(serializeProject(store.project), saveTitle());
    if (!saved) return;
    const lost = usedByProject(saved.missing.flatMap((id) => samples[id] ?? []));
    toast({
      text: withAudiosNotice(saved.path.split(/[\\/]/).at(-2) ?? '', saved.audios, lost),
      kind: lost.length > 0 ? 'warning' : 'success',
      action: { label: tr('Abrir carpeta', 'Open folder'), run: () => void api.file.reveal(saved.path) },
    });
  } catch (err) {
    notify(err instanceof Error ? err.message : tr('No se pudo guardar el proyecto con sus audios.', 'Couldn’t save the project with its audio.'), 'error');
  }
}

export function withAudiosNotice(folder: string, audios: number, lost: readonly SampleRef[]): string {
  const files = audios === 1 ? tr('1 audio', '1 audio file') : tr(`${audios} audios`, `${audios} audio files`);
  const done = tr(`Copia lista en la carpeta «${folder}», con ${files}.`, `Copy ready in the folder “${folder}”, with ${files}.`);
  if (lost.length === 0) return done;
  return `${done} ${lost.length === 1 ? tr('No está en este equipo', 'Not on this computer') : tr('No están en este equipo', 'Not on this computer')}: ${missingNames(lost)}.`;
}

/** Guarda el proyecto; con saveAs=true fuerza el diálogo aunque haya ruta.
 * Las fotos se capturan al pedirlas y el IPC se envía en ese orden: dos writes
 * simultáneos sobre la misma ruta podrían dejar la foto más vieja en disco.
 * El destino elegido por Guardar como se hereda SOLO dentro de su sesión. */
export async function saveProject(saveAs = false): Promise<void> {
  const api = window.orbit;
  if (!api) {
    notify(tr('Guardar proyectos requiere la app de escritorio.', 'Saving projects requires the desktop app.'), 'warning');
    return;
  }
  // Una pasada que el disco no dejó escribir entra ahora, antes de la foto. Sin ninguna, ni un tick de espera.
  if (useTrackCapture.getState().unsaved > 0) await retryUnsavedTakes();
  const epoch = store.historyEpoch;
  try {
    // Con ruta, Guardar escribe ENCIMA (sin diálogo). Sin ruta (nuevo o
    // recuperado del autoguardado) pregunta, y Guardar como, siempre.
    const title = saveTitle();
    // Se captura la versión JUNTO al JSON, antes del diálogo: lo que se marca
    // limpio es esta foto, no el estado de después (que un peer/Claude pudo
    // mover mientras el diálogo estaba abierto).
    const savedVersion = store.version;
    const projectId = store.project.id;
    const json = serializeProject(store.project);
    const face = projectFace(store.project);
    if (!saveQueue || saveSession?.epoch !== epoch) {
      saveSession = { epoch, path: useProjectFile.getState().path };
    }
    const session = saveSession;
    const write = async () => {
      try {
        const path = await api.project.save(
          saveAs ? null : session.path,
          json,
          orbitFile(title),
        );
        if (!path) return; // Cancelar conserva el destino previo de esta sesión.
        session.path = path;
        void rememberFace(path, face);
        if (epoch === store.historyEpoch) {
          useProjectFile.setState({ path, recovered: false });
          markCleanAt(savedVersion);
          void refreshRecents();
          notify(tr(`Guardado en ${fileName(path)}.`, `Saved to ${fileName(path)}.`), 'success');
        }
        // La copia histórica es EXACTAMENTE lo escrito, nunca una lectura del
        // store al terminar el diálogo. Una foto de A no publica UI sobre B.
        // Callada: guardar es una cosa y lleva un aviso, el de arriba.
        void saveVersionSnapshot('guardado', { projectId, json, epoch }, { quiet: true });
      } catch (err) {
        if (epoch === store.historyEpoch) saveFailed(err, saveAs ? null : session.path);
      }
    };
    // El primer IPC empieza en este mismo turno; los siguientes conservan su
    // Promise y avanzan también tras una cancelación o un fallo del anterior.
    const task = saveQueue ? saveQueue.then(write, write) : write();
    saveQueue = task;
    try {
      await task;
    } finally {
      if (saveQueue === task) saveQueue = null;
    }
  } catch (err) {
    if (epoch === store.historyEpoch) saveFailed(err, null);
  }
}
