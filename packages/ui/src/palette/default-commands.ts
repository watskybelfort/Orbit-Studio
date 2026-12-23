/**
 * Comandos por defecto de la paleta (Ctrl+K): archivo, ventanas, transporte y
 * patrones. Se registran una vez desde App; el proveedor se evalúa al abrir la
 * paleta, así que los títulos condicionales salen frescos.
 *
 * Aquí viven también las ACCIONES DE PATRÓN (crear, clonar, renombrar, color y
 * borrar). Son exportadas porque las comparten cinco superficies —esta paleta,
 * el menú Patrón del MenuBar, el atajo global, el menú contextual de los pads
 * de la Vista Live y el botón del Piano Roll— y el borrado tiene reglas que no
 * pueden divergir: el guard del último patrón, el realineo del patrón activo y
 * el aviso de cuántos clips se lleva por delante.
 */

import { copyPattern, createPattern, describeParamRef, isAutomatableParamRef, patternInUse, tr, type Id, type Pattern } from '@orbit/core';
import { repeatLastExport } from '../export';
import { engine, pausePlayback, setActivePattern, setPlayMode, stopPlayback, store, togglePlay } from '../state/app';
import { askName } from '../shell/name-dialog';
import { playDirect } from '../shell/Transport';
import { recordAgainFromUi, toggleRecordFromUi } from '../state/record-gesture';
import { toggleMidiArmed, togglePcPiano, useLiveInputStore } from '../state/live-input';
import { LAYOUT_PRESETS, applyLayout, applyPreset, listLayouts } from '../state/layouts';
import { addLfoFor, createAutomationClipFor, findLfoFor } from '../state/param-actions';
import { toggleParamRecordArmed, useParamRecord } from '../state/param-record';
import { useParamTouch } from '../state/param-touch';
import {
  importMidi,
  newProject,
  newProjectFromStoredTemplate,
  openProject,
  openRecentProject,
  saveProjectWithAudios,
  saveProject,
  useRecentProjects,
} from '../state/project-file';
import { canRecordAgain, toggleRecording, useRecorderStore } from '../state/recorder';
import { RECORD_MODE_LABELS } from '../state/record-plan';
import { recordAutotuneView, toggleRecordAutotune } from '../state/record-autotune-action';
import { RECORD_AUTOTUNE_LABEL } from '../shell/transport-menus';
import { openTuneToSong } from '../state/flow-tune';
import { toast } from '../state/toasts';
import { WINDOW_IDS, useUiStore, type WindowId } from '../state/ui';
import { prepareVocalSetup } from '../state/vocal';
import { availableFlowActions, flowActionHandler } from '../shell/menu-model';
import { openStudioGuide } from '../shell/StudioNavigation';
import {
  GRABAR_VOZ_DESKTOP,
  NEW_BEAT_DESKTOP,
  VOICE_TEMPLATE_ID,
  desktopForTemplate,
  newBeatKit,
  openStartScreen,
  voiceStartNotice,
} from '../shell/start-flow';
import { midSentence, PANEL_NAMES, WINDOW_CATALOG, windowKeywords } from '../shell/window-catalog';
import { tuneTargetClip } from '../editors/audio/tune-panel-model';
import { importAudioToPlaylist } from './import-audio';
import { findMissingSamples, useMissingSamples } from '../state/missing-samples';
import {
  hasEditorPaletteProvider,
  registerPaletteProvider,
  setPaletteWindowFocus,
  setPaletteWindowSource,
  type PaletteCommand,
} from './registry';
import { closedEditorFallbacks } from './editor-fallbacks';
import { preloadPaletteSounds, soundCommands } from './sound-commands';
import { localizedDefaultName } from '../i18n/default-names';
import { loadManifest } from '@orbit/sound-library';
import { addSamplerChannels, SoundLoadCancelledError } from '../browser/sound-actions';
import { toggleWindowShown } from '../state/window-actions';
import { toggleWindowsAway } from '../state/windows-away';
import { openVoicePrep } from '../state/record-prep';


// ── Acciones de patrón ───────────────────────────────────────────────────────

/**
 * Aviso de las acciones de patrón, por la cola de avisos. Con clave propia: un
 * borrado detrás de otro actualiza el aviso en vez de apilar dos.
 */
function patternNotice(notice: string): void {
  toast({ text: notice, kind: 'info', dedupeKey: 'pattern-actions', ttlMs: 5000 });
}

/** El patrón en uso, para los menús y la paleta (fuera de React). */
export function activePattern(): Pattern | undefined {
  const id = patternInUse(store.project, useUiStore.getState().activePatternId);
  return id === undefined ? undefined : store.project.patterns[id];
}

