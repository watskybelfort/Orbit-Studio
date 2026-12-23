/**
 * Modelo de la barra de menús, sin React y sin leer ningún store.
 *
 * `buildMenus(snapshot, act)` recibe una FOTO del estado (lo que la barra lee
 * con getState() en el render que abre el menú) y las acciones a las que llama
 * cada entrada, y devuelve el árbol. Así el árbol se prueba entero en Node —qué
 * hay, en qué orden, qué está deshabilitado— sin montar la barra.
 *
 * El orden sigue el flujo de una sesión: traer el beat (Archivo), editar,
 * crear, GRABAR la voz, tratar el AUDIO, MEZCLAR, y ver/ayuda. Antes eran
 * Archivo · Editar · Patrón · Ver · Ayuda: grabar, afinar o mezclar no tenían
 * menú y el patrón ocupaba uno entero.
 *
 * Los nombres de las ventanas salen de `window-catalog.ts`, nunca de aquí.
 *
 * ── Acciones del flujo que llegan después ───────────────────────────────────
 *
 * Afinar al tema, Cuadrar al proyecto, Master a -14 LUFS… tienen su sitio en
 * los menús y en la paleta con un id ESTABLE (`FLOW_ACTIONS`), pero solo se
 * enseñan cuando alguien registra su manejador con `registerFlowAction`. Hasta
 * entonces no salen: una entrada que no hace nada es peor que una que no está.
 */

import { tr, trCount } from '@orbit/core';
import {
  IconClose,
  IconHeadphones,
  IconHelp,
  IconMetronome,
  IconMic,
  IconMidi,
  IconNew,
  IconOpen,
  IconPattern,
  IconSave,
  IconSearch,
  IconWave,
} from '../icons';
import type { WindowId, WindowsAway } from '../state/ui';
import {
  PANEL_NAMES,
  WINDOW_CATALOG,
  WINDOW_GROUPS,
  windowTooltip,
  windowsInGroup,
  type WindowIcon,
} from './window-catalog';
import { WINDOW_SUBTITLES } from './window-subtitles';

// ── Tipos ────────────────────────────────────────────────────────────────────

export interface MenuItem {
  label: string;
  /**
   * Qué es, en dos o tres palabras, pintado al lado del nombre y más tenue
   * («Orbit Nova» · sintetizador). Va APARTE del `label` a propósito: el label
   * de una ventana es su nombre del catálogo y tiene que coincidir con el del
   * título, la paleta y los atajos (un solo nombre por cosa).
   */
  subtitle?: string;
  icon?: WindowIcon;
  shortcut?: string;
  /** Explicación al pasar el ratón (por qué está gris, qué hace). */
  title?: string;
  disabled?: boolean;
  action?: () => void;
  /** Al señalarla con el ratón, antes de elegirla. */
  onPoint?: () => void;
  separator?: boolean;
  /**
   * Marca de estado a la izquierda. Los menús que ALTERNAN algo (ventanas,
   * paneles) tienen que decir cómo está eso ahora: sin la marca, "Mixer" no
   * distingue entre abrirlo y cerrarlo hasta que lo pulsas.
   */
  checked?: boolean;
  /** Submenú: sus entradas salen a la derecha en vez de alargar el desplegable. */
  submenu?: MenuItem[];
  /** Cabecera de grupo: no se pulsa, solo dice de qué va el bloque de abajo. */
  heading?: boolean;
  /** Borra algo: en rojo. */
  danger?: boolean;
}

export const MENU_ORDER = [
  'Archivo',
  'Editar',
  'Crear',
  'Grabar',
  'Audio',
  'Mezcla',
  'Ver',
  'Ayuda',
] as const;

export type MenuName = (typeof MENU_ORDER)[number];

/**
 * Lo que se LEE en la barra. `MenuName` es la clave (estable, en español, la
 * usan los tests y las acciones del flujo); esto es su nombre en el idioma de
 * la interfaz.
 */
export const MENU_LABELS: Readonly<Record<MenuName, string>> = {
  Archivo: tr('Archivo', 'File'),
  Editar: tr('Editar', 'Edit'),
  Crear: tr('Crear', 'Create'),
  Grabar: tr('Grabar', 'Record'),
  Audio: tr('Audio', 'Audio'),
  Mezcla: tr('Mezcla', 'Mix'),
  Ver: tr('Ver', 'View'),
  Ayuda: tr('Ayuda', 'Help'),
};

