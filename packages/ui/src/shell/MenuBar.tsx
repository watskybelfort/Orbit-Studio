/**
 * Barra de menús. El ÁRBOL sale de `menu-model.ts` (puro y con tests) y el
 * desplegable de `menu-list.tsx`; aquí solo se lee el estado, se cablean las
 * acciones y se lleva el teclado de la barra (Alt, ← y →).
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { repeatLastExport } from '../export';
import { engine, store } from '../state/app';
import { clipboardKind } from '../state/clipboard';
import { activeEditActions } from '../state/edit-focus';
import { useInputMonitorStore } from '../state/input-monitor';
import { toggleMidiArmed, useLiveInputStore } from '../state/live-input';
import { toggleParamRecordArmed, useParamRecord } from '../state/param-record';
import { openVoicePrep } from '../state/record-prep';
import { setCountInBars, toggleRecording, useRecorderStore } from '../state/recorder';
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
import {
  clearRecents,
  importMidi,
  newProject,
  newProjectFromStoredTemplate,
  openProject,
  openRecentProject,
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
  type MenuName,
  type MenuSnapshot,
  MENU_LABELS,
} from './menu-model';
import { MenuList, isInsideMenu } from './menu-list';
import { captionWidths, rowNaturalWidth, toolbarLayout, transportNaturalWidth, type ToolbarLayout } from './toolbar-fit';
import { openMonitorPanel } from '../monitor/monitor-panel';
import { tr } from '@orbit/core';
import { openStudioGuide, saveCurrentDesktop } from './StudioNavigation';
import { openStartScreen } from './start-flow';
import { preloadWindow } from './window-panels';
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
    pattern: pattern ? { name: pattern.name, clipsHint: patternClipsHint(pattern.id) } : null,
    canRemovePattern: canRemovePattern(),
    recents: useRecentProjects.getState().list,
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
      countInBars: rec.countInBars,
      monitor: useInputMonitorStore.getState().monitor,
      midiArmed: useLiveInputStore.getState().armed,
      paramArmed: useParamRecord.getState().armed,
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
  // La misma función que el comando de la paleta (ver su comentario).
  // Sin botón de origen: el panel cae en su sitio por defecto, bajo la barra.
  prepareVoice: () => openVoicePrep(document.querySelector('.rec-split')),
  recordVoice: () => recordVoiceTake(),
  // Por el setter: se guarda en settings.json como el resto de las preferencias del grabador.
  setCountIn: (bars) => setCountInBars(bars),
  openMonitor: () => openMonitorPanel(),
  toggleMidiArmed: () => toggleMidiArmed(),
  toggleParamArmed: () => toggleParamRecordArmed(),
  toggleMetronome: () => {
    const next = !useUiStore.getState().metronome;
    useUiStore.setState({ metronome: next });
    engine.setMetronome(next);
  },
  openInputSettings: () => openSettingsSection('devices'),
  toggleBrowser: () => useUiStore.setState((s) => ({ browserOpen: !s.browserOpen })),
  toggleClaude: () => useUiStore.setState((s) => ({ claudePanelOpen: !s.claudePanelOpen })),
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
function useToolbarFit(bar: React.RefObject<HTMLDivElement | null>, compactButton: React.RefObject<HTMLButtonElement | null>): ToolbarLayout {
  const [layout, setLayout] = useState<ToolbarLayout>({ fit: 'full', squeeze: false });
  /** Última medida de los menús desplegados (ocultos miden 0). */
  const fullMenus = useRef(0);
  useLayoutEffect(() => {
    const menubar = bar.current;
    const toolbar = menubar?.parentElement;
    const view = toolbar?.ownerDocument.defaultView;
    if (!menubar || !toolbar || !view || typeof ResizeObserver === 'undefined') return;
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
  }, [bar, compactButton]);
  return layout;
}

