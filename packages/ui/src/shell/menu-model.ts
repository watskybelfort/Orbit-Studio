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

import {
  IconClose,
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
import type { WindowId } from '../state/ui';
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
    label: 'Afinar al tema…',
    menu: 'Audio',
    keywords: 'afinar autotune pitch tonalidad escala voz acordes',
  },
  'audio.cuadrar-al-proyecto': {
    id: 'audio.cuadrar-al-proyecto',
    label: 'Cuadrar al proyecto…',
    menu: 'Audio',
    keywords: 'cuadrar warp stretch tempo bpm loop sample tonalidad',
  },
  'mezcla.master-lufs': {
    id: 'mezcla.master-lufs',
    label: 'Master a -14 LUFS…',
    menu: 'Mezcla',
    keywords: 'master masterizar lufs loudness streaming spotify',
  },
  'mezcla.voz-encima': {
    id: 'mezcla.voz-encima',
    label: 'Voz por encima del beat…',
    menu: 'Mezcla',
    keywords: 'voz ducking sidechain mezcla vocal beat',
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
  /** Patrón activo (nombre y la coletilla de clips que arrastraría borrarlo). */
  pattern: { name: string; clipsHint: string } | null;
  canRemovePattern: boolean;
  recents: readonly { path: string; name: string; exists: boolean }[];
  templates: readonly { id: string; name: string; factory: boolean }[];
  undoLabel: string | null;
  redoLabel: string | null;
  /** Editor con el turno de edición (Piano Roll o Playlist), o null. */
  edit: { selectionCount: number; noun: string; canPaste: boolean } | null;
  layouts: { presets: readonly { id: string; name: string }[]; saved: readonly string[] };
  recording: {
    phase: 'idle' | 'countin' | 'recording' | 'saving';
    countInBars: number;
    monitor: boolean;
    midiArmed: boolean;
    paramArmed: boolean;
    metronome: boolean;
  };
  /** Acciones del flujo con manejador (las demás no se enseñan). */
  flowActions: readonly { info: FlowActionInfo; disabled: boolean }[];
}

