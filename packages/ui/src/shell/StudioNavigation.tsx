/** Navegación estable por el flujo de producción; el transporte queda aparte. */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { IconBrowser, IconClaude, IconHelp, IconSearch, IconSettings } from '../icons';
import { usePaletteStore } from '../palette';
import { WINDOW_IDS, useUiStore, type WindowId } from '../state/ui';
import { applyLayout, applyPreset, LAYOUT_PRESETS, listLayouts, saveLayout, useLayoutNotice } from '../state/layouts';
import { StudioGuide } from './StudioGuide';
import { askName } from './name-dialog';
import { MenuButton } from './menu-list';
import { organizeItems, toolItems, type MenuItem } from './menu-model';
import { PANEL_NAMES, WINDOW_CATALOG, windowTooltip } from './window-catalog';
import './studio-navigation.css';

/** Los editores con botón propio, en el orden del flujo (nombres del catálogo). */
const EDITORS: readonly WindowId[] = ['channelRack', 'pianoRoll', 'playlist', 'mixer', 'export'];

/**
 * La Guía del estudio se abre desde aquí y desde Ayuda → Guía del estudio, así
 * que su «abierta» no puede ser estado local de este componente.
 */
const useStudioGuide = create<{ open: boolean }>(() => ({ open: false }));

export function openStudioGuide(): void {
  useStudioGuide.setState({ open: true });
}

/**
 * Pide un nombre y guarda el escritorio actual en el proyecto. Lo usan el botón
 * Organizar y Ver → Organizar: una sola forma de guardar, con las mismas
 * palabras en los dos sitios.
 */
export function saveCurrentDesktop(): void {
  // Guardar no cambia el escritorio antes de fotografiarlo: por eso no toca
  // `compact`, a diferencia de aplicar un layout.
  void askName({
    title: 'Guardar el escritorio actual',
    label: 'Nombre del layout',
    initial: 'Mi escritorio',
    confirmLabel: 'Guardar layout',
  }).then((name) => {
    if (name === null) return;
    if (saveLayout(name)) {
      useLayoutNotice.setState({ message: `Escritorio «${name}» guardado en el proyecto.` });
    }
  });
}

/** Las entradas de «Más herramientas», frescas en cada apertura. */
function moreToolsItems(): MenuItem[] {
  const ui = useUiStore.getState();
  const windowsOpen = Object.fromEntries(WINDOW_IDS.map((id) => [id, ui.windows[id].open])) as Record<
    WindowId,
    boolean
  >;
  return toolItems(windowsOpen, (id) => useUiStore.getState().openWindow(id), EDITORS);
}

/** Las entradas de «Organizar», frescas en cada apertura. */
function organizeMenuItems(): MenuItem[] {
  return organizeItems(
    { presets: LAYOUT_PRESETS.map((p) => ({ id: p.id, name: p.name })), saved: listLayouts() },
    {
      applyPreset: (id) => {
        useUiStore.setState({ compact: false });
        applyPreset(id);
      },
      applyLayout: (name) => {
        useUiStore.setState({ compact: false });
        applyLayout(name);
      },
      saveLayout: saveCurrentDesktop,
    },
  );
}