/** Clips de la playlist que se lleva por delante borrar ese patrón. */
export function patternClipCount(patternId: Id): number {
  return Object.values(store.project.clips).filter((c) => c.patternId === patternId).length;
}

/**
 * Falso cuando solo queda un patrón: core LANZA en ese caso (sin patrones el
 * rack, el modo PAT y la grabación en vivo se quedan sin destino), así que
 * toda superficie que ofrezca el borrado tiene que preguntar antes.
 */
export function canRemovePattern(): boolean {
  return store.project.patternOrder.length > 1;
}

/** Coletilla de aviso: " (y 3 clips de la playlist)" o cadena vacía. */
export function patternClipsHint(patternId: Id): string {
  const clips = patternClipCount(patternId);
  if (clips === 0) return '';
  return tr(
    ` (y ${clips} ${clips === 1 ? 'clip' : 'clips'} de la playlist)`,
    ` (and ${clips} playlist ${clips === 1 ? 'clip' : 'clips'})`,
  );
}

/** Crea un patrón vacío al final y lo deja activo. */
export function addPattern(): void {
  const p = createPattern(store.project.patternOrder.length);
  store.dispatch({ type: 'addPattern', pattern: p }, { label: tr(`Añadir "${localizedDefaultName(p.name)}"`, `Add "${localizedDefaultName(p.name)}"`) });
  setActivePattern(p.id);
}

/** Clona un patrón (notas incluidas, con ids nuevos) justo detrás y lo activa. */
export function clonePattern(patternId?: Id): void {
  const pattern = patternId ? store.project.patterns[patternId] : activePattern();
  if (!pattern) return;
  const clon = copyPattern(pattern, `${pattern.name} ${tr('(copia)', '(copy)')}`);
  const index = store.project.patternOrder.indexOf(pattern.id);
  store.dispatch(
    { type: 'addPattern', pattern: clon, index: index + 1 },
    { label: tr(`Clonar "${localizedDefaultName(pattern.name)}"`, `Clone "${localizedDefaultName(pattern.name)}"`) },
  );
  setActivePattern(clon.id);
}

/** Renombra pidiendo el nombre (mismo diálogo que el resto del shell). */
export function renamePattern(patternId?: Id): void {
  const pattern = patternId ? store.project.patterns[patternId] : activePattern();
  if (!pattern) return;
  void askName({
    title: tr(`Renombrar «${localizedDefaultName(pattern.name)}»`, `Rename “${localizedDefaultName(pattern.name)}”`),
    label: tr('Nombre del patrón', 'Pattern name'),
    initial: pattern.name,
    confirmLabel: tr('Renombrar', 'Rename'),
  }).then((name) => {
    if (name === null || name === pattern.name) return;
    store.dispatch(
      { type: 'patchPattern', patternId: pattern.id, patch: { name } },
      { label: tr(`Renombrar patrón a "${name}"`, `Rename pattern to "${name}"`) },
    );
  });
}

/** Color del patrón (el de sus pads en Live y el de sus clips en la playlist). */
export function setPatternColor(patternId: Id, color: string): void {
  const pattern = store.project.patterns[patternId];
  if (!pattern || pattern.color === color) return;
  store.dispatch(
    { type: 'patchPattern', patternId, patch: { color } },
    { label: tr(`Color de "${localizedDefaultName(pattern.name)}"`, `"${localizedDefaultName(pattern.name)}" color`), mergeKey: `pattern:${patternId}:color` },
  );
}

/**
 * Borra un patrón con todo lo que arrastra —sus notas y sus clips de la
 * playlist— en UN paso de undo, y deja el patrón activo en un sitio válido.
 *
 * Sin confirmación a propósito: el aviso dice qué se llevó y Ctrl+Z lo devuelve
 * entero (core guarda el patrón completo y sus clips en el comando inverso).
 */
export function removePattern(patternId: Id): void {
  const pattern = store.project.patterns[patternId];
  if (!pattern) return;
  if (!canRemovePattern()) {
    patternNotice(
      tr(
        'No se puede borrar el último patrón: el proyecto siempre tiene uno.',
        "Can't delete the last pattern: a project always has one.",
      ),
    );
    return;
  }
  const index = store.project.patternOrder.indexOf(patternId);
  const hint = patternClipsHint(patternId);
  store.dispatch({ type: 'removePattern', patternId }, { label: tr(`Borrar "${localizedDefaultName(pattern.name)}"`, `Delete "${localizedDefaultName(pattern.name)}"`) });

  // El patrón activo es estado de UI y core no lo toca: si apuntaba al que se
  // acaba de borrar, salta al vecino de abajo (o al último si era el final).
  // Sin esto, addNotes y compañía tirarían por el `must` de core.
  const active = useUiStore.getState().activePatternId;
  if (active === null || !store.project.patterns[active]) {
    const order = store.project.patternOrder;
    const next = order[Math.min(index, order.length - 1)];
    if (next) setActivePattern(next);
  }
  patternNotice(
    tr(
      `Borrado "${localizedDefaultName(pattern.name)}"${hint} · Ctrl+Z lo devuelve entero.`,
      `Deleted "${localizedDefaultName(pattern.name)}"${hint} · Ctrl+Z brings it all back.`,
    ),
  );
}