export function MenuBar() {
  const [open, setOpen] = useState<OpenMenu | null>(null);
  /** El menú abierto con el teclado entra con el foco puesto; con el ratón, no. */
  const [keyboard, setKeyboard] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const compactRef = useRef<HTMLButtonElement>(null);
  const { fit, squeeze } = useToolbarFit(ref, compactRef);
  /** Para el Alt, cuyo efecto no se vuelve a montar con cada cambio de ancho. */
  const fitRef = useRef(fit);
  fitRef.current = fit;

  // El submenú "Nuevo desde plantilla" necesita las guardadas por el usuario
  // ANTES del primer clic en Archivo — no se puede esperar a que el Browser
  // las cargue (el panel se puede tener cerrado). `loadUserTemplates` es
  // idempotente, así que da igual si el Browser también las pide.
  useEffect(() => {
    void loadUserTemplates();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!isInsideMenu(ref.current, e.target)) setOpen(null);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  /*
   * Alt a secas abre la barra, como en cualquier app de Windows.
   *
   * "A secas" es la parte importante: se mira en el keyUP y solo si entremedias
   * no se ha pulsado nada más. Sin eso, Alt+A (arpegiador), Alt+C (acorde) o
   * Alt+arrastre (sin snap en la playlist) abrirían el menú de propina.
   */
  useEffect(() => {
    let bare = false;
    const onDown = (e: KeyboardEvent) => {
      bare = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.repeat;
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== 'Alt' || !bare) return;
      bare = false;
      e.preventDefault();
      setKeyboard(true);
      setOpen((current) => (current === null ? (fitRef.current === 'compact' ? ALL_MENUS : MENU_ORDER[0]) : null));
    };
    const cancel = () => {
      bare = false;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('pointerdown', cancel);
    // Alt+Tab: el keydown de Alt llega aquí y el Tab se lo queda el sistema.
    // Sin esto, al volver con Alt+Tab el keyup de Alt encontraba `bare` aún en
    // true y abría el menú Archivo (H9 de la auditoría).
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('pointerdown', cancel);
      window.removeEventListener('blur', cancel);
    };
  }, []);

  /** Cierra, y devuelve el foco al botón del menú (si se venía del teclado). */
  const closeMenu = (name?: OpenMenu) => {
    setOpen(null);
    setKeyboard(false);
    if (name === undefined) return;
    ref.current?.querySelector<HTMLButtonElement>(`.menu-btn[data-menu="${name}"]`)?.focus();
  };

  /** ← y → saltan al menú de al lado; si había uno abierto, el nuevo se abre. */
  const stepMenu = (name: MenuName, delta: number) => {
    const at = MENU_ORDER.indexOf(name);
    const next = MENU_ORDER[(at + delta + MENU_ORDER.length) % MENU_ORDER.length]!;
    setKeyboard(true);
    setOpen(next);
    ref.current?.querySelector<HTMLButtonElement>(`.menu-btn[data-menu="${next}"]`)?.focus();
  };

  // Solo se construye con un menú abierto: cerrado no hace falta la foto.
  const menus = open ? buildMenus(readSnapshot(), ACTIONS) : null;

  return (
    <div className="menubar" ref={ref} role="menubar" data-fit={fit} data-squeeze={squeeze ? 'on' : undefined}>
      {/* Barra estrecha: los siete menús en uno, como submenús (C-18). El CSS
          enseña este botón o los siete según `data-fit`. */}
      <div className="menu menubar-compact">
        <button
          ref={compactRef}
          className={`menu-btn${open === ALL_MENUS ? ' open' : ''}`}
          data-menu={ALL_MENUS}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open === ALL_MENUS}
          aria-label={tr('Menús de Orbit (Alt)', 'Orbit menus (Alt)')}
          title={tr('Archivo, Editar, Crear, Grabar, Ver y Ayuda (Alt)', 'File, Edit, Create, Record, View and Help (Alt)')}
          onClick={() => {
            setKeyboard(false);
            setOpen(open === ALL_MENUS ? null : ALL_MENUS);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setKeyboard(true);
              setOpen(ALL_MENUS);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              closeMenu();
            }
          }}
        >
          <span aria-hidden="true">≡</span> {tr('Menú', 'Menu')}
        </button>
        {open === ALL_MENUS && menus && (
          <MenuList
            items={menus.map((m) => ({ label: MENU_LABELS[m.name], submenu: m.items }))}
            autoFocus={keyboard}
            onRun={() => closeMenu(ALL_MENUS)}
          />
        )}
      </div>
      {MENU_ORDER.map((name) => (
        <div
          key={name}
          className="menu"
          /*
           * ← y → van AQUÍ y no en el botón: así valen igual con el foco en el
           * botón que dentro del desplegable, que es donde el usuario está la
           * mayor parte del tiempo. Un submenú que ya las ha usado (abrir /
           * cerrar) corta la propagación y no llega nada.
           */
          onKeyDown={(e) => {
            if (e.defaultPrevented) return;
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              stepMenu(name, e.key === 'ArrowRight' ? 1 : -1);
            }
          }}
        >
          <button
            className={`menu-btn${open === name ? ' open' : ''}`}
            data-menu={name}
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === name}
            onClick={() => {
              setKeyboard(false);
              setOpen(open === name ? null : name);
            }}
            onPointerEnter={() => {
              if (open && open !== name) {
                setKeyboard(false);
                setOpen(name);
              }
            }}
            onKeyDown={(e) => {
              // Enter y Espacio ya abren por el onClick del <button>; lo que
              // añade esto es entrar con el FOCO en la primera entrada.
              if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setKeyboard(true);
                setOpen(name);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeMenu();
              }
            }}
          >
            {MENU_LABELS[name]}
          </button>
          {open === name && menus && (
            <MenuList
              items={menus.find((m) => m.name === name)!.items}
              autoFocus={keyboard}
              onRun={() => closeMenu(name)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
