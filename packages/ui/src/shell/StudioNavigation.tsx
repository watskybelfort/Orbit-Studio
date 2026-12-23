/** Navegación estable por el flujo de producción; el transporte queda aparte. */
import { tr } from '@orbit/core';
import { useRef, type RefObject } from 'react';
import { create } from 'zustand';
import { IconBrowser, IconChevron, IconClaude, IconHelp, IconSearch, IconSettings } from '../icons';
import { usePaletteStore } from '../palette';
import { WINDOW_IDS, useUiStore, type WindowId } from '../state/ui';
import { applyLayout, applyPreset, LAYOUT_PRESETS, listLayouts, saveLayout, workspaceArea, LAYOUT_TOAST_KEY } from '../state/layouts';
import { isWindowShown } from '../state/window-actions';
import { toast } from '../state/toasts';
import { StudioGuide } from './StudioGuide';
import { askName } from './name-dialog';
import { ErrorBoundary } from './ErrorBoundary';
import { MenuButton } from './menu-list';
import { organizeItems, toolItems, type MenuItem } from './menu-model';
import { PANEL_NAMES, WINDOW_CATALOG, windowTooltip } from './window-catalog';
import { preloadWindow } from './window-panels';
import { editorNavKey, NAV_EDITORS, parseEditorNavKey } from './studio-nav-key';
import './studio-navigation.css';

const EDITORS = NAV_EDITORS;

/**
 * La Guía del estudio se abre desde aquí y desde Ayuda → Guía del estudio, así
 * que su «abierta» no puede ser estado local de este componente.
 */
const useStudioGuide = create<{ open: boolean }>(() => ({ open: false }));

export function openStudioGuide(): void {
  useStudioGuide.setState({ open: true });
}

function closeStudioGuide(): void {
  useStudioGuide.setState({ open: false });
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
    title: tr('Guardar el escritorio actual', 'Save the current workspace'),
    label: tr('Nombre del layout', 'Layout name'),
    initial: tr('Mi escritorio', 'My workspace'),
    confirmLabel: tr('Guardar layout', 'Save layout'),
  }).then((name) => {
    if (name === null) return;
    if (saveLayout(name)) {
      toast({ text: tr(`Escritorio «${name}» guardado en el proyecto.`, `Workspace “${name}” saved in the project.`), kind: 'success', dedupeKey: LAYOUT_TOAST_KEY });
    }
  });
}

/** La Guía, cuando está abierta. Al cerrarla, el foco vuelve a su botón. */
export function StudioGuideHost({ trigger }: { trigger: RefObject<HTMLButtonElement | null> }) {
  if (!useStudioGuide((s) => s.open)) return null;
  return (
    <ErrorBoundary name={tr('Guía del estudio', 'Studio guide')} place="loose" onClose={closeStudioGuide}>
      <StudioGuide onClose={closeStudioGuide} returnFocusTo={trigger.current} />
    </ErrorBoundary>
  );
}

/** Las entradas de «Más herramientas», frescas en cada apertura. */
export function moreToolsItems(exclude: readonly WindowId[] = EDITORS): MenuItem[] {
  const area = workspaceArea();
  const windowsOpen = Object.fromEntries(WINDOW_IDS.map((id) => [id, isWindowShown(id, area)])) as Record<
    WindowId,
    boolean
  >;
  return toolItems(windowsOpen, (id) => useUiStore.getState().openWindow(id), exclude, (id) => void preloadWindow(id));
}