/** Borra el patrón activo (paleta, menú Patrón y Ctrl+Shift+Supr). */
export function removeActivePattern(): void {
  const pattern = activePattern();
  if (pattern) removePattern(pattern.id);
}

/**
 * «Preparar y grabar voz…»: lo comparten Grabar → Preparar y grabar voz…, la
 * paleta y la entrada Voz del menú del botón de grabar. Antes había tres
 * entradas casi iguales («Grabar voz en su pista», «Preparar la pista de voz»
 * y «Preparar para grabar voz» en la paleta); ahora es UNA, y el resto de
 * tomas sale con «Grabar (entrada armada)», que ya graba en la pista armada. La voz se graba SOBRE LA CANCIÓN:
 * en modo PAT la toma caería sobre el loop del patrón. Con una toma ya en
 * marcha no hace nada (el menú la enseña en gris y la paleta ni la ofrece).
 */
export function recordVoiceTake(): void {
  if (useRecorderStore.getState().phase !== 'idle') return;
  setPlayMode('song');
  prepareVocalSetup();
  void toggleRecording();
}

/** Aplicar un layout saca del Modo enfoque, igual desde el menú, la barra y la paleta. */
export function applyPresetUnfocused(id: string): void {
  useUiStore.setState({ compact: false });
  applyPreset(id);
}

export function applyLayoutUnfocused(name: string): void {
  useUiStore.setState({ compact: false });
  applyLayout(name);
}

// ── Flujo de voz (pantalla de inicio, Guía y paleta) ─────────────────────────

/** Clips de audio del proyecto (para saber si una importación metió algo). */
function audioClipCount(): number {
  let n = 0;
  for (const clip of Object.values(store.project.clips)) if (clip?.kind === 'audio') n++;
  return n;
}

/**
 * «Grabar voz sobre un beat», de la pantalla de inicio: proyecto nuevo desde
 * la plantilla «Voz sobre beat» (pistas Beat, Voz, Dobles y Ad-libs, el micro
 * armado en Voz y la cadena vocal), el beat a la pista Beat por la misma
 * tubería que Archivo → Importar audio…, y el escritorio de grabar.
 *
 * Si el usuario cancela «descartar cambios», no se hace nada más. Si cancela
 * el selector de archivos, la pista Voz queda lista igual y el aviso dice cómo
 * traer el beat después.
 */
export async function startVoiceOverBeat(): Promise<void> {
  const before = store.project.id;
  await newProjectFromStoredTemplate(VOICE_TEMPLATE_ID);
  if (store.project.id === before) return;
  const clipsBefore = audioClipCount();
  await importAudioToPlaylist();
  const beatImported = audioClipCount() > clipsBefore;
  // Idempotente sobre la plantilla (ya trae la pista y la ruta): solo
  // despacha si algo faltaba, en un único batch.
  prepareVocalSetup();
  setPlayMode('song');
  applyPresetUnfocused(GRABAR_VOZ_DESKTOP);
  toast({ text: voiceStartNotice(beatImported), kind: 'success', dedupeKey: 'start-voice' });
}

/**
 * «Nuevo beat»: proyecto nuevo (pregunta si hay cambios) con un kit básico ya
 * en el rack —kick, clap/snare, hat, open hat y 808— y el escritorio de
 * componer. Antes abría un rack vacío («Sin canales») y había que buscar cada
 * pieza en el Browser (crítico C-29). El kit entra en UN solo paso del
 * historial: un Ctrl+Z lo quita entero. Sin pack de fábrica, proyecto vacío.
 */
export async function startNewBeat(): Promise<void> {
  const before = store.project.id;
  await newProject();
  if (store.project.id === before) return;
  applyPresetUnfocused(NEW_BEAT_DESKTOP);
  await loadNewBeatKit();
}

