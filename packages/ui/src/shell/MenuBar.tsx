/**
 * Barra de menús. El ÁRBOL sale de `menu-model.ts` (puro y con tests) y el
 * desplegable de `menu-list.tsx`; aquí solo se lee el estado, se cablean las
 * acciones y se lleva el teclado de la barra (Alt, ← y →, Esc y Tab).
 */

import { useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { repeatLastExport } from '../export';
import { store } from '../state/app';
import { clipboardKind } from '../state/clipboard';
import { activeEditActions } from '../state/edit-focus';
import { toggleWindowsAway } from '../state/windows-away';
import { useInputMonitorStore } from '../state/input-monitor';
import { toggleMidiArmed, togglePcPiano, useLiveInputStore } from '../state/live-input';
import { toggleParamRecordArmed, useParamRecord } from '../state/param-record';
import { openVoicePrep } from '../state/record-prep';
import { recordAgainFromUi } from '../state/record-gesture';
import { canRecordAgain, setCountInBars, toggleRecording, useRecorderStore } from '../state/recorder';
import {
  activePattern,
  addPattern,
  applyLayoutUnfocused,
  applyPresetUnfocused,
  canRemovePattern,
  clonePattern,
  patternClipsHint,
  recordVoiceTake,
  removeActivePattern,
  renamePattern,
  startNewBeat,
  startVoiceOverBeat,
  toggleFullScreen,
} from '../palette/default-commands';
import { importAudioToPlaylist } from '../palette/import-audio';
import { findMissingSamples, useMissingSamples } from '../state/missing-samples';
import {
  clearRecents,
  importMidi,
  newProject,
  newProjectFromStoredTemplate,
  openProject,
  openRecentProject,
  saveProjectWithAudios,
  saveProject,
  saveProjectAsTemplate,
  useRecentProjects,
} from '../state/project-file';
import { allTemplates, loadUserTemplates, templateNameProblem } from '../state/project-templates';
import { LAYOUT_PRESETS, listLayouts, workspaceArea } from '../state/layouts';
import { isWindowShown, toggleWindowShown } from '../state/window-actions';
import { openSettingsSection } from '../settings/settings-nav';
import { askName } from './name-dialog';
import { usePaletteStore } from '../palette';
import { WINDOW_IDS, useUiStore, type WindowId } from '../state/ui';
import {
  MENU_ORDER,
  availableFlowActions,
  buildMenus,
  flowActionHandler,
  type MenuActions,
  type MenuItem,
  type MenuName,
  type MenuSnapshot,
  MENU_LABELS,
} from './menu-model';
import { BY_KEY, barButton, MenuList, type Opened } from './menu-list';
import { captionWidths, rowNaturalWidth, toolbarLayout, transportNaturalWidth, type ToolbarLayout } from './toolbar-fit';
import type { CloseReason } from '../kit/overlay/stack';
import { openMonitorPanel } from '../monitor/monitor-panel';
import { tr } from '@orbit/core';
import { openStudioGuide, saveCurrentDesktop } from './StudioNavigation';
import { openStartScreen } from './start-flow';
import { toggleMetronome } from './Transport';
import { preloadWindow } from './window-panels';
import { IconMenu } from '../icons';
import './shell.css';

// ── Etiquetas de deshacer/rehacer ────────────────────────────────────────────
//
// El bus lleva undo POR ORIGEN: un Ctrl+Z deshace lo TUYO, no lo que acabe de
// hacer un colaborador ni Claude. Las etiquetas del menú tienen que buscar con
// esa misma regla o dirían un nombre y desharían otro.

function nextUndoLabel(): string | null {
  const entries = store.history;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]!.origin === 'local') return entries[i]!.label;
  }
  return null;
}

function nextRedoLabel(): string | null {
  const { entries, present } = store.historyView();
  // A partir del presente va el futuro, ya en el orden en que se rehará.
  for (let i = present; i < entries.length; i++) {
    if (entries[i]!.origin === 'local') return entries[i]!.label;
  }
  return null;
}

/**
 * La foto del estado que pinta los menús. Se lee con getState() en el mismo
 * render que abre el menú (el clic cambia `open`), así que sale siempre fresca
 * sin suscribirse: suscribirse a `windows` repintaría esta barra a 60 fps
 * mientras se arrastra una ventana, solo para poner un ✓.
 */