export interface Menu {
  name: MenuName;
  items: MenuItem[];
}

// ── Acciones del flujo (ids estables; el manejador llega cuando exista) ─────

export type FlowActionId =
  | 'audio.afinar-al-tema'
  | 'audio.cuadrar-al-proyecto'
  | 'mezcla.master-lufs'
  | 'mezcla.voz-encima';

export interface FlowActionInfo {
  id: FlowActionId;
  /** Texto de la entrada, igual en el menú y en la paleta. */
  label: string;
  /** Menú donde vive. */
  menu: MenuName;
  /** Para buscarla en la paleta (el glosario añade los sinónimos). */
  keywords: string;
  shortcut?: string;
}

export const FLOW_ACTIONS: Readonly<Record<FlowActionId, FlowActionInfo>> = {
  'audio.afinar-al-tema': {
    id: 'audio.afinar-al-tema',
    label: tr('Afinar al tema…', 'Tune to the song key…'),
    menu: 'Audio',
    keywords: 'afinar autotune pitch tonalidad escala voz acordes tune key scale vocal chords',
  },
  'audio.cuadrar-al-proyecto': {
    id: 'audio.cuadrar-al-proyecto',
    label: tr('Cuadrar al proyecto…', 'Fit to the project…'),
    menu: 'Audio',
    keywords: 'cuadrar warp stretch tempo bpm loop sample tonalidad fit match key',
  },
  'mezcla.master-lufs': {
    id: 'mezcla.master-lufs',
    label: tr('Master a −14 LUFS…', 'Master to −14 LUFS…'),
    menu: 'Mezcla',
    keywords: 'master masterizar lufs loudness streaming spotify mastering',
  },
  'mezcla.voz-encima': {
    id: 'mezcla.voz-encima',
    label: tr('Voz por encima del beat…', 'Vocals above the beat…'),
    menu: 'Mezcla',
    keywords: 'voz ducking sidechain mezcla vocal beat vocals mix',
  },
};

export interface FlowActionHandler {
  run(): void;
  /** Gris cuando no aplica ahora (sin clip elegido, por ejemplo). */
  disabled?: () => boolean;
}

const flowHandlers = new Map<FlowActionId, FlowActionHandler>();

/**
 * Da vida a una acción del flujo: desde ese momento sale en su menú y en la
 * paleta. Devuelve la función que la retira (para HMR y tests).
 */
export function registerFlowAction(id: FlowActionId, handler: FlowActionHandler): () => void {
  flowHandlers.set(id, handler);
  return () => {
    if (flowHandlers.get(id) === handler) flowHandlers.delete(id);
  };
}

/** El manejador registrado, o `undefined` si la acción aún no existe. */
export function flowActionHandler(id: FlowActionId): FlowActionHandler | undefined {
  return flowHandlers.get(id);
}

/** Las acciones del flujo que ya tienen manejador, con su estado de ahora. */
export function availableFlowActions(): { info: FlowActionInfo; disabled: boolean }[] {
  const out: { info: FlowActionInfo; disabled: boolean }[] = [];
  for (const info of Object.values(FLOW_ACTIONS)) {
    const handler = flowHandlers.get(info.id);
    if (handler) out.push({ info, disabled: handler.disabled?.() ?? false });
  }
  return out;
}

// ── La foto del estado y las acciones ───────────────────────────────────────