/** Las entradas de «Organizar», frescas en cada apertura. */
export function organizeMenuItems(): MenuItem[] {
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
  const guideTrigger = useRef<HTMLButtonElement>(null);
  // Solo lo que se pinta: qué editores están abiertos y cuál va delante, como
  // texto. Suscribirse al mapa `windows` repintaba la barra en cada
  // `pointermove` al arrastrar CUALQUIER ventana (H15 de la auditoría).
  const navKey = useUiStore((s) => editorNavKey(s.windows));
  const openWindow = useUiStore((s) => s.openWindow);
  const browserOpen = useUiStore((s) => s.browserOpen);
  const claudePanelOpen = useUiStore((s) => s.claudePanelOpen);
  const compact = useUiStore((s) => s.compact);
  // «Al frente» se decide solo entre editores: si la ventana de arriba es
  // Ajustes o el Historial, la barra no debe quedarse sin ninguna pestaña
  // marcada — el editor que sigue abierto detrás es el contexto real.
  const { front, open } = parseEditorNavKey(navKey);

  return (
    <div className="studio-nav-container">
    <nav className="studio-nav" aria-label={tr('Herramientas del estudio', 'Studio tools')}>
      <div className="studio-nav__editors">
        <div className="studio-nav__tabs" role="group" aria-label={tr('Editores', 'Editors')}>
          {EDITORS.map((id) => {
            const { name, key, Icon } = WINDOW_CATALOG[id];
            return (
              <button
                key={id}
                className={`studio-nav__editor${front === id ? ' is-front' : ''}`}
                aria-current={front === id ? 'true' : undefined}
                title={tr(`${windowTooltip(id)}. Abrir o traer al frente.`, `${windowTooltip(id)}. Open or bring to front.`)}
                onPointerEnter={() => void preloadWindow(id)}
                onClick={() => openWindow(id)}
              >
                <Icon size={16} />
                <span>{name}</span>
                {key && <kbd>{key}</kbd>}
                <span className={`studio-nav__indicator${open.has(id) ? ' is-open' : ''}`} aria-label={open.has(id) ? tr('Abierto', 'Open') : undefined} />
              </button>
            );
          })}
        </div>
        {/* Un menú de verdad, no un desplegable nativo: con el foco encima,
            una flecha ya no abre nada; solo Enter, Espacio o el clic. */}
        <MenuButton className="studio-nav__tools" aria-label={tr('Abrir otra herramienta', 'Open another tool')} items={() => moreToolsItems()}>
          <span className="studio-nav__tools-long">{tr('Más herramientas', 'More tools')}</span>
          <span className="studio-nav__tools-short">{tr('Más', 'More')}</span>{' '}
          <span className="studio-nav__caret" aria-hidden="true"><IconChevron className="glyph down" size={12} /></span>
        </MenuButton>
      </div>
      <div className="studio-nav__utilities">
        <MenuButton
          className="studio-nav__tools studio-nav__layout"
          aria-label={tr('Organizar el escritorio', 'Arrange the workspace')}
          title={tr('Distribuir ventanas para componer, arreglar o mezclar', 'Lay out windows to compose, arrange or mix')}
          items={organizeMenuItems}
        >
          {tr('Organizar', 'Layouts')} <span className="studio-nav__caret" aria-hidden="true"><IconChevron className="glyph down" size={12} /></span>
        </MenuButton>
        <button
          className="studio-nav__utility"
          aria-pressed={browserOpen && !compact}
          aria-label={PANEL_NAMES.browser.name}
          title={tr(`Mostrar u ocultar el ${PANEL_NAMES.browser.name}: ${PANEL_NAMES.browser.purpose.toLowerCase()}`, `Show or hide the ${PANEL_NAMES.browser.name}: ${PANEL_NAMES.browser.purpose.toLowerCase()}`)}
          onClick={() => useUiStore.setState({ browserOpen: !browserOpen || compact, compact: false })}
        ><IconBrowser size={15} /><span>{PANEL_NAMES.browser.name}</span></button>
        <button
          className="studio-nav__utility"
          aria-pressed={claudePanelOpen && !compact}
          aria-label="Claude"
          title={tr('Mostrar u ocultar el panel de Claude (a la derecha)', 'Show or hide the Claude panel (on the right)')}
          onClick={() => useUiStore.setState({ claudePanelOpen: !claudePanelOpen || compact, compact: false })}
        ><IconClaude size={15} /><span>Claude</span></button>
        <button className="studio-nav__utility" title={windowTooltip('settings')} aria-label={WINDOW_CATALOG.settings.name} onPointerEnter={() => void preloadWindow('settings')} onClick={() => openWindow('settings')}>
          <IconSettings size={15} /><span>{WINDOW_CATALOG.settings.name}</span>
        </button>
        <button ref={guideTrigger} className="studio-nav__utility studio-nav__guide" title={tr('Guía del estudio', 'Studio guide')} aria-label={tr('Guía', 'Guide')} onClick={openStudioGuide} aria-haspopup="dialog"><IconHelp size={15} /><span>{tr('Guía', 'Guide')}</span></button>
        <button className="studio-nav__search" title={tr('Buscar comandos, editores y acciones (Ctrl+K)', 'Search commands, editors and actions (Ctrl+K)')} onClick={() => usePaletteStore.getState().openPalette()}>
          <IconSearch size={14} />
          <span className="studio-nav__search-label">{tr('Buscar acciones', 'Search actions')}</span>
          <kbd>Ctrl K</kbd>
        </button>
      </div>
      <StudioGuideHost trigger={guideTrigger} />
    </nav>
    </div>
  );
}