/** Carga el kit de «Nuevo beat» en el rack del proyecto recién creado. */
async function loadNewBeatKit(): Promise<void> {
  const api = window.orbit;
  if (!api) return;
  try {
    const json = await api.library.manifest();
    if (!json) return;
    const kit = newBeatKit(loadManifest(json).entries);
    if (kit.length === 0) return;
    await addSamplerChannels(kit, { label: tr('Kit básico de «Nuevo beat»', 'Basic “New beat” kit') });
  } catch (err) {
    // Se cambió de proyecto mientras cargaba: no es un error que contar.
    if (err instanceof SoundLoadCancelledError) return;
    toast({
      text: tr('No se pudo cargar el kit básico: el proyecto queda vacío.', 'Couldn’t load the basic kit: the project stays empty.'),
      kind: 'warning',
      dedupeKey: 'new-beat-kit',
    });
  }
}

/** Proyecto desde una plantilla guardada, con el escritorio que le toca. */
export async function startFromTemplate(templateId: string): Promise<void> {
  const before = store.project.id;
  await newProjectFromStoredTemplate(templateId);
  if (store.project.id === before) return;
  applyPresetUnfocused(desktopForTemplate(templateId));
}

/**
 * «Graba tu voz» de la Guía: deja la pista Voz con el micro armado, el modo
 * Canción y el escritorio de grabar, SIN empezar a grabar (eso es Rec). El
 * aviso dice dónde caerá la toma con el modo elegido.
 */
export function prepareVoiceDesktop(): void {
  setPlayMode('song');
  prepareVocalSetup();
  applyPresetUnfocused(GRABAR_VOZ_DESKTOP);
  const mode = RECORD_MODE_LABELS[useRecorderStore.getState().mode];
  toast({
    text: tr(
      `Pista Voz lista con el micro armado. Pulsa Rec para grabar. Modo «${mode.label}»: ${mode.hint}`,
      `Vocal track ready with the mic armed. Press Rec to record. “${mode.label}” mode: ${mode.hint}`,
    ),
    kind: 'success',
    dedupeKey: 'start-voice',
  });
}

/**
 * «Afínala con el tema» de la Guía y la paleta: la toma abierta en el Editor
 * de audio, o la última de la pista Voz. Elige con `tuneTargetClip`, la MISMA
 * regla que Audio → Afinar al tema (flow-tune.ts): dos reglas acababan
 * afinando clips distintos según desde dónde lo pidieras. Sin toma, lo dice en
 * vez de abrir un panel vacío.
 */
export function tuneLatestTake(): void {
  const clipId = tuneTargetClip(store.project, useUiStore.getState().audioClipId);
  if (!clipId) {
    toast({
      text: tr(
        'No hay voz que afinar: graba una toma en la pista Voz o abre un clip de audio.',
        'No vocal to tune: record a take on the Vocal track or open an audio clip.',
      ),
      kind: 'warning',
    });
    return;
  }
  openTuneToSong(clipId);
}

/** Pantalla completa (F11 también la alterna desde el main). */
export function toggleFullScreen(): void {
  void window.orbit?.window.toggleFullScreen();
}

// ── Registro de la paleta ────────────────────────────────────────────────────

let registered = false;