export interface MenuActions {
  toggleWindow(id: WindowId): void;
  openWindow(id: WindowId): void;
  // Archivo
  newProject(): void;
  newFromTemplate(id: string): void;
  startVoiceOverBeat(): void;
  saveAsTemplate(): void;
  openProject(): void;
  openRecent(path: string): void;
  clearRecents(): void;
  save(): void;
  saveAs(): void;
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
  /** «Preparar y grabar voz…»: pista Voz, micro, modo Canción y la toma. */
  recordVoice(): void;
  setCountIn(bars: number): void;
  toggleMonitor(): void;
  toggleMidiArmed(): void;
  toggleParamArmed(): void;
  toggleMetronome(): void;
  openInputSettings(): void;
  // Ver
  toggleBrowser(): void;
  toggleClaude(): void;
  toggleFocus(): void;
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

/** Entrada que abre/cierra una ventana, con su ✓, su icono y su atajo. */
export function windowItem(
  id: WindowId,
  windowsOpen: MenuSnapshot['windowsOpen'],
  run: (id: WindowId) => void,
): MenuItem {
  const w = WINDOW_CATALOG[id];
  return {
    label: w.name,
    icon: w.Icon,
    title: windowTooltip(id),
    ...(w.key ? { shortcut: w.key } : null),
    checked: windowsOpen[id],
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
): MenuItem[] {
  const items: MenuItem[] = [];
  for (const group of WINDOW_GROUPS) {
    const list = windowsInGroup(group.id).filter((w) => !exclude.includes(w.id));
    if (list.length === 0) continue;
    items.push({ label: group.label, heading: true });
    for (const w of list) items.push(windowItem(w.id, windowsOpen, run));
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
    { label: 'Según tu tarea', heading: true },
    ...layouts.presets.map((p) => ({ label: p.name, action: () => act.applyPreset(p.id) })),
    ...(layouts.saved.length > 0
      ? [
          { label: 'Guardados en el proyecto', heading: true },
          ...layouts.saved.map((name) => ({ label: name, action: () => act.applyLayout(name) })),
        ]
      : []),
    SEPARATOR,
    // Siempre la última y siempre presente: es la forma de crear el primero.
    { label: 'Guardar el escritorio actual…', action: () => act.saveLayout() },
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
  const win = (id: WindowId) => windowItem(id, s.windowsOpen, act.toggleWindow);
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
    { label: 'Nuevo proyecto', icon: IconNew, shortcut: 'Ctrl+N', action: act.newProject },
    {
      // Las plantillas eran una entrada suelta CADA UNA en el primer nivel: el
      // menú medía catorce líneas y «Abrir» quedaba enterrado.
      label: 'Nuevo desde plantilla',
      icon: IconNew,
      submenu: [
        { label: 'De fábrica', heading: true },
        ...s.templates
          .filter((t) => t.factory)
          .map((t) => ({ label: t.name, action: () => act.newFromTemplate(t.id) })),
        ...(s.templates.some((t) => !t.factory)
          ? [
              SEPARATOR,
              { label: 'Tuyas', heading: true },
              ...s.templates
                .filter((t) => !t.factory)
                .map((t) => ({ label: t.name, action: () => act.newFromTemplate(t.id) })),
            ]
          : []),
      ],
    },
    {
      // El flujo entero de un clic: plantilla de voz, el beat a su pista y el
      // escritorio de grabar (lo mismo que la pantalla de inicio).
      label: 'Grabar voz sobre un beat…',
      icon: IconMic,
      title: 'Proyecto nuevo con las pistas Beat y Voz, trae tu beat y deja el micro armado',
      action: act.startVoiceOverBeat,
    },
    { label: 'Abrir…', icon: IconOpen, shortcut: 'Ctrl+O', action: act.openProject },
    {
      label: 'Abrir reciente',
      icon: IconOpen,
      disabled: s.recents.length === 0,
      submenu: [
        ...s.recents.map((r) => ({
          // Un reciente que ya no está sale en gris en vez de desaparecer:
          // enterarse de que el archivo se movió vale más que una lista corta.
          label: r.exists ? r.name : `${r.name} (no está)`,
          disabled: !r.exists,
          action: () => act.openRecent(r.path),
        })),
        SEPARATOR,
        { label: 'Vaciar la lista', action: act.clearRecents },
      ],
    },
    SEPARATOR,
    { label: 'Guardar', icon: IconSave, shortcut: 'Ctrl+S', action: act.save },
    { label: 'Guardar como…', shortcut: 'Ctrl+Shift+S', action: act.saveAs },
    { label: 'Guardar como plantilla…', action: act.saveAsTemplate },
    SEPARATOR,
    {
      // Lo primero de casi toda sesión: traer el beat. Antes solo se podía
      // arrastrando, y había «Importar MIDI…» pero no esto.
      label: 'Importar audio…',
      icon: IconWave,
      title: 'Un beat, un loop o una toma (wav, mp3, ogg, flac) a la Playlist',
      shortcut: 'Ctrl+I',
      action: act.importAudio,
    },
    { label: 'Importar MIDI…', icon: IconMidi, action: act.importMidi },
    { ...open('export'), label: 'Exportar…', checked: undefined },
    { label: 'Repetir el último export', shortcut: 'Ctrl+E', action: act.repeatExport },
    SEPARATOR,
    { ...win('projectInfo'), label: `${WINDOW_CATALOG.projectInfo.name}…`, checked: undefined },
    SEPARATOR,
    { label: 'Salir', icon: IconClose, action: act.quit },
  ];

  const editar: MenuItem[] = [
    // El menú dice QUÉ deshace. "Deshacer" a secas obliga a probar y mirar.
    {
      label: s.undoLabel ? `Deshacer «${s.undoLabel}»` : 'Deshacer',
      shortcut: 'Ctrl+Z',
      disabled: s.undoLabel === null,
      action: act.undo,
    },
    {
      label: s.redoLabel ? `Rehacer «${s.redoLabel}»` : 'Rehacer',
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
    { label: selectionLabel('Cortar', s.edit), shortcut: 'Ctrl+X', disabled: noSelection, action: act.cut },
    { label: selectionLabel('Copiar', s.edit), shortcut: 'Ctrl+C', disabled: noSelection, action: act.copy },
    {
      label: 'Pegar',
      shortcut: 'Ctrl+V',
      // Pegar notas en la Playlist no significa nada: gris en vez de no hacer nada.
      disabled: !s.edit || !s.edit.canPaste,
      action: act.paste,
    },
    { label: selectionLabel('Duplicar', s.edit), shortcut: 'Ctrl+B', disabled: noSelection, action: act.duplicate },
    { label: 'Seleccionar todo', shortcut: 'Ctrl+A', disabled: !s.edit, action: act.selectAll },
    {
      label: selectionLabel('Borrar', s.edit),
      shortcut: 'Supr',
      disabled: noSelection,
      action: act.removeSelection,
    },
  ];

  const pattern = s.pattern;
  const crear: MenuItem[] = [
    { label: 'Editores', heading: true },
    open('channelRack'),
    open('pianoRoll'),
    open('playlist'),
    titled(open('liveView'), 'liveView'),
    { ...open('composer'), label: `${WINDOW_CATALOG.composer.name}…` },
    { label: 'Patrón', heading: true },
    { label: 'Nuevo patrón', icon: IconPattern, action: act.addPattern },
    {
      label: pattern ? `Clonar «${pattern.name}»` : 'Clonar patrón',
      disabled: !pattern,
      action: act.clonePattern,
    },
    {
      label: pattern ? `Renombrar «${pattern.name}»…` : 'Renombrar patrón…',
      disabled: !pattern,
      action: act.renamePattern,
    },
    {
      // Gris con un solo patrón: core lanza en vez de dejar el proyecto sin
      // ninguno, así que ni se ofrece.
      label: pattern ? `Borrar «${pattern.name}»${pattern.clipsHint}` : 'Borrar el patrón activo',
      shortcut: 'Ctrl+Shift+Supr',
      disabled: !pattern || !s.canRemovePattern,
      ...(pattern && !s.canRemovePattern ? { title: 'El proyecto siempre tiene al menos un patrón' } : null),
      action: act.removePattern,
    },
    { label: 'Movimiento', heading: true },
    win('automation'),
    win('lfo'),
  ];

  const busy = rec.phase === 'saving';
  const grabar: MenuItem[] = [
    {
      // Antes eran dos entradas casi iguales —«Grabar voz en su pista» y, más
      // abajo, «Preparar la pista de voz»— y la paleta tenía una tercera.
      // Preparar sin grabar es la mitad de esto: «Grabar (entrada armada)»
      // sigue debajo para las tomas siguientes.
      label: 'Preparar y grabar voz…',
      icon: IconMic,
      title: 'Crea o reutiliza la pista «Voz», le enlaza el micro, pasa a modo Canción y empieza la toma (con la cuenta atrás)',
      disabled: busy || rec.phase !== 'idle',
      action: act.recordVoice,
    },
    {
      label:
        rec.phase === 'recording'
          ? 'Parar la grabación'
          : rec.phase === 'countin'
            ? 'Cancelar la cuenta atrás'
            : 'Grabar (entrada armada)',
      title: 'Graba el micro con el modo del botón de grabar (por defecto, después de lo último de la pista)',
      shortcut: 'Alt+R',
      disabled: busy,
      action: act.toggleRecording,
    },
    SEPARATOR,
    {
      label: 'Cuenta atrás',
      submenu: [0, 1, 2].map((bars) => ({
        label: bars === 0 ? 'Sin cuenta atrás' : bars === 1 ? '1 compás' : `${bars} compases`,
        checked: rec.countInBars === bars,
        action: () => act.setCountIn(bars),
      })),
    },
    {
      label: 'Escuchar el micro (con auriculares)',
      title: 'Monitor de entrada con los efectos de su pista. Por altavoces, acopla.',
      checked: rec.monitor,
      action: act.toggleMonitor,
    },
    { label: 'Metrónomo', icon: IconMetronome, checked: rec.metronome, action: act.toggleMetronome },
    SEPARATOR,
    { label: 'Armar la grabación MIDI', checked: rec.midiArmed, action: act.toggleMidiArmed },
    { label: 'Armar la grabación de perillas', checked: rec.paramArmed, action: act.toggleParamArmed },
    SEPARATOR,
    {
      label: 'Entrada, micro y latencia…',
      title: 'Ajustes → Audio y MIDI: dispositivo, rutas y calibrar la latencia',
      action: act.openInputSettings,
    },
    open('prompter'),
  ];

  const audio: MenuItem[] = [
    { label: 'Importar audio…', icon: IconWave, shortcut: 'Ctrl+I', action: act.importAudio },
    SEPARATOR,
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
    SEPARATOR,
    { ...open('export'), label: 'Exportar…', checked: undefined },
    { label: 'Repetir el último export', shortcut: 'Ctrl+E', action: act.repeatExport },
  ];

  const ver: MenuItem[] = [
    { label: 'Editores', heading: true },
    win('playlist'),
    win('channelRack'),
    win('pianoRoll'),
    titled(win('liveView'), 'liveView'),
    win('mixer'),
    { label: 'Sonido', heading: true },
    titled(win('nova'), 'nova'),
    titled(win('prisma'), 'prisma'),
    win('channelEditor'),
    { label: 'Paneles', heading: true },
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
    { label: 'El escritorio', heading: true },
    { label: 'Organizar', submenu: organizeItems(s.layouts, act) },
    { label: 'Pantalla completa', shortcut: 'F11', action: act.toggleFullScreen },
    win('settings'),
  ];

  const ayuda: MenuItem[] = [
    { label: 'Pantalla de inicio…', title: 'Nuevo beat, grabar voz sobre un beat, plantillas y recientes', action: act.openStartScreen },
    { label: 'Guía del estudio…', icon: IconHelp, action: act.openGuide },
    { label: 'Atajos de teclado…', shortcut: 'F1', action: act.openShortcuts },
    { label: 'Paleta de comandos…', icon: IconSearch, shortcut: 'Ctrl+K', action: act.openPalette },
    SEPARATOR,
    { label: 'Acerca de Orbit Studio…', action: act.openAbout },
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