function readSnapshot(): MenuSnapshot {
  const ui = useUiStore.getState();
  const pattern = activePattern();
  const edit = activeEditActions();
  const rec = useRecorderStore.getState();
  // El ✓ dice si se VE, no solo si está abierta: una ventana tapada por otra
  // salía marcada y el clic la cerraba en vez de enseñarla (C-17).
  const area = workspaceArea();
  const windowsOpen = Object.fromEntries(WINDOW_IDS.map((id) => [id, isWindowShown(id, area)])) as Record<
    WindowId,
    boolean
  >;
  return {
    windowsOpen,
    browserOpen: ui.browserOpen,
    claudePanelOpen: ui.claudePanelOpen,
    compact: ui.compact,
    away: ui.away,
    pattern: pattern ? { name: pattern.name, clipsHint: patternClipsHint(pattern.id) } : null,
    canRemovePattern: canRemovePattern(),
    recents: useRecentProjects.getState().list,
    missingAudios: Object.keys(useMissingSamples.getState().refs).length,
    // Mismo origen que la rama "Plantillas" del Browser: de fábrica primero.
    templates: allTemplates(),
    undoLabel: nextUndoLabel(),
    redoLabel: nextRedoLabel(),
    edit: edit
      ? {
          selectionCount: edit.selectionCount,
          noun: edit.noun,
          // Pegar notas en la Playlist no significa nada.
          canPaste: clipboardKind() === edit.accepts,
        }
      : null,
    layouts: {
      presets: LAYOUT_PRESETS.map((p) => ({ id: p.id, name: p.name })),
      saved: listLayouts(),
    },
    recording: {
      phase: rec.phase,
      canRepeat: canRecordAgain(),
      countInBars: rec.countInBars,
      monitor: useInputMonitorStore.getState().monitor,
      midiArmed: useLiveInputStore.getState().armed,
      paramArmed: useParamRecord.getState().armed,
      pcPiano: useLiveInputStore.getState().pcPiano,
      metronome: ui.metronome,
    },
    flowActions: availableFlowActions(),
  };
}

/** Lo que hace cada entrada. Las mismas funciones que la paleta y el transporte. */
const ACTIONS: MenuActions = {
  toggleWindow: (id) => toggleWindowShown(id),
  openWindow: (id) => useUiStore.getState().openWindow(id),
  pointWindow: (id) => void preloadWindow(id),
  newProject: () => newProject(),
  newBeat: () => void startNewBeat(),
  newFromTemplate: (id) => void newProjectFromStoredTemplate(id),
  saveAsTemplate: () => {
    // El prompt del navegador lanza en Electron 43; `askName` abre el diálogo
    // propio y resuelve null al cancelar (no se guarda nada).
    void askName({
      title: tr('Guardar como plantilla', 'Save as template'),
      label: tr('Nombre de la plantilla', 'Template name'),
      initial: store.project.meta.title || tr('Mi plantilla', 'My template'),
      confirmLabel: tr('Guardar plantilla', 'Save template'),
      // Mismo motivo que en el Browser: dos filas con el mismo nombre no se
      // distinguen después.
      validate: templateNameProblem,
    }).then((name) => {
      if (name === null) return; // cancelado
      saveProjectAsTemplate(name);
    });
  },
  startVoiceOverBeat: () => void startVoiceOverBeat(),
  openProject: () => void openProject(),
  openRecent: (path) => void openRecentProject(path),
  clearRecents: () => void clearRecents(),
  save: () => void saveProject(),
  saveAs: () => void saveProject(true),
  saveWithAudios: () => void saveProjectWithAudios(),
  findMissingAudios: () => void findMissingSamples(),
  importAudio: () => void importAudioToPlaylist(),
  importMidi: () => void importMidi(),
  repeatExport: () => void repeatLastExport(),
  quit: () => void window.orbit?.window.close(),
  undo: () => store.undo(),
  redo: () => store.redo(),
  cut: () => activeEditActions()?.cut(),
  copy: () => activeEditActions()?.copy(),
  paste: () => activeEditActions()?.paste(),
  duplicate: () => activeEditActions()?.duplicate(),
  selectAll: () => activeEditActions()?.selectAll(),
  removeSelection: () => activeEditActions()?.remove(),
  addPattern: () => addPattern(),
  clonePattern: () => clonePattern(),
  renamePattern: () => renamePattern(),
  removePattern: () => removeActivePattern(),
  toggleRecording: () => void toggleRecording(),
  recordAgain: () => recordAgainFromUi(),
  // La misma función que el comando de la paleta (ver su comentario).
  // Sin botón de origen: el panel cae en su sitio por defecto, bajo la barra.
  prepareVoice: () => openVoicePrep(document.querySelector('.rec-split')),
  recordVoice: () => recordVoiceTake(),
  // Por el setter: se guarda en settings.json como el resto de las preferencias del grabador.
  setCountIn: (bars) => setCountInBars(bars),
  openMonitor: () => openMonitorPanel(),
  toggleMidiArmed: () => toggleMidiArmed(),
  toggleParamArmed: () => toggleParamRecordArmed(),
  togglePcPiano: () => togglePcPiano(),
  toggleMetronome,
  openInputSettings: () => openSettingsSection('devices'),
  toggleBrowser: () => useUiStore.setState((s) => ({ browserOpen: !s.browserOpen })),
  toggleClaude: () => useUiStore.setState((s) => ({ claudePanelOpen: !s.claudePanelOpen })),
  toggleAway: toggleWindowsAway,
  toggleFocus: () => useUiStore.setState((s) => ({ compact: !s.compact })),
  toggleFullScreen: () => toggleFullScreen(),
  applyPreset: (id) => applyPresetUnfocused(id),
  applyLayout: (name) => applyLayoutUnfocused(name),
  saveLayout: () => saveCurrentDesktop(),
  openGuide: () => openStudioGuide(),
  openStartScreen: () => openStartScreen(),
  openShortcuts: () => useUiStore.setState({ shortcutsOpen: true }),
  openPalette: () => usePaletteStore.getState().togglePalette(),
  openAbout: () => useUiStore.setState({ aboutOpen: true }),
  runFlowAction: (id) => flowActionHandler(id)?.run(),
};