export function registerDefaultCommands(): void {
  if (registered) return;
  registered = true;
  // Las acciones del editor que esté delante (registerEditorPaletteProvider)
  // salen primero: la paleta sabe cuál es por el mapa de ventanas.
  setPaletteWindowSource(() => useUiStore.getState().windows);
  setPaletteWindowFocus((id) => {
    if ((WINDOW_IDS as readonly string[]).includes(id)) useUiStore.getState().focusWindow(id as WindowId);
  });
  // Con el Piano Roll cerrado sus acciones no están registradas: «slide»
  // tiene que llevar igual a donde se hace (crítico ronda 2, C-26).
  registerPaletteProvider(() =>
    closedEditorFallbacks(hasEditorPaletteProvider('pianoRoll'), {
      openPianoRoll: () => useUiStore.getState().openWindow('pianoRoll'),
      notify: (text) => toast({ text, kind: 'info', dedupeKey: 'palette-slide' }),
    }),
  );
  registerPaletteProvider((): PaletteCommand[] => {
    const ui = useUiStore.getState();
    const { away } = ui;
    const rec = useRecorderStore.getState();
    const live = useLiveInputStore.getState();
    const last = useParamTouch.getState().last;
    // Ni uno que no se automatiza, ni el de un efecto que ya se quitó.
    const touched = last && isAutomatableParamRef(last, store.project) ? last : null;
    const paramRec = useParamRecord.getState();
    const pattern = activePattern();
    const FILE = tr('Archivo', 'File');
    const PATTERN = tr('Patrón', 'Pattern');
    const VIEW = tr('Ver', 'View');
    const HELP = tr('Ayuda', 'Help');
    const TRANSPORT = tr('Transporte', 'Transport');
    const RECORD = tr('Grabar', 'Record');
    return [
      // Archivo
      { id: 'archivo.nuevo', title: tr('Nuevo proyecto', 'New project'), group: FILE, run: () => newProject() },
      {
        // Solo vivía en la pantalla de inicio: buscar «nuevo beat» en Ctrl+K
        // daba «Pantalla de inicio» y «Grabar voz sobre un beat…».
        id: 'archivo.nuevo-beat',
        title: tr('Nuevo beat', 'New beat'),
        group: FILE,
        keywords: 'empezar proyecto kit kick clap hat 808 rack componer start project drums',
        run: () => void startNewBeat(),
      },
      { id: 'archivo.abrir', title: tr('Abrir proyecto…', 'Open project…'), group: FILE, shortcut: 'Ctrl+O', run: () => void openProject() },
      // Recientes: uno por archivo, con su nombre en el título para que se
      // encuentren escribiendo el nombre del beat y no "reciente".
      ...useRecentProjects
        .getState()
        .list.filter((r) => r.exists)
        .map((r) => ({
          id: `archivo.reciente.${r.path}`,
          title: tr(`Abrir reciente: ${r.name}`, `Open recent: ${r.name}`),
          group: FILE,
          // Solo cuando lo escrito está en su título: con la ruta como palabra
          // clave, «pitch» o «grabar» devolvían media lista de recientes.
          strictName: r.name,
          run: () => void openRecentProject(r.path),
        })),
      { id: 'archivo.guardar', title: tr('Guardar proyecto', 'Save project'), group: FILE, shortcut: 'Ctrl+S', run: () => void saveProject() },
      { id: 'archivo.guardar-como', title: tr('Guardar proyecto como…', 'Save project as…'), group: FILE, run: () => void saveProject(true) },
      {
        id: 'archivo.guardar-con-audios',
        title: tr('Guardar con sus audios…', 'Save with its audio…'),
        group: FILE,
        keywords: 'llevar otro pc carpeta empaquetar tomas voz compartir portable collect bundle package share',
        run: () => void saveProjectWithAudios(),
      },
      {
        id: 'archivo.importar-audio',
        title: tr('Importar audio…', 'Import audio…'),
        group: FILE,
        keywords: 'beat instrumental loop wav mp3 ogg flac sample traer cargar import load bring',
        shortcut: 'Ctrl+I',
        run: () => void importAudioToPlaylist(),
      },
      { id: 'archivo.importar-midi', title: tr('Importar MIDI…', 'Import MIDI…'), group: FILE, keywords: 'mid smf import', run: () => void importMidi() },
      ...(Object.keys(useMissingSamples.getState().refs).length > 0
        ? [{
            id: 'archivo.buscar-audios',
            title: tr('Buscar los audios que faltan…', 'Find missing audio…'),
            group: FILE,
            keywords: 'recuperar voz tomas carpeta perdidos mudo recover missing takes folder',
            run: () => void findMissingSamples(),
          }]
        : []),
      { id: 'archivo.exportar', title: tr('Exportar…', 'Export…'), group: FILE, keywords: 'wav mp3 stems render export bounce', run: () => toggleWindowShown('export') },
      {
        id: 'ayuda.atajos',
        title: tr('Atajos de teclado…', 'Keyboard shortcuts…'),
        group: HELP,
        shortcut: 'F1',
        keywords: 'teclas chuleta shortcuts ayuda keys cheatsheet help',
        run: () => useUiStore.setState({ shortcutsOpen: true }),
      },
      {
        id: 'archivo.repetir-export',
        title: tr('Repetir el último export', 'Repeat last export'),
        group: FILE,
        shortcut: 'Ctrl+E',
        keywords: 'render wav rapido otra vez again quick export',
        run: () => void repeatLastExport(),
      },
      // Patrón (sobre el activo; los títulos llevan su nombre para que no
      // haya duda de a cuál le vas a dar).
      ...(pattern
        ? [
            {
              id: 'patron.nuevo',
              title: tr('Nuevo patrón', 'New pattern'),
              group: PATTERN,
              keywords: 'pattern escena crear anadir vacio scene create add empty',
              run: () => addPattern(),
            },
            {
              id: 'patron.clonar',
              title: tr(`Clonar "${localizedDefaultName(pattern.name)}"`, `Clone "${localizedDefaultName(pattern.name)}"`),
              group: PATTERN,
              keywords: 'pattern duplicar copia duplicate copy',
              run: () => clonePattern(),
            },
            {
              id: 'patron.renombrar',
              title: tr(`Renombrar "${localizedDefaultName(pattern.name)}"…`, `Rename "${localizedDefaultName(pattern.name)}"…`),
              group: PATTERN,
              keywords: 'pattern nombre name',
              run: () => renamePattern(),
            },
            // Con un solo patrón el comando NO aparece: core lanza si se
            // intenta y la paleta no sabe pintar comandos deshabilitados.
            ...(canRemovePattern()
              ? [
                  {
                    id: 'patron.borrar',
                    title: tr(
                      `Borrar "${localizedDefaultName(pattern.name)}"${patternClipsHint(pattern.id)}`,
                      `Delete "${localizedDefaultName(pattern.name)}"${patternClipsHint(pattern.id)}`,
                    ),
                    group: PATTERN,
                    shortcut: tr('Ctrl+Shift+Supr', 'Ctrl+Shift+Del'),
                    keywords: 'pattern eliminar quitar suprimir delete remove',
                    run: () => removeActivePattern(),
                  },
                ]
              : []),
          ]
        : []),
      // Ventanas
      // Ventanas: nombre, atajo y sinónimos salen del catálogo (window-catalog).
      ...WINDOW_IDS.map((id) => {
        const w = WINDOW_CATALOG[id];
        return {
          id: `ver.${id}`,
          title: tr(`Abrir ${w.name}`, `Open ${w.name}`),
          // «Orbit» lo llevan tres y no distingue ninguna.
          name: w.name.replace(/^Orbit /, ''),
          group: VIEW,
          keywords: windowKeywords(id),
          ...(w.key ? { shortcut: w.key } : null),
          // Traer al frente si está tapada, cerrar solo si ya se ve (C-17).
          run: () => toggleWindowShown(id),
        };
      }),
      {
        id: 'ver.browser',
        title: ui.browserOpen
          ? tr(`Ocultar el ${PANEL_NAMES.browser.name}`, `Hide the ${PANEL_NAMES.browser.name}`)
          : tr(`Mostrar el ${PANEL_NAMES.browser.name}`, `Show the ${PANEL_NAMES.browser.name}`),
        name: PANEL_NAMES.browser.name,
        group: VIEW,
        keywords: PANEL_NAMES.browser.aliases.join(' '),
        run: () => useUiStore.setState((s) => ({ browserOpen: !s.browserOpen })),
      },
      {
        id: 'ver.claude',
        title: ui.claudePanelOpen
          ? tr(`Ocultar el ${midSentence(PANEL_NAMES.claude.name)}`, `Hide the ${PANEL_NAMES.claude.name}`)
          : tr(`Mostrar el ${midSentence(PANEL_NAMES.claude.name)}`, `Show the ${PANEL_NAMES.claude.name}`),
        name: PANEL_NAMES.claude.name,
        group: VIEW,
        keywords: PANEL_NAMES.claude.aliases.join(' '),
        run: () => useUiStore.setState((s) => ({ claudePanelOpen: !s.claudePanelOpen })),
      },
      {
        id: 'ver.compacto',
        title: ui.compact
          ? tr(`Salir del ${midSentence(PANEL_NAMES.focus.name)}`, `Exit ${PANEL_NAMES.focus.name}`)
          : PANEL_NAMES.focus.name,
        group: VIEW,
        keywords: PANEL_NAMES.focus.aliases.join(' '),
        run: () => useUiStore.setState((s) => ({ compact: !s.compact })),
      },
      {
        id: 'ver.ventanas.quitar',
        title: away === 'all' ? tr('Devolver las ventanas a su sitio', 'Bring the windows back') : tr('Quitar de en medio las ventanas', 'Clear windows out of the way'),
        group: VIEW,
        shortcut: 'F12',
        keywords: 'esconder ocultar despejar limpiar escritorio hide windows clear desktop',
        run: () => toggleWindowsAway('all'),
      },
      {
        id: 'ver.efectos.quitar',
        title: away === 'effects' ? tr('Devolver las ventanas de efecto', 'Bring the effect windows back') : tr('Quitar de en medio las de efecto', 'Clear effect windows out of the way'),
        group: VIEW,
        shortcut: 'Alt+F12',
        keywords: 'esconder ocultar plugins efectos hide effect windows',
        run: () => toggleWindowsAway('effects'),
      },
      {
        id: 'ayuda.guia',
        title: tr('Guía del estudio', 'Studio guide'),
        group: HELP,
        keywords: 'ayuda tutorial empezar primeros pasos flujo help start getting started workflow',
        run: () => openStudioGuide(),
      },
      {
        id: 'ayuda.inicio',
        title: tr('Pantalla de inicio', 'Start screen'),
        group: HELP,
        keywords: 'empezar bienvenida inicio nuevo beat grabar voz plantilla abrir recientes start welcome home new record vocal template open recent',
        run: () => openStartScreen(),
      },
      {
        id: 'ver.pantalla-completa',
        title: tr('Pantalla completa', 'Full screen'),
        group: VIEW,
        shortcut: 'F11',
        keywords: 'fullscreen completa maximizar ocultar barra ventana f11 maximize hide bar window',
        run: () => toggleFullScreen(),
      },
      {
        id: 'archivo.voz-sobre-beat',
        title: tr('Grabar voz sobre un beat…', 'Record vocals over a beat…'),
        group: FILE,
        keywords: 'empezar nuevo proyecto plantilla voz beat instrumental importar grabar start new project template vocal voice import record',
        run: () => void startVoiceOverBeat(),
      },
      {
        id: 'ver.acerca-de',
        title: tr('Acerca de Orbit Studio', 'About Orbit Studio'),
        group: VIEW,
        keywords: 'version build about electron chrome node info',
        run: () => useUiStore.setState({ aboutOpen: true }),
      },
      // Transporte
      {
        id: 'transporte.play',
        title: ui.playing ? tr('Detener (Stop)', 'Stop') : tr('Reproducir (Play)', 'Play'),
        group: TRANSPORT,
        shortcut: tr('Espacio', 'Space'),
        run: () => void togglePlay(),
      },
      {
        id: 'transporte.play-pat',
        title: tr('Reproducir patrón (Channel Rack)', 'Play pattern (Channel Rack)'),
        group: TRANSPORT,
        keywords: 'pat channel rack beat pattern play',
        run: () => playDirect('pattern'),
      },
      {
        id: 'transporte.play-song',
        title: tr('Reproducir canción (Playlist)', 'Play song (Playlist)'),
        group: TRANSPORT,
        keywords: 'song playlist arreglo arrangement play',
        run: () => playDirect('song'),
      },
      { id: 'transporte.pausa', title: tr('Pausa (conserva la posición)', 'Pause (keeps position)'), group: TRANSPORT, run: () => pausePlayback() },
      { id: 'transporte.stop', title: tr('Detener y volver al inicio', 'Stop and return to start'), group: TRANSPORT, run: () => stopPlayback() },
      {
        id: 'transporte.modo',
        title:
          ui.playMode === 'song'
            ? tr('Cambiar a modo Patrón', 'Switch to Pattern mode')
            : tr('Cambiar a modo Canción', 'Switch to Song mode'),
        group: TRANSPORT,
        shortcut: 'L',
        run: () => setPlayMode(ui.playMode === 'song' ? 'pattern' : 'song'),
      },
      {
        id: 'transporte.metronomo',
        title: ui.metronome
          ? tr('Apagar el metrónomo', 'Turn metronome off')
          : tr('Encender el metrónomo', 'Turn metronome on'),
        group: TRANSPORT,
        run: () => {
          const next = !useUiStore.getState().metronome;
          useUiStore.setState({ metronome: next });
          engine.setMetronome(next);
        },
      },
      ...(rec.phase === 'idle'
        ? [
            {
              // Una sola entrada para preparar la pista Voz y grabar: la misma
              // que Grabar → Preparar y grabar voz… y la entrada Voz del menú
              // del botón de grabar. Conserva el id de la antigua «Preparar
              // para grabar voz»: la paleta recuerda por id los comandos usados.
              id: 'grabar.preparar-voz',
              title: tr('Preparar y grabar voz…', 'Set up and record vocals…'),
              group: RECORD,
              keywords: 'voz vocal toma rec record cantar rap micro pista armar preparar cabina voice take sing mic track arm prepare booth',
              // Con «…»: abre «Preparar la voz» (entrada, nivel, latencia y
              // pista) en vez de grabar a ciegas, igual que el menú.
              run: () => openVoicePrep(),
            },
            {
              id: 'grabar.voz-ahora',
              title: tr('Grabar voz ahora', 'Record vocals now'),
              group: RECORD,
              keywords: 'voz vocal toma rec record cantar rap micro ya directo voice take sing mic now direct',
              run: () => recordVoiceTake(),
            },
          ]
        : []),
      ...(rec.phase === 'idle'
        ? (() => {
            // «Grabar con autotune» se lee del PROYECTO al abrir la paleta: el
            // mismo interruptor que el menú del botón de grabar.
            const tune = recordAutotuneView();
            if (tune.trackIndex === null) return [];
            return [
              {
                id: 'grabar.con-autotune',
                title: tune.on
                  ? tr('Grabar sin Orbit Tune (devolverlo a los efectos)', 'Record without Orbit Tune (back to the effects)')
                  : RECORD_AUTOTUNE_LABEL,
                group: RECORD,
                keywords: 'autotune afinar efectos de entrada imprimir impreso input fx print toma impresa voz cruda modo directo baja latencia tune effects printed take raw vocal direct mode low latency',
                run: () => toggleRecordAutotune(),
              },
            ];
          })()
        : []),
      {
        id: 'transporte.grabar',
        title:
          rec.phase === 'recording'
            ? tr('Parar la grabación de micro', 'Stop mic recording')
            : tr('Grabar el micro a la playlist', 'Record the mic to the playlist'),
        group: RECORD,
        keywords: 'voz toma record rec voice vocal take',
        shortcut: 'Alt+R',
        // El mismo camino que el botón de grabar (modo, cuenta y aviso).
        run: () => toggleRecordFromUi(),
      },
      ...(canRecordAgain()
        ? [
            {
              id: 'transporte.otra-vez',
              title: tr('Otra vez: repetir la última línea', 'Again: redo the last line'),
              group: RECORD,
              keywords: 'repetir toma voz encima punch retake redo take again',
              shortcut: 'Shift+Alt+R',
              run: () => recordAgainFromUi(),
            },
          ]
        : []),
      {
        id: 'transporte.midi',
        title: live.armed
          ? tr('Desarmar la grabación MIDI', 'Disarm MIDI recording')
          : tr('Armar la grabación MIDI', 'Arm MIDI recording'),
        group: TRANSPORT,
        keywords: 'teclado tocar en vivo keyboard play live',
        run: () => toggleMidiArmed(),
      },
      {
        id: 'transporte.piano-pc',
        title: live.pcPiano
          ? tr('Dejar de tocar notas con el teclado del PC', 'Stop playing notes with the computer keyboard')
          : tr('Tocar notas con el teclado del PC', 'Play notes with the computer keyboard'),
        group: TRANSPORT,
        shortcut: 'Ctrl+T',
        keywords: 'piano letras filas typing keyboard letters rows',
        run: () => togglePcPiano(),
      },
      {
        id: 'transporte.grabar-perillas',
        title: paramRec.armed
          ? tr('Desarmar la grabación de perillas', 'Disarm knob recording')
          : tr('Armar la grabación de perillas', 'Arm knob recording'),
        group: TRANSPORT,
        keywords: 'automatizacion movimientos mandos knob automation moves controls',
        run: () => toggleParamRecordArmed(),
      },
      // Layouts de ventanas: predefinidos y los guardados en el proyecto.
      ...LAYOUT_PRESETS.map((preset) => ({
        id: `layout.${preset.id}`,
        title: tr(`Organizar: ${preset.name}`, `Arrange: ${preset.name}`),
        group: VIEW,
        keywords: `layout escritorio ventanas disposicion workspace windows arrange ${preset.hint}`,
        run: () => applyPresetUnfocused(preset.id),
      })),
      ...listLayouts().map((name) => ({
        id: `layout.guardado.${name}`,
        title: tr(`Organizar (guardado): ${name}`, `Arrange (saved): ${name}`),
        group: VIEW,
        keywords: 'layout escritorio ventanas disposicion proyecto workspace windows arrange project saved',
        run: () => applyLayoutUnfocused(name),
      })),
      // Acciones del flujo (afinar al tema, cuadrar…): solo las que ya tienen
      // manejador. Mismo id estable que en los menús.
      ...availableFlowActions()
        .filter(({ disabled }) => !disabled)
        .map(({ info }) => ({
          id: info.id,
          title: info.label,
          group: info.menu,
          keywords: info.keywords,
          ...(info.shortcut ? { shortcut: info.shortcut } : null),
          run: () => flowActionHandler(info.id)?.run(),
        })),
      // Automatización del último parámetro tocado (el atajo de FL).
      ...(touched
        ? [
            {
              id: 'auto.clip-ultimo',
              title: tr(
                `Automatizar ${describeParamRef(touched, store.project)}`,
                `Automate ${describeParamRef(touched, store.project)}`,
              ),
              group: tr('Automatización', 'Automation'),
              keywords: 'ultimo parametro tocado perilla clip curva last touched parameter knob curve automate',
              run: () => createAutomationClipFor(touched),
            },
            {
              id: 'auto.lfo-ultimo',
              title: findLfoFor(touched, store.project)
                ? tr(
                    `Ajustar LFO en ${describeParamRef(touched, store.project)}`,
                    `Adjust LFO on ${describeParamRef(touched, store.project)}`,
                  )
                : tr(
                    `Añadir LFO en ${describeParamRef(touched, store.project)}`,
                    `Add LFO on ${describeParamRef(touched, store.project)}`,
                  ),
              group: tr('Automatización', 'Automation'),
              keywords: 'ultimo parametro tocado modulacion last touched parameter modulation',
              run: () => addLfoFor(touched),
            },
          ]
        : []),
    ];
  });
  // Los sonidos de la librería (crítico C-26): solo salen buscando, y el
  // manifest se pide ya para que estén en la primera apertura.
  registerPaletteProvider(soundCommands);
  preloadPaletteSounds();
}