export function StudioNavigation() {
  const guideOpen = useStudioGuide((s) => s.open);
  const guideTrigger = useRef<HTMLButtonElement>(null);
  const layoutNotice = useLayoutNotice((s) => s.message);
  const dismissLayoutNotice = useLayoutNotice((s) => s.dismiss);
  const windows = useUiStore((s) => s.windows);
  const openWindow = useUiStore((s) => s.openWindow);
  const browserOpen = useUiStore((s) => s.browserOpen);
  const claudePanelOpen = useUiStore((s) => s.claudePanelOpen);
  const compact = useUiStore((s) => s.compact);
  // «Al frente» se decide solo entre editores: si la ventana de arriba es
  // Ajustes o el Historial, la barra no debe quedarse sin ninguna pestaña
  // marcada — el editor que sigue abierto detrás es el contexto real.
  const front = EDITORS.filter((id) => windows[id]?.open).sort((a, b) => windows[b]!.z - windows[a]!.z)[0];

  // El aviso de «espacio reducido» explica una decisión, no bloquea nada: a los
  // 8 s se va solo. Antes se quedaba fijo en la esquina tapando los controles
  // inferiores de la ventana que cayera ahí hasta que alguien pulsara la ×.
  useEffect(() => {
    if (layoutNotice === null) return;
    const timer = window.setTimeout(dismissLayoutNotice, 8000);
    return () => window.clearTimeout(timer);
  }, [layoutNotice, dismissLayoutNotice]);

  return (
    <div className="studio-nav-container">
    <nav className="studio-nav" aria-label="Herramientas del estudio">
      <div className="studio-nav__editors">
        <div className="studio-nav__tabs" role="group" aria-label="Editores">
          {EDITORS.map((id) => {
            const { name, key, Icon } = WINDOW_CATALOG[id];
            return (
              <button
                key={id}
                className={`studio-nav__editor${front === id ? ' is-front' : ''}`}
                aria-current={front === id ? 'true' : undefined}
                title={`${windowTooltip(id)}. Abrir o traer al frente.`}
                onClick={() => openWindow(id)}
              >
                <Icon size={16} />
                <span>{name}</span>
                {key && <kbd>{key}</kbd>}
                <span className={`studio-nav__indicator${windows[id].open ? ' is-open' : ''}`} aria-label={windows[id].open ? 'Abierto' : undefined} />
              </button>
            );
          })}
        </div>
        {/* Un menú de verdad, no un desplegable nativo: con el foco encima,
            una flecha ya no abre nada; solo Enter, Espacio o el clic. */}
        <MenuButton className="studio-nav__tools" aria-label="Abrir otra herramienta" items={moreToolsItems}>
          Más herramientas <span className="studio-nav__caret" aria-hidden="true">▾</span>
        </MenuButton>
      </div>
      <div className="studio-nav__utilities">
        <MenuButton
          className="studio-nav__tools studio-nav__layout"
          aria-label="Organizar el escritorio"
          title="Distribuir ventanas para componer, arreglar o mezclar"
          items={organizeMenuItems}
        >
          Organizar <span className="studio-nav__caret" aria-hidden="true">▾</span>
        </MenuButton>
        <button
          className="studio-nav__utility"
          aria-pressed={browserOpen && !compact}
          title={`Mostrar u ocultar el ${PANEL_NAMES.browser.name}: ${PANEL_NAMES.browser.purpose.toLowerCase()}`}
          onClick={() => useUiStore.setState({ browserOpen: !browserOpen || compact, compact: false })}
        ><IconBrowser size={15} /><span>{PANEL_NAMES.browser.name}</span></button>
        <button
          className="studio-nav__utility"
          aria-pressed={claudePanelOpen && !compact}
          title="Mostrar u ocultar el panel de Claude (a la derecha)"
          onClick={() => useUiStore.setState({ claudePanelOpen: !claudePanelOpen || compact, compact: false })}
        ><IconClaude size={15} /><span>Claude</span></button>
        <button className="studio-nav__utility" title={windowTooltip('settings')} onClick={() => openWindow('settings')}>
          <IconSettings size={15} /><span>{WINDOW_CATALOG.settings.name}</span>
        </button>
        <button ref={guideTrigger} className="studio-nav__utility studio-nav__guide" onClick={openStudioGuide} aria-haspopup="dialog"><IconHelp size={15} /><span>Guía</span></button>
        <button className="studio-nav__search" title="Buscar comandos, editores y acciones (Ctrl+K)" onClick={() => usePaletteStore.getState().openPalette()}>
          <IconSearch size={14} />
          <span className="studio-nav__search-label">Buscar acciones</span>
          <kbd>Ctrl K</kbd>
        </button>
      </div>
      {guideOpen && <StudioGuide onClose={() => useStudioGuide.setState({ open: false })} returnFocusTo={guideTrigger.current} />}
      {layoutNotice && createPortal(
        <div className="studio-layout-notice popup">
          {/* La región viva envuelve solo el texto: un botón dentro de un
              `role=status` se anuncia como parte del aviso y se lee raro. */}
          <p role="status">{layoutNotice}</p>
          <button onClick={dismissLayoutNotice} aria-label="Cerrar aviso de distribución">×</button>
        </div>,
        document.body,
      )}
    </nav>
    </div>
  );
}