/** El botón «≡» que recoge los siete menús en una barra estrecha. */
const ALL_MENUS = 'all';
type OpenMenu = MenuName | typeof ALL_MENUS;

/** Ancho de reserva del botón «≡» mientras está oculto y no se puede medir. */
const COMPACT_FALLBACK_W = 76;

/**
 * Mide la barra y decide si caben los siete menús junto al transporte (ver
 * `toolbar-fit.ts`, C-18). La barra es el padre de `.menubar` (`.toolbar` en
 * App) y el transporte su hermano; se observan los dos, y cada grupo del
 * transporte, porque su contenido cambia de ancho (la próxima toma, la CPU).
 */
function useToolbarFit(
  bar: React.RefObject<HTMLDivElement | null>,
  compactButton: React.RefObject<HTMLButtonElement | null>,
  collapseBelow: number | undefined,
): ToolbarLayout {
  const [layout, setLayout] = useState<ToolbarLayout>({ fit: 'full', squeeze: false });
  /** Última medida de los menús desplegados (ocultos miden 0). */
  const fullMenus = useRef(0);
  useLayoutEffect(() => {
    const menubar = bar.current;
    const toolbar = menubar?.parentElement;
    const view = toolbar?.ownerDocument.defaultView;
    if (!menubar || !toolbar || !view || typeof ResizeObserver === 'undefined') return;
    if (collapseBelow !== undefined) {
      const whole = menubar.closest('header') ?? toolbar;
      const byWidth = () => setLayout({ fit: whole.offsetWidth < collapseBelow ? 'compact' : 'full', squeeze: false });
      byWidth();
      const widths = new ResizeObserver(byWidth);
      widths.observe(whole);
      return () => widths.disconnect();
    }
    const transport = toolbar.querySelector<HTMLElement>(':scope > .transport');
    const px = (value: string) => Number.parseFloat(value) || 0;
    const measure = () => {
      const style = view.getComputedStyle(toolbar);
      const menus = rowNaturalWidth(
        [...menubar.querySelectorAll<HTMLElement>(':scope > .menu:not(.menubar-compact)')].map((m) => m.offsetWidth),
        0,
      );
      if (menus > 0) fullMenus.current = menus;
      const groups = transport
        ? [...transport.children]
          .filter((c) => !c.classList.contains('transport-spacer'))
          .map((c) => (c as HTMLElement).offsetWidth)
        : [];
      // La línea de la próxima toma se mide SIN apretar (scrollWidth no
      // cambia con la elipsis): si no, la decisión oscilaría.
      const caption = transport?.querySelector<HTMLElement>('.rec-split__caption');
      const cap = caption ? captionWidths(caption.scrollWidth, caption.offsetWidth) : { extra: 0, saving: 0 };
      const next = toolbarLayout({
        inner: toolbar.clientWidth - px(style.paddingLeft) - px(style.paddingRight),
        fullMenus: fullMenus.current,
        compactMenus: compactButton.current?.offsetWidth || COMPACT_FALLBACK_W,
        transport: transport
          ? transportNaturalWidth(
            groups,
            px(view.getComputedStyle(transport).columnGap),
            transport.querySelectorAll(':scope > .transport-spacer').length,
          ) + cap.extra
          : 0,
        gap: px(style.columnGap),
        saving: cap.saving,
      });
      setLayout((previous) => (previous.fit === next.fit && previous.squeeze === next.squeeze ? previous : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    if (transport) for (const child of transport.children) observer.observe(child);
    // La línea de la próxima toma aparece dentro de un grupo que, apretado,
    // no siempre cambia de tamaño: se vigila que entre o salga. Solo nodos,
    // no texto: la posición y la CPU cambian de texto a cada cuadro.
    const mutations = transport ? new MutationObserver(measure) : null;
    if (transport && mutations) mutations.observe(transport, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      mutations?.disconnect();
    };
  }, [bar, compactButton, collapseBelow]);
  return layout;
}

/** Qué menú hay abierto y cómo se abrió. */
interface OpenBar extends Opened {
  name: OpenMenu;
}

/** `collapseBelow`: con la barra más estrecha que eso, los menús van en «≡». Sin él, lo decide lo que ocupe el transporte. */
export function MenuBar({ collapseBelow }: { collapseBelow?: number }) {
  const [open, setOpen] = useState<OpenBar | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  /** La parada de Tab: la barra es una sola, y dentro se va con ← y →. */
  const [stop, setStop] = useState<MenuName>(MENU_ORDER[0]!);
  const ref = useRef<HTMLDivElement>(null);
  const compactRef = useRef<HTMLButtonElement>(null);
  const { fit, squeeze } = useToolbarFit(ref, compactRef, collapseBelow);
  /** Para el Alt, cuyo efecto no se vuelve a montar con cada cambio de ancho. */
  const fitRef = useRef(fit);
  fitRef.current = fit;
  /** Quién tenía el foco cuando Alt entró en la barra: Esc se lo devuelve. */
  const before = useRef<HTMLElement | null>(null);

  // El submenú "Nuevo desde plantilla" necesita las guardadas por el usuario
  // ANTES del primer clic en Archivo — no se puede esperar a que el Browser
  // las cargue (el panel se puede tener cerrado). `loadUserTemplates` es
  // idempotente, así que da igual si el Browser también las pide.
  useEffect(() => {
    void loadUserTemplates();
  }, []);

  const buttonOf = (name: OpenMenu) => ref.current?.querySelector<HTMLButtonElement>(`.menu-btn[data-menu="${name}"]`) ?? null;
  const show = (name: OpenMenu, how: Opened) => {
    if (name !== ALL_MENUS) setStop(name);
    setOpen({ name, ...how });
  };

  /*
   * Alt a secas entra en la barra, y con un menú suyo abierto, sale: como en
   * cualquier app de Windows.
   *
   * "A secas" es la parte importante: se mira en el keyUP y solo si entremedias
   * no se ha pulsado nada más ni se ha movido la rueda. Sin eso, Alt+A
   * (arpegiador), Alt+arrastre (sin snap en la playlist) o Alt+rueda (la fuerza
   * de una nota) abrirían el menú de propina. En captura, porque un menú abierto
   * se queda sus teclas.
   */
  useEffect(() => {
    let bare = false;
    const onDown = (e: KeyboardEvent) => {
      // Las de una ventana suelta llegan reenviadas: allí no hay barra.
      bare = e.isTrusted && e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.repeat;
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !bare) return;
      bare = false;
      e.preventDefault();
      before.current = document.activeElement as HTMLElement | null;
      setOpen((now) => (now ? null : { name: fitRef.current === 'compact' ? ALL_MENUS : MENU_ORDER[0]!, ...BY_KEY }));
    };
    const cancel = () => {
      bare = false;
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('wheel', cancel, { capture: true, passive: true });
    // Alt+Tab: el keydown de Alt llega aquí y el Tab se lo queda el sistema.
    // Sin esto, al volver con Alt+Tab el keyup de Alt encontraba `bare` aún en
    // true y abría el menú Archivo (H9 de la auditoría).
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('wheel', cancel, true);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  /** Con Esc se vuelve al botón, dentro de la barra; con lo demás, a quien tenía el foco. */
  const close = (reason: CloseReason) => {
    if (reason === 'escape' && open?.keyboard) buttonOf(open.name)?.focus();
    setOpen(null);
  };

  /** El de al lado. Si había uno abierto, se abre el nuevo. */
  const step = (name: MenuName, delta: 1 | -1) => {
    const next = MENU_ORDER[(MENU_ORDER.indexOf(name) + delta + MENU_ORDER.length) % MENU_ORDER.length]!;
    setStop(next);
    if (open) show(next, { keyboard: true, instant: true });
    else buttonOf(next)?.focus();
  };

  const onButtonKey = (name: OpenMenu, e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') show(name, BY_KEY);
    else if (e.key === 'ArrowRight' && name !== ALL_MENUS) step(name, 1);
    else if (e.key === 'ArrowLeft' && name !== ALL_MENUS) step(name, -1);
    else if (e.key === 'Escape') {
      if (before.current?.isConnected && before.current !== document.body) before.current.focus();
      else (e.currentTarget as HTMLElement).blur();
      before.current = null;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // Solo se construye con un menú abierto: cerrado no hace falta la foto.
  const menus = open ? buildMenus(readSnapshot(), ACTIONS) : null;
  const list = (name: OpenMenu, items: MenuItem[]) =>
    open && (
      <MenuList
        anchor={buttonOf(name)}
        items={items}
        icons={false}
        autoFocus={open.keyboard}
        instant={open.instant}
        onClose={close}
        onStep={name === ALL_MENUS ? undefined : (delta) => step(name, delta)}
        onMark={refresh}
      />
    );

  return (
    <div className="menubar" ref={ref} role="menubar" aria-label={tr('Menús de Orbit', 'Orbit menus')} data-fit={fit} data-squeeze={squeeze ? 'on' : undefined}>
      {/* Barra estrecha: los siete menús en uno, como submenús (C-18). El CSS
          enseña este botón o los siete según `data-fit`. */}
      <div className="menu menubar-compact" role="none">
        <button
          ref={compactRef}
          className={`menu-btn${open?.name === ALL_MENUS ? ' open' : ''}`}
          data-menu={ALL_MENUS}
          role="menuitem"
          aria-label={tr('Menús de Orbit (Alt)', 'Orbit menus (Alt)')}
          title={tr('Archivo, Editar, Crear, Grabar, Ver y Ayuda (Alt)', 'File, Edit, Create, Record, View and Help (Alt)')}
          {...barButton(open?.name === ALL_MENUS, (how) => show(ALL_MENUS, how))}
          onKeyDown={(e) => onButtonKey(ALL_MENUS, e)}
        >
          <IconMenu className="glyph" size={16} /> {tr('Menú', 'Menu')}
        </button>
        {open?.name === ALL_MENUS && menus && list(ALL_MENUS, menus.map((m) => ({ label: MENU_LABELS[m.name], submenu: m.items })))}
      </div>
      {MENU_ORDER.map((name) => (
        <div key={name} className="menu" role="none">
          <button
            className={`menu-btn${open?.name === name ? ' open' : ''}`}
            data-menu={name}
            role="menuitem"
            tabIndex={name === stop ? 0 : -1}
            {...barButton(open?.name === name, (how) => show(name, how))}
            onFocus={() => setStop(name)}
            onKeyDown={(e) => onButtonKey(name, e)}
          >
            {MENU_LABELS[name]}
          </button>
          {open?.name === name && menus && list(name, menus.find((m) => m.name === name)!.items)}
        </div>
      ))}
    </div>
  );
}
