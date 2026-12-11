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

import { createPattern, describeParamRef, newId, type Id, type Note, type Pattern } from '@orbit/core';
import { repeatLastExport } from '../export';
import { engine, pausePlayback, setActivePattern, setPlayMode, stopPlayback, store, togglePlay } from '../state/app';
import { askName } from '../shell/name-dialog';
import { playDirect } from '../shell/Transport';
import { toggleRecordFromUi } from '../shell/RecordMenu';
import { toggleMidiArmed, useLiveInputStore } from '../state/live-input';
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
  saveProject,
  useRecentProjects,
} from '../state/project-file';
import { toggleRecording, useRecorderStore } from '../state/recorder';
import { RECORD_MODE_LABELS } from '../state/record-plan';
import { recordAutotuneView, toggleRecordAutotune } from '../state/record-autotune-action';
import { RECORD_AUTOTUNE_LABEL } from '../shell/transport-menus';
import { openTuneToSong } from '../state/flow-tune';
import { toast } from '../state/toasts';
import { WINDOW_IDS, useUiStore } from '../state/ui';
import { prepareVocalSetup } from '../state/vocal';
import { availableFlowActions, flowActionHandler } from '../shell/menu-model';
import { openStudioGuide } from '../shell/StudioNavigation';
import {
  GRABAR_VOZ_DESKTOP,
  NEW_BEAT_DESKTOP,
  VOICE_TEMPLATE_ID,
  desktopForTemplate,
  openStartScreen,
  voiceStartNotice,
} from '../shell/start-flow';
import { PANEL_NAMES, WINDOW_CATALOG, windowKeywords } from '../shell/window-catalog';
import { tuneTargetClip } from '../editors/audio/tune-panel-model';
import { importAudioToPlaylist } from './import-audio';
import { registerPaletteProvider, type PaletteCommand } from './registry';


// ── Acciones de patrón ───────────────────────────────────────────────────────

/**
 * Aviso de las acciones de patrón, por la cola de avisos. Con clave propia: un
 * borrado detrás de otro actualiza el aviso en vez de apilar dos.
 */
function patternNotice(notice: string): void {
  toast({ text: notice, kind: 'info', dedupeKey: 'pattern-actions', ttlMs: 5000 });
}

/**
 * Patrón activo DE VERDAD: `activePatternId` es estado de UI y nadie lo limpia
 * al borrar, así que puede apuntar a un patrón que ya no existe. Cae al primero
 * de la lista, igual que hacen el rack y la Vista Live.
 */
export function activePattern(): Pattern | undefined {
  const project = store.project;
  const id = useUiStore.getState().activePatternId;
  if (id !== null && project.patterns[id]) return project.patterns[id];
  const first = project.patternOrder[0];
  return first ? project.patterns[first] : undefined;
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
  return ` (y ${clips} ${clips === 1 ? 'clip' : 'clips'} de la playlist)`;
}

/** Crea un patrón vacío al final y lo deja activo. */
export function addPattern(): void {
  const p = createPattern(store.project.patternOrder.length);
  store.dispatch({ type: 'addPattern', pattern: p }, { label: `Añadir "${p.name}"` });
  setActivePattern(p.id);
}

/** Clona un patrón (notas incluidas, con ids nuevos) justo detrás y lo activa. */
export function clonePattern(patternId?: Id): void {
  const pattern = patternId ? store.project.patterns[patternId] : activePattern();
  if (!pattern) return;
  const notes: Record<Id, Note[]> = {};
  for (const [channelId, list] of Object.entries(pattern.notes)) {
    notes[channelId] = list.map((n) => ({ ...n, id: newId() }));
  }
  const clon: Pattern = {
    id: newId(),
    name: `${pattern.name} (copia)`,
    color: pattern.color,
    length: pattern.length,
    notes,
  };
  const index = store.project.patternOrder.indexOf(pattern.id);
  store.dispatch(
    { type: 'addPattern', pattern: clon, index: index + 1 },
    { label: `Clonar "${pattern.name}"` },
  );
  setActivePattern(clon.id);
}