export interface MenuSnapshot {
  windowsOpen: Readonly<Record<WindowId, boolean>>;
  browserOpen: boolean;
  claudePanelOpen: boolean;
  compact: boolean;
  /** Ventanas quitadas de en medio con F12 (todas) o Alt+F12 (las de efecto). */
  away: WindowsAway;
  /** Patrón activo (nombre y la coletilla de clips que arrastraría borrarlo). */
  pattern: { name: string; clipsHint: string } | null;
  canRemovePattern: boolean;
  recents: readonly { path: string; name: string; exists: boolean }[];
  /** Audios del proyecto que no están en este equipo. */
  missingAudios?: number;
  templates: readonly { id: string; name: string; factory: boolean }[];
  undoLabel: string | null;
  redoLabel: string | null;
  /** Editor con el turno de edición (Piano Roll o Playlist), o null. */
  edit: { selectionCount: number; noun: string; canPaste: boolean } | null;
  layouts: { presets: readonly { id: string; name: string }[]; saved: readonly string[] };
  recording: {
    phase: 'idle' | 'countin' | 'recording' | 'saving';
    /** Hay una línea que repetir. */
    canRepeat?: boolean;
    countInBars: number;
    monitor: boolean;
    midiArmed: boolean;
    paramArmed: boolean;
    pcPiano: boolean;
    metronome: boolean;
  };
  /** Acciones del flujo con manejador (las demás no se enseñan). */
  flowActions: readonly { info: FlowActionInfo; disabled: boolean }[];
}

export interface MenuActions {
  toggleWindow(id: WindowId): void;
  openWindow(id: WindowId): void;
  /** Señalar la entrada de una ventana con el ratón, sin elegirla todavía. */
  pointWindow?(id: WindowId): void;
  // Archivo
  newProject(): void;
  newBeat(): void;
  newFromTemplate(id: string): void;
  startVoiceOverBeat(): void;
  saveAsTemplate(): void;
  openProject(): void;
  openRecent(path: string): void;
  clearRecents(): void;
  save(): void;
  saveAs(): void;
  saveWithAudios(): void;
  findMissingAudios(): void;
  importAudio(): void;
  importMidi(): void;
  repeatExport(): void;
  quit(): void;
  // Editar
  undo(): void;
  redo(): void;
  cut(): void;
  copy(): void;
  paste(): void;
  duplicate(): void;
  selectAll(): void;
  removeSelection(): void;
  // Crear
  addPattern(): void;
  clonePattern(): void;
  renamePattern(): void;
  removePattern(): void;
  // Grabar
  toggleRecording(): void;
  /** «Otra vez»: la última línea, desde el mismo sitio. */
  recordAgain(): void;
  /**
   * «Preparar y grabar voz…»: abre el panel de preparación (entrada, nivel,
   * pista y latencia) y se graba con su botón (C-06 del crítico: antes grababa
   * en el acto).
   */
  prepareVoice(): void;
  /** «Grabar voz ahora»: pista Voz, micro, modo Canción y la toma, sin preguntar. */
  recordVoice(): void;
  setCountIn(bars: number): void;
  /** Abre el panel «Escucharme en vivo». */
  openMonitor(): void;
  toggleMidiArmed(): void;
  toggleParamArmed(): void;
  togglePcPiano(): void;
  toggleMetronome(): void;
  openInputSettings(): void;
  // Ver
  toggleBrowser(): void;
  toggleClaude(): void;
  toggleFocus(): void;
  toggleAway(what: Exclude<WindowsAway, null>): void;
  toggleFullScreen(): void;
  applyPreset(id: string): void;
  applyLayout(name: string): void;
  saveLayout(): void;
  // Ayuda
  openGuide(): void;
  openStartScreen(): void;
  openShortcuts(): void;
  openPalette(): void;
  openAbout(): void;
  // Flujo
  runFlowAction(id: FlowActionId): void;
}

// ── Piezas compartidas ──────────────────────────────────────────────────────

const SEPARATOR: MenuItem = { label: '', separator: true };

/** "3 clips" pero "1 clip" (los sustantivos del editor vienen en plural). */
export function countLabel(n: number, plural: string): string {
  return `${n} ${n === 1 ? plural.slice(0, -1) : plural}`;
}

/**
 * "Cortar 3 clips" con selección; "Cortar" a secas y en gris sin ella. Antes
 * salía «Cortar 0 clips», que es un botón que promete no hacer nada.
 */
export function selectionLabel(verb: string, edit: MenuSnapshot['edit']): string {
  if (!edit || edit.selectionCount === 0) return verb;
  return `${verb} ${countLabel(edit.selectionCount, edit.noun)}`;
}

/**
 * Entrada que abre/cierra una ventana, con su ✓, su icono y su atajo. `point`
 * se llama al señalarla: entre señalar y pulsar da tiempo a pedir su código.
 */
export function windowItem(
  id: WindowId,
  windowsOpen: MenuSnapshot['windowsOpen'],
  run: (id: WindowId) => void,
  point?: (id: WindowId) => void,
): MenuItem {
  const w = WINDOW_CATALOG[id];
  return {
    label: w.name,
    icon: w.Icon,
    title: windowTooltip(id),
    ...(w.key ? { shortcut: w.key } : null),
    checked: windowsOpen[id],
    ...(point ? { onPoint: () => point(id) } : null),
    action: () => run(id),
  };
}

/**
 * Todas las ventanas por bloques del catálogo, con cabecera (menú «Más
 * herramientas» de la barra de editores). `exclude` quita las que ya tienen
 * botón propio al lado.
 */
export function toolItems(
  windowsOpen: MenuSnapshot['windowsOpen'],
  run: (id: WindowId) => void,
  exclude: readonly WindowId[] = [],
  point?: (id: WindowId) => void,
): MenuItem[] {
  const items: MenuItem[] = [];
  for (const group of WINDOW_GROUPS) {
    const list = windowsInGroup(group.id).filter((w) => !exclude.includes(w.id));
    if (list.length === 0) continue;
    items.push({ label: group.label, heading: true });
    for (const w of list) items.push(windowItem(w.id, windowsOpen, run, point));
  }
  return items;
}

/**
 * «Organizar»: los layouts por tarea, los guardados en el proyecto y guardar el
 * actual. Es la MISMA lista en el menú Ver y en el botón de la barra, con las
 * mismas palabras (antes uno decía layout y el otro escritorio).
 */
export function organizeItems(
  layouts: MenuSnapshot['layouts'],
  act: Pick<MenuActions, 'applyPreset' | 'applyLayout' | 'saveLayout'>,
): MenuItem[] {
  return [
    { label: tr('Según tu tarea', 'By task'), heading: true },
    ...layouts.presets.map((p) => ({ label: p.name, action: () => act.applyPreset(p.id) })),
    ...(layouts.saved.length > 0
      ? [
          { label: tr('Guardados en el proyecto', 'Saved in the project'), heading: true },
          ...layouts.saved.map((name) => ({ label: name, action: () => act.applyLayout(name) })),
        ]
      : []),
    SEPARATOR,
    // Siempre la última y siempre presente: es la forma de crear el primero.
    { label: tr('Guardar el escritorio actual…', 'Save the current workspace…'), action: () => act.saveLayout() },
  ];
}

function flowItems(snapshot: MenuSnapshot, menu: MenuName, act: MenuActions): MenuItem[] {
  return snapshot.flowActions
    .filter(({ info }) => info.menu === menu)
    .map(({ info, disabled }) => ({
      label: info.label,
      ...(info.shortcut ? { shortcut: info.shortcut } : null),
      disabled,
      action: () => act.runFlowAction(info.id),
    }));
}

/** Quita separadores al principio, al final y repetidos (si un bloque quedó vacío). */
function tidy(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const item of items) {
    if (item.separator && (out.length === 0 || out[out.length - 1]!.separator)) continue;
    out.push(item);
  }
  while (out.length > 0 && out[out.length - 1]!.separator) out.pop();
  return out;
}

// ── El árbol ────────────────────────────────────────────────────────────────