/** Renombra pidiendo el nombre (mismo diálogo que el resto del shell). */
export function renamePattern(patternId?: Id): void {
  const pattern = patternId ? store.project.patterns[patternId] : activePattern();
  if (!pattern) return;
  void askName({
    title: `Renombrar «${pattern.name}»`,
    label: 'Nombre del patrón',
    initial: pattern.name,
    confirmLabel: 'Renombrar',
  }).then((name) => {
    if (name === null || name === pattern.name) return;
    store.dispatch(
      { type: 'patchPattern', patternId: pattern.id, patch: { name } },
      { label: `Renombrar patrón a "${name}"` },
    );
  });
}

/** Color del patrón (el de sus pads en Live y el de sus clips en la playlist). */
export function setPatternColor(patternId: Id, color: string): void {
  const pattern = store.project.patterns[patternId];
  if (!pattern || pattern.color === color) return;
  store.dispatch(
    { type: 'patchPattern', patternId, patch: { color } },
    { label: `Color de "${pattern.name}"`, mergeKey: `pattern:${patternId}:color` },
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
    patternNotice('No se puede borrar el último patrón: el proyecto siempre tiene uno.');
    return;
  }
  const index = store.project.patternOrder.indexOf(patternId);
  const hint = patternClipsHint(patternId);
  store.dispatch({ type: 'removePattern', patternId }, { label: `Borrar "${pattern.name}"` });

  // El patrón activo es estado de UI y core no lo toca: si apuntaba al que se
  // acaba de borrar, salta al vecino de abajo (o al último si era el final).
  // Sin esto, addNotes y compañía tirarían por el `must` de core.
  const active = useUiStore.getState().activePatternId;
  if (active === null || !store.project.patterns[active]) {
    const order = store.project.patternOrder;
    const next = order[Math.min(index, order.length - 1)];
    if (next) setActivePattern(next);
  }
  patternNotice(`Borrado "${pattern.name}"${hint} · Ctrl+Z lo devuelve entero.`);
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

/** «Nuevo beat»: proyecto vacío (pregunta si hay cambios) y el escritorio de componer. */
export async function startNewBeat(): Promise<void> {
  const before = store.project.id;
  await newProject();
  if (store.project.id === before) return;
  applyPresetUnfocused(NEW_BEAT_DESKTOP);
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
    text: `Pista Voz lista con el micro armado. Pulsa Rec para grabar. Modo «${mode.label}»: ${mode.hint}`,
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
    toast({ text: 'No hay voz que afinar: graba una toma en la pista Voz o abre un clip de audio.', kind: 'warning' });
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
  registerPaletteProvider((): PaletteCommand[] => {
    const ui = useUiStore.getState();
    const rec = useRecorderStore.getState();
    const live = useLiveInputStore.getState();
    const touched = useParamTouch.getState().last;
    const paramRec = useParamRecord.getState();
    const pattern = activePattern();
    return [
      // Archivo
      { id: 'archivo.nuevo', title: 'Nuevo proyecto', group: 'Archivo', run: () => newProject() },
      { id: 'archivo.abrir', title: 'Abrir proyecto…', group: 'Archivo', shortcut: 'Ctrl+O', run: () => void openProject() },
      // Recientes: uno por archivo, con su nombre en el título para que se
      // encuentren escribiendo el nombre del beat y no "reciente".
      ...useRecentProjects
        .getState()
        .list.filter((r) => r.exists)
        .map((r) => ({
          id: `archivo.reciente.${r.path}`,
          title: `Abrir reciente: ${r.name}`,
          group: 'Archivo',
          // Solo cuando lo escrito está en su título: con la ruta como palabra
          // clave, «pitch» o «grabar» devolvían media lista de recientes.
          strictName: r.name,
          run: () => void openRecentProject(r.path),
        })),
      { id: 'archivo.guardar', title: 'Guardar proyecto', group: 'Archivo', shortcut: 'Ctrl+S', run: () => void saveProject() },
      { id: 'archivo.guardar-como', title: 'Guardar proyecto como…', group: 'Archivo', run: () => void saveProject(true) },
      {
        id: 'archivo.importar-audio',
        title: 'Importar audio…',
        group: 'Archivo',
        keywords: 'beat instrumental loop wav mp3 ogg flac sample traer cargar',
        shortcut: 'Ctrl+I',
        run: () => void importAudioToPlaylist(),
      },
      { id: 'archivo.importar-midi', title: 'Importar MIDI…', group: 'Archivo', keywords: 'mid smf', run: () => void importMidi() },
      { id: 'archivo.exportar', title: 'Exportar…', group: 'Archivo', keywords: 'wav mp3 stems render', run: () => ui.openWindow('export') },
      {
        id: 'ayuda.atajos',
        title: 'Atajos de teclado…',
        group: 'Ayuda',
        shortcut: 'F1',
        keywords: 'teclas chuleta shortcuts ayuda',
        run: () => useUiStore.setState({ shortcutsOpen: true }),
      },
      {
        id: 'archivo.repetir-export',
        title: 'Repetir el último export',
        group: 'Archivo',
        shortcut: 'Ctrl+E',
        keywords: 'render wav rapido otra vez',
        run: () => void repeatLastExport(),
      },
      // Patrón (sobre el activo; los títulos llevan su nombre para que no
      // haya duda de a cuál le vas a dar).
      ...(pattern
        ? [
            {
              id: 'patron.nuevo',
              title: 'Nuevo patrón',
              group: 'Patrón',
              keywords: 'pattern escena crear anadir vacio',
              run: () => addPattern(),
            },
            {
              id: 'patron.clonar',
              title: `Clonar "${pattern.name}"`,
              group: 'Patrón',
              keywords: 'pattern duplicar copia',
              run: () => clonePattern(),
            },
            {
              id: 'patron.renombrar',
              title: `Renombrar "${pattern.name}"…`,
              group: 'Patrón',
              keywords: 'pattern nombre',
              run: () => renamePattern(),
            },
            // Con un solo patrón el comando NO aparece: core lanza si se
            // intenta y la paleta no sabe pintar comandos deshabilitados.
            ...(canRemovePattern()
              ? [
                  {
                    id: 'patron.borrar',
                    title: `Borrar "${pattern.name}"${patternClipsHint(pattern.id)}`,
                    group: 'Patrón',
                    shortcut: 'Ctrl+Shift+Supr',
                    keywords: 'pattern eliminar quitar suprimir',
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
          title: `Abrir ${w.name}`,
          group: 'Ver',
          keywords: windowKeywords(id),
          ...(w.key ? { shortcut: w.key } : null),
          run: () => useUiStore.getState().openWindow(id),
        };
      }),
      {
        id: 'ver.browser',
        title: `${ui.browserOpen ? 'Ocultar' : 'Mostrar'} el ${PANEL_NAMES.browser.name}`,
        group: 'Ver',
        keywords: PANEL_NAMES.browser.aliases.join(' '),
        run: () => useUiStore.setState((s) => ({ browserOpen: !s.browserOpen })),
      },
      {
        id: 'ver.claude',
        title: `${ui.claudePanelOpen ? 'Ocultar' : 'Mostrar'} el ${PANEL_NAMES.claude.name.toLowerCase()}`,
        group: 'Ver',
        keywords: PANEL_NAMES.claude.aliases.join(' '),
        run: () => useUiStore.setState((s) => ({ claudePanelOpen: !s.claudePanelOpen })),
      },
      {
        id: 'ver.compacto',
        title: ui.compact ? `Salir del ${PANEL_NAMES.focus.name.toLowerCase()}` : PANEL_NAMES.focus.name,
        group: 'Ver',
        keywords: PANEL_NAMES.focus.aliases.join(' '),
        run: () => useUiStore.setState((s) => ({ compact: !s.compact })),
      },
      {
        id: 'ayuda.guia',
        title: 'Guía del estudio',
        group: 'Ayuda',
        keywords: 'ayuda tutorial empezar primeros pasos flujo',
        run: () => openStudioGuide(),
      },
      {
        id: 'ayuda.inicio',
        title: 'Pantalla de inicio',
        group: 'Ayuda',
        keywords: 'empezar bienvenida inicio nuevo beat grabar voz plantilla abrir recientes',
        run: () => openStartScreen(),
      },
      {
        id: 'ver.pantalla-completa',
        title: 'Pantalla completa',
        group: 'Ver',
        shortcut: 'F11',
        keywords: 'fullscreen completa maximizar ocultar barra ventana f11',
        run: () => toggleFullScreen(),
      },
      {
        id: 'archivo.voz-sobre-beat',
        title: 'Grabar voz sobre un beat…',
        group: 'Archivo',
        keywords: 'empezar nuevo proyecto plantilla voz beat instrumental importar grabar',
        run: () => void startVoiceOverBeat(),
      },
      {
        id: 'ver.acerca-de',
        title: 'Acerca de Orbit Studio',
        group: 'Ver',
        keywords: 'version build about electron chrome node info',
        run: () => useUiStore.setState({ aboutOpen: true }),
      },
      // Transporte
      {
        id: 'transporte.play',
        title: ui.playing ? 'Detener (Stop)' : 'Reproducir (Play)',
        group: 'Transporte',
        shortcut: 'Espacio',
        run: () => void togglePlay(),
      },
      {
        id: 'transporte.play-pat',
        title: 'Reproducir patrón (Channel Rack)',
        group: 'Transporte',
        keywords: 'pat channel rack beat',
        run: () => playDirect('pattern'),
      },
      {
        id: 'transporte.play-song',
        title: 'Reproducir canción (Playlist)',
        group: 'Transporte',
        keywords: 'song playlist arreglo',
        run: () => playDirect('song'),
      },
      { id: 'transporte.pausa', title: 'Pausa (conserva la posición)', group: 'Transporte', run: () => pausePlayback() },
      { id: 'transporte.stop', title: 'Detener y volver al inicio', group: 'Transporte', run: () => stopPlayback() },
      {
        id: 'transporte.modo',
        title: ui.playMode === 'song' ? 'Cambiar a modo Patrón' : 'Cambiar a modo Canción',
        group: 'Transporte',
        shortcut: 'L',
        run: () => setPlayMode(ui.playMode === 'song' ? 'pattern' : 'song'),
      },
      {
        id: 'transporte.metronomo',
        title: ui.metronome ? 'Apagar el metrónomo' : 'Encender el metrónomo',
        group: 'Transporte',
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
              title: 'Preparar y grabar voz…',
              group: 'Grabar',
              keywords: 'voz vocal toma rec record cantar rap micro pista armar preparar cabina',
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
                title: tune.on ? 'Grabar sin autotune (devolverlo a los efectos)' : RECORD_AUTOTUNE_LABEL,
                group: 'Grabar',
                keywords: 'autotune afinar efectos de entrada imprimir impreso input fx print toma impresa voz cruda modo directo baja latencia',
                run: () => toggleRecordAutotune(),
              },
            ];
          })()
        : []),
      {
        id: 'transporte.grabar',
        title: rec.phase === 'recording' ? 'Parar la grabación de micro' : 'Grabar el micro a la playlist',
        group: 'Grabar',
        keywords: 'voz toma record rec',
        shortcut: 'Alt+R',
        // El mismo camino que el botón de grabar (modo, cuenta y aviso).
        run: () => toggleRecordFromUi(),
      },
      {
        id: 'transporte.midi',
        title: live.armed ? 'Desarmar la grabación MIDI' : 'Armar la grabación MIDI',
        group: 'Transporte',
        keywords: 'teclado tocar en vivo',
        run: () => toggleMidiArmed(),
      },
      {
        id: 'transporte.grabar-perillas',
        title: paramRec.armed
          ? 'Desarmar la grabación de perillas'
          : 'Armar la grabación de perillas',
        group: 'Transporte',
        keywords: 'automatizacion movimientos mandos knob',
        run: () => toggleParamRecordArmed(),
      },
      // Layouts de ventanas: predefinidos y los guardados en el proyecto.
      ...LAYOUT_PRESETS.map((preset) => ({
        id: `layout.${preset.id}`,
        title: `Organizar: ${preset.name}`,
        group: 'Ver',
        keywords: `layout escritorio ventanas disposicion ${preset.hint}`,
        run: () => applyPresetUnfocused(preset.id),
      })),
      ...listLayouts().map((name) => ({
        id: `layout.guardado.${name}`,
        title: `Organizar (guardado): ${name}`,
        group: 'Ver',
        keywords: 'layout escritorio ventanas disposicion proyecto',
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
              title: `Automatizar ${describeParamRef(touched, store.project)}`,
              group: 'Automatización',
              keywords: 'ultimo parametro tocado perilla clip curva',
              run: () => createAutomationClipFor(touched),
            },
            {
              id: 'auto.lfo-ultimo',
              title: `${findLfoFor(touched, store.project) ? 'Ajustar' : 'Añadir'} LFO en ${describeParamRef(touched, store.project)}`,
              group: 'Automatización',
              keywords: 'ultimo parametro tocado modulacion',
              run: () => addLfoFor(touched),
            },
          ]
        : []),
    ];
  });
}