export function buildMenus(s: MenuSnapshot, act: MenuActions): Menu[] {
  const win = (id: WindowId) => windowItem(id, s.windowsOpen, act.toggleWindow, act.pointWindow);
  const open = (id: WindowId): MenuItem => ({ ...win(id), action: () => act.openWindow(id) });
  // Donde se elige una ventana entre todas, las de nombre de marca llevan
  // subtítulo («Orbit Nova» · sintetizador). Ver `window-subtitles.ts`.
  const titled = (item: MenuItem, id: WindowId): MenuItem => {
    const subtitle = WINDOW_SUBTITLES[id];
    return subtitle ? { ...item, subtitle } : item;
  };
  const noSelection = !s.edit || s.edit.selectionCount === 0;
  const rec = s.recording;

  const archivo: MenuItem[] = [
    { label: tr('Nuevo proyecto', 'New project'), icon: IconNew, shortcut: 'Ctrl+N', action: act.newProject },
    {
      label: tr('Nuevo beat', 'New beat'),
      icon: IconNew,
      title: tr(
        'Proyecto nuevo con un kit básico en el rack (kick, clap, hat, open hat y 808)',
        'New project with a basic kit in the rack (kick, clap, hat, open hat and 808)',
      ),
      action: act.newBeat,
    },
    {
      // Las plantillas eran una entrada suelta CADA UNA en el primer nivel: el
      // menú medía catorce líneas y «Abrir» quedaba enterrado.
      label: tr('Nuevo desde plantilla', 'New from template'),
      icon: IconNew,
      submenu: [
        { label: tr('De fábrica', 'Factory'), heading: true },
        ...s.templates
          .filter((t) => t.factory)
          .map((t) => ({ label: t.name, action: () => act.newFromTemplate(t.id) })),
        ...(s.templates.some((t) => !t.factory)
          ? [
              SEPARATOR,
              { label: tr('Tuyas', 'Yours'), heading: true },
              ...s.templates
                .filter((t) => !t.factory)
                .map((t) => ({ label: t.name, action: () => act.newFromTemplate(t.id) })),
            ]
          : []),
      ],
    },
    { label: tr('Abrir…', 'Open…'), icon: IconOpen, shortcut: 'Ctrl+O', action: act.openProject },
    {
      label: tr('Abrir reciente', 'Open recent'),
      icon: IconOpen,
      disabled: s.recents.length === 0,
      submenu: [
        ...s.recents.map((r) => ({
          // Un reciente que ya no está sale en gris en vez de desaparecer:
          // enterarse de que el archivo se movió vale más que una lista corta.
          label: r.exists ? r.name : tr(`${r.name} (no está)`, `${r.name} (missing)`),
          disabled: !r.exists,
          action: () => act.openRecent(r.path),
        })),
        SEPARATOR,
        { label: tr('Vaciar la lista', 'Clear the list'), action: act.clearRecents },
      ],
    },
    SEPARATOR,
    { label: tr('Guardar', 'Save'), icon: IconSave, shortcut: 'Ctrl+S', action: act.save },
    { label: tr('Guardar como…', 'Save as…'), shortcut: 'Ctrl+Shift+S', action: act.saveAs },
    {
      label: tr('Guardar con sus audios…', 'Save with its audio…'),
      title: tr('Una carpeta con el proyecto y todos sus audios, para abrirlo en otro PC', 'A folder with the project and all its audio, to open on another PC'),
      action: act.saveWithAudios,
    },
    { label: tr('Guardar como plantilla…', 'Save as template…'), action: act.saveAsTemplate },
    SEPARATOR,
    {
      // Lo primero de casi toda sesión: traer el beat. Antes solo se podía
      // arrastrando, y había «Importar MIDI…» pero no esto.
      label: tr('Importar audio…', 'Import audio…'),
      icon: IconWave,
      title: tr('Un beat, un loop o una toma (wav, mp3, ogg, flac) a la Playlist', 'A beat, a loop or a take (wav, mp3, ogg, flac) into the Playlist'),
      shortcut: 'Ctrl+I',
      action: act.importAudio,
    },
    { label: tr('Importar MIDI…', 'Import MIDI…'), icon: IconMidi, action: act.importMidi },
    // Solo si falta alguno: es la vuelta al aviso después de cerrarlo.
    ...(s.missingAudios
      ? [{ label: tr(`Buscar los audios que faltan (${s.missingAudios})…`, `Find missing audio (${s.missingAudios})…`), action: act.findMissingAudios }]
      : []),
    { ...open('export'), label: tr('Exportar…', 'Export…'), checked: undefined },
    { label: tr('Repetir el último export', 'Repeat the last export'), shortcut: 'Ctrl+E', action: act.repeatExport },
    SEPARATOR,
    { ...win('projectInfo'), label: `${WINDOW_CATALOG.projectInfo.name}…`, checked: undefined },
    SEPARATOR,
    { label: tr('Salir', 'Quit'), icon: IconClose, action: act.quit },
  ];

  const editar: MenuItem[] = [
    // El menú dice QUÉ deshace. "Deshacer" a secas obliga a probar y mirar.
    {
      label: s.undoLabel ? tr(`Deshacer «${s.undoLabel}»`, `Undo “${s.undoLabel}”`) : tr('Deshacer', 'Undo'),
      shortcut: 'Ctrl+Z',
      disabled: s.undoLabel === null,
      action: act.undo,
    },
    {
      label: s.redoLabel ? tr(`Rehacer «${s.redoLabel}»`, `Redo “${s.redoLabel}”`) : tr('Rehacer', 'Redo'),
      shortcut: 'Ctrl+Y',
      disabled: s.redoLabel === null,
      action: act.redo,
    },
    { ...win('history'), label: `${WINDOW_CATALOG.history.name}…` },
    SEPARATOR,
    /*
     * Van contra el editor que tenga el TURNO (el último que se tocó: Piano Roll
     * o Playlist). Con selección, la entrada dice qué va a tocar —"Copiar 3
     * notas"—; sin ella, se queda gris con el verbo solo.
     */
    { label: selectionLabel(tr('Cortar', 'Cut'), s.edit), shortcut: 'Ctrl+X', disabled: noSelection, action: act.cut },
    { label: selectionLabel(tr('Copiar', 'Copy'), s.edit), shortcut: 'Ctrl+C', disabled: noSelection, action: act.copy },
    {
      label: tr('Pegar', 'Paste'),
      shortcut: 'Ctrl+V',
      // Pegar notas en la Playlist no significa nada: gris en vez de no hacer nada.
      disabled: !s.edit || !s.edit.canPaste,
      action: act.paste,
    },
    { label: selectionLabel(tr('Duplicar', 'Duplicate'), s.edit), shortcut: 'Ctrl+B', disabled: noSelection, action: act.duplicate },
    { label: tr('Seleccionar todo', 'Select all'), shortcut: 'Ctrl+A', disabled: !s.edit, action: act.selectAll },
    {
      label: selectionLabel(tr('Borrar', 'Delete'), s.edit),
      shortcut: tr('Supr', 'Del'),
      disabled: noSelection,
      action: act.removeSelection,
    },
  ];

  const pattern = s.pattern;
  const crear: MenuItem[] = [
    // Antes empezaba por «Editores» (Channel Rack, Piano Roll, Playlist, Live
    // View): abrir una ventana no es crear nada, y las cuatro ya están en Ver.
    { ...open('composer'), label: `${WINDOW_CATALOG.composer.name}…` },
    { label: tr('Patrón', 'Pattern'), heading: true },
    { label: tr('Nuevo patrón', 'New pattern'), icon: IconPattern, action: act.addPattern },
    {
      label: pattern ? tr(`Clonar «${pattern.name}»`, `Clone “${pattern.name}”`) : tr('Clonar patrón', 'Clone pattern'),
      disabled: !pattern,
      action: act.clonePattern,
    },
    {
      label: pattern ? tr(`Renombrar «${pattern.name}»…`, `Rename “${pattern.name}”…`) : tr('Renombrar patrón…', 'Rename pattern…'),
      disabled: !pattern,
      action: act.renamePattern,
    },
    {
      // Gris con un solo patrón: core lanza en vez de dejar el proyecto sin
      // ninguno, así que ni se ofrece.
      label: pattern
        ? tr(`Borrar «${pattern.name}»${pattern.clipsHint}`, `Delete “${pattern.name}”${pattern.clipsHint}`)
        : tr('Borrar el patrón activo', 'Delete the active pattern'),
      shortcut: tr('Ctrl+Shift+Supr', 'Ctrl+Shift+Del'),
      disabled: !pattern || !s.canRemovePattern,
      ...(pattern && !s.canRemovePattern ? { title: tr('El proyecto siempre tiene al menos un patrón', 'A project always has at least one pattern') } : null),
      action: act.removePattern,
    },
    { label: tr('Movimiento', 'Movement'), heading: true },
    win('automation'),
    win('lfo'),
  ];

  const busy = rec.phase === 'saving';
  const grabar: MenuItem[] = [
    {
      // El flujo entero de un clic: plantilla de voz, el beat a su pista y el
      // escritorio de grabar (lo mismo que la pantalla de inicio). Vivía en
      // Archivo, entre «Nuevo» y «Abrir»: grabar es lo que hace, y quien la
      // busca abre Grabar, no Archivo.
      label: tr('Grabar voz sobre un beat…', 'Record vocals over a beat…'),
      icon: IconMic,
      title: tr(
        'Proyecto nuevo con las pistas Beat y Voz, trae tu beat y deja el micro armado',
        'New project with Beat and Vocal tracks: bring your beat and leave the mic armed',
      ),
      action: act.startVoiceOverBeat,
    },
    SEPARATOR,
    {
      // Antes eran dos entradas casi iguales —«Grabar voz en su pista» y, más
      // abajo, «Preparar la pista de voz»— y la paleta tenía una tercera.
      // Preparar sin grabar es la mitad de esto: «Grabar (entrada armada)»
      // sigue debajo para las tomas siguientes.
      // C-06 del crítico: «Preparar» tiene que preparar. Abre el panel con la
      // entrada, el nivel, la pista y la latencia; la toma sale de su botón.
      // Quien quiera grabar ya tiene «Grabar voz ahora» justo debajo.
      label: tr('Preparar y grabar voz…', 'Set up and record vocals…'),
      icon: IconMic,
      title: tr(
        'Abre la preparación: entrada, nivel del micro, pista «Voz» y latencia. Se graba con su botón',
        'Opens the setup: input, mic level, “Voz” track and latency. Record with its button',
      ),
      disabled: busy || rec.phase !== 'idle',
      action: act.prepareVoice,
    },
    {
      label: tr('Grabar voz ahora', 'Record vocals now'),
      title: tr(
        'Crea o reutiliza la pista «Voz», le enlaza el micro, pasa a modo Canción y empieza la toma (con la cuenta atrás)',
        'Creates or reuses the “Voz” track, links the mic, switches to Song mode and starts the take (with count-in)',
      ),
      disabled: busy || rec.phase !== 'idle',
      action: act.recordVoice,
    },
    {
      label:
        rec.phase === 'recording'
          ? tr('Parar la grabación', 'Stop recording')
          : rec.phase === 'countin'
            ? tr('Cancelar la cuenta atrás', 'Cancel the count-in')
            : tr('Grabar (entrada armada)', 'Record (armed input)'),
      title: tr(
        'Graba el micro con el modo del botón de grabar (por defecto, después de lo último de la pista)',
        'Records the mic with the record button’s mode (by default, after the last thing on the track)',
      ),
      shortcut: 'Alt+R',
      disabled: busy,
      action: act.toggleRecording,
    },
    ...(rec.canRepeat
      ? [{
          label: tr('Otra vez', 'Again'),
          title: tr('Vuelve a donde empezó la última línea y graba encima. La anterior queda debajo, callada', 'Goes back to where the last line started and records on top. The previous one stays underneath, muted'),
          shortcut: 'Shift+Alt+R',
          disabled: busy,
          action: act.recordAgain,
        }]
      : []),
    SEPARATOR,
    {
      label: tr('Cuenta atrás', 'Count-in'),
      submenu: [0, 1, 2].map((bars) => ({
        label: bars === 0 ? tr('Sin cuenta atrás', 'No count-in') : trCount(bars, 'compás', 'compases', 'bar', 'bars'),
        checked: rec.countInBars === bars,
        action: () => act.setCountIn(bars),
      })),
    },
    {
      // Abre el panel (micro, salida, por qué pista y con qué efectos te oyes);
      // la marca dice si ahora mismo te estás escuchando.
      label: tr('Escucharme en vivo…', 'Live monitoring…'),
      icon: IconHeadphones,
      title: tr(
        'Oírte con los efectos de la voz (el Orbit Tune incluido) mientras cantas. Con auriculares: por altavoces, acopla.',
        'Hear yourself with the vocal effects (Orbit Tune included) while you sing. Use headphones: speakers feed back.',
      ),
      checked: rec.monitor,
      action: act.openMonitor,
    },
    { label: tr('Metrónomo', 'Metronome'), icon: IconMetronome, checked: rec.metronome, action: act.toggleMetronome },
    SEPARATOR,
    { label: tr('Armar la grabación MIDI', 'Arm MIDI recording'), checked: rec.midiArmed, action: act.toggleMidiArmed },
    { label: tr('Armar la grabación de perillas', 'Arm knob recording'), checked: rec.paramArmed, action: act.toggleParamArmed },
    {
      label: tr('Tocar con el teclado del PC', 'Play with the computer keyboard'),
      title: tr('Las filas Z y Q son un piano. Apagado, las letras quedan solo para los atajos', 'The Z and Q rows are a piano. Turned off, letters are only shortcuts'),
      shortcut: 'Ctrl+T',
      checked: rec.pcPiano,
      action: act.togglePcPiano,
    },
    SEPARATOR,
    {
      label: tr('Entrada, micro y latencia…', 'Input, mic and latency…'),
      title: tr('Ajustes → Audio y MIDI: dispositivo, rutas y calibrar la latencia', 'Settings → Audio & MIDI: device, routes and latency calibration'),
      action: act.openInputSettings,
    },
    open('prompter'),
  ];

  const audio: MenuItem[] = [
    open('audioEditor'),
    ...flowItems(s, 'Audio', act),
    open('stems'),
  ];

  const mezcla: MenuItem[] = [
    win('mixer'),
    win('graph'),
    win('scope'),
    SEPARATOR,
    ...flowItems(s, 'Mezcla', act),
  ];

  const ver: MenuItem[] = [
    { label: tr('Editores', 'Editors'), heading: true },
    win('playlist'),
    win('channelRack'),
    win('pianoRoll'),
    titled(win('liveView'), 'liveView'),
    win('mixer'),
    { label: tr('Sonido', 'Sound'), heading: true },
    titled(win('nova'), 'nova'),
    titled(win('prisma'), 'prisma'),
    win('channelEditor'),
    { label: tr('Paneles', 'Panels'), heading: true },
    {
      label: PANEL_NAMES.browser.name,
      title: PANEL_NAMES.browser.purpose,
      checked: s.browserOpen,
      action: act.toggleBrowser,
    },
    {
      label: PANEL_NAMES.claude.name,
      title: PANEL_NAMES.claude.purpose,
      checked: s.claudePanelOpen,
      action: act.toggleClaude,
    },
    {
      label: PANEL_NAMES.focus.name,
      title: PANEL_NAMES.focus.purpose,
      checked: s.compact,
      action: act.toggleFocus,
    },
    win('collab'),
    { label: tr('El escritorio', 'Workspace'), heading: true },
    { label: tr('Organizar', 'Layouts'), submenu: organizeItems(s.layouts, act) },
    { label: tr('Quitar de en medio las ventanas', 'Clear windows out of the way'), checked: s.away === 'all', shortcut: 'F12', action: () => act.toggleAway('all') },
    { label: tr('Quitar de en medio las de efecto', 'Clear effect windows out of the way'), checked: s.away === 'effects', shortcut: 'Alt+F12', action: () => act.toggleAway('effects') },
    { label: tr('Pantalla completa', 'Full screen'), shortcut: 'F11', action: act.toggleFullScreen },
    win('settings'),
  ];

  const ayuda: MenuItem[] = [
    {
      label: tr('Pantalla de inicio…', 'Start screen…'),
      title: tr('Nuevo beat, grabar voz sobre un beat, plantillas y recientes', 'New beat, record vocals over a beat, templates and recents'),
      action: act.openStartScreen },
    { label: tr('Guía del estudio…', 'Studio guide…'), icon: IconHelp, action: act.openGuide },
    { label: tr('Atajos de teclado…', 'Keyboard shortcuts…'), shortcut: 'F1', action: act.openShortcuts },
    { label: tr('Paleta de comandos…', 'Command palette…'), icon: IconSearch, shortcut: 'Ctrl+K', action: act.openPalette },
    SEPARATOR,
    { label: tr('Acerca de Orbit Studio…', 'About Orbit Studio…'), action: act.openAbout },
  ];

  const byName: Record<MenuName, MenuItem[]> = {
    Archivo: archivo,
    Editar: editar,
    Crear: crear,
    Grabar: grabar,
    Audio: audio,
    Mezcla: mezcla,
    Ver: ver,
    Ayuda: ayuda,
  };
  return MENU_ORDER.map((name) => ({ name, items: tidy(byName[name]) }));
}
