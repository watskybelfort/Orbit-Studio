import { afterEach, describe, expect, it, vi } from 'vitest';
import { store } from '../src/state/app';
import { useUiStore } from '../src/state/ui';
import { applyLayout, applyLayoutWindows, applyPreset, applyStartupLayout, areaAfterPanels, captureLayout, LAYOUT_PRESETS, rackWidthForSteps, savePresetAs, showLayoutNotice, LAYOUT_TOAST_KEY, workspaceArea } from '../src/state/layouts';
import { useToasts } from '../src/state/toasts';
import { fitWindowToWorkspace, PRESET_EDITOR_MINIMUMS, type WorkspaceSize } from '../src/shell/window-bounds';
import type { LayoutWindow } from '@orbit/core';

/** El aviso de layout publicado en la cola (o null). */
const layoutToast = (): string | null =>
  useToasts.getState().toasts.find((t) => t.dedupeKey === LAYOUT_TOAST_KEY)?.text ?? null;

const initialUi = useUiStore.getState();
const flag = (open: boolean) => ({ open, x: 0, y: 0, w: 0, h: 0 });

/** Solo geometría/estados: el DOM simulado conserva el render viejo hasta
 * commitRender, igual que React dentro del manejador que elige el preset. */
function fakeWorkspace(scale = 1, browserWidth = 240, claudeWidth = 280, physicalHeight = 660, chromeHeight = 0) {
  let rendered = { ...useUiStore.getState() };
  const total = { w: Math.floor(1366 / scale), h: Math.floor(physicalHeight / scale) };
  /** Alto real del `.workspace`: debajo de titlebar, toolbar y nav. */
  const workspaceHeight = Math.max(0, total.h - chromeHeight);
  class Element {
    constructor(readonly kind: 'columns' | 'workspace' | 'browser' | 'claude') {}
    get clientWidth() {
      if (this.kind === 'columns') return total.w;
      if (this.kind === 'browser') return browserWidth;
      if (this.kind === 'claude') return claudeWidth;
      return total.w - (rendered.browserOpen && !rendered.compact ? browserWidth : 0) - (rendered.claudePanelOpen && !rendered.compact ? claudeWidth : 0);
    }
    get clientHeight() { return this.kind === 'workspace' ? workspaceHeight : total.h; }
  }
  const columns = new Element('columns');
  const workspace = new Element('workspace');
  const browser = new Element('browser');
  const claude = new Element('claude');
  const computedStyle = (element: Element) => ({
    width: `${element.clientWidth}px`,
    getPropertyValue: (name: string) => name === '--sidebar-width' ? '240px' : name === '--assistant-width' ? '280px' : '',
  });
  vi.stubGlobal('HTMLElement', Element);
  vi.stubGlobal('document', {
    defaultView: { getComputedStyle: computedStyle },
    querySelector: (selector: string) => {
      if (selector === '.workspace') return workspace;
      if (selector === '.app-columns') return columns;
      if (selector === '.app-columns > .sidebar') return rendered.browserOpen && !rendered.compact ? browser : null;
      if (selector === '.app-columns > .claude-panel') return rendered.claudePanelOpen && !rendered.compact ? claude : null;
      return null;
    },
  });
  return { total, commitRender: () => { rendered = { ...useUiStore.getState() }; } };
}

/** Comprueba las cajas que pintará InternalWindow, con los mismos mínimos que
 * Workspace, no solo el tamaño pedido al store (que puede ser demasiado chico). */
function expectVisibleWithoutOverlap(windows: Record<string, LayoutWindow>, area: WorkspaceSize) {
  const boxes = Object.entries(PRESET_EDITOR_MINIMUMS).flatMap(([id, minimum]) => {
    const win = windows[id];
    return win?.open ? [fitWindowToWorkspace(win, area, minimum)] : [];
  });
  expect(boxes.length).toBeGreaterThan(0);
  for (const [i, a] of boxes.entries()) {
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w).toBeLessThanOrEqual(area.w);
    expect(a.y + a.h).toBeLessThanOrEqual(area.h);
    for (const b of boxes.slice(i + 1)) {
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  }
}

describe('BUG028: medir el área de destino de un layout', () => {
  afterEach(() => {
    useUiStore.setState(initialUi, true);
    showLayoutNotice(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([[1, 660], [1.25, 570], [1.5, 506]])('abrir → cerrar navegador a escala %s usa todo el ancho desde la primera vez', (scale, height) => {
    useUiStore.setState({ browserOpen: true, claudePanelOpen: false, compact: false });
    const view = fakeWorkspace(scale, 240, 280, height);
    applyPreset('mezclar');
    expect(useUiStore.getState().windows.mixer.w).toBe(view.total.w - 24);
    expect(useUiStore.getState().windows.playlist.open).toBe(scale !== 1.5);
    if (scale !== 1.5) expect(useUiStore.getState().windows.playlist.w).toBe(view.total.w - 24);
    else expect(layoutToast()).toContain('Abre Playlist desde la barra');
    expectVisibleWithoutOverlap(captureLayout(), view.total);
    const first = captureLayout();
    view.commitRender();
    applyPreset('mezclar');
    expect(captureLayout()).toEqual(first);
  });

  it.each([1, 1.25, 1.5])('cerrar → abrir navegador a escala %s descuenta su ancho antes de construir', (scale) => {
    useUiStore.setState({ browserOpen: false, claudePanelOpen: false, compact: false });
    const view = fakeWorkspace(scale);
    applyPreset('componer');
    const rack = useUiStore.getState().windows.channelRack;
    const piano = useUiStore.getState().windows.pianoRoll;
    const targetWidth = view.total.w - 240;
    if (scale !== 1.5) {
      // C-01: no caben lado a lado con el patrón entero, así que se apilan:
      // el rack a todo el ancho arriba y el Piano Roll debajo.
      expect(rack.w).toBe(targetWidth - 24);
      expect(rack.w).toBeGreaterThanOrEqual(rackWidthForSteps(16));
      expect(piano.open).toBe(true);
      expect(piano.x).toBe(rack.x);
      // C-15: pegados, sin rendija por la que asome la ventana de detrás.
      expect(piano.y).toBe(rack.y + rack.h);
      expect(layoutToast()).toBeNull();
    } else {
      expect(rack.w).toBe(targetWidth - 24);
      expect(piano.open).toBe(false);
      expect(layoutToast()).toBe('Espacio reducido: Channel Rack ocupa el escritorio. Abre Piano Roll desde la barra para editar melodías.');
    }
    expectVisibleWithoutOverlap(captureLayout(), { w: targetWidth, h: view.total.h });
    const first = captureLayout();
    view.commitRender();
    applyPreset('componer');
    expect(captureLayout()).toEqual(first);
  });

  it('descuenta ambos paneles y respeta un ancho vigente distinto del valor de fábrica', () => {
    useUiStore.setState({ browserOpen: true, claudePanelOpen: true, compact: false });
    const view = fakeWorkspace(1.25, 270, 310);
    applyLayoutWindows({
      mixer: { open: true, x: 0, y: 0, w: 4000, h: 300 },
      browser: flag(true), claudePanel: flag(false),
    });
    expect(useUiStore.getState().windows.mixer.w).toBe(view.total.w - 270);
  });

  it('abrir ambos paneles desde cerrados reserva los dos anchos antes del render', () => {
    useUiStore.setState({ browserOpen: false, claudePanelOpen: false, compact: false });
    const view = fakeWorkspace(1.25);
    applyLayoutWindows({
      mixer: { open: true, x: 0, y: 0, w: 4000, h: 300 },
      browser: flag(true), claudePanel: flag(true),
    });
    expect(useUiStore.getState().windows.mixer.w).toBe(view.total.w - 240 - 280);
  });

  it('un layout antiguo sin flags respeta el panel abierto y su ancho vigente', () => {
    useUiStore.setState({ browserOpen: false, claudePanelOpen: true, compact: false });
    const view = fakeWorkspace(1, 240, 310);
    applyLayoutWindows({ mixer: { open: true, x: 0, y: 0, w: 4000, h: 300 } });
    expect(useUiStore.getState().windows.mixer.w).toBe(view.total.w - 310);
    expect(useUiStore.getState()).toMatchObject({ browserOpen: false, claudePanelOpen: true });
  });

  it('la proyección pura conserva la altura y nunca devuelve un ancho negativo', () => {
    const total = { w: 400, h: 300 };
    const widths = { browser: 240, claude: 280 };
    expect(areaAfterPanels(total, widths, { browserOpen: true, claudePanelOpen: true, compact: false })).toEqual({ w: 0, h: 300 });
    expect(areaAfterPanels(total, widths, { browserOpen: true, claudePanelOpen: true, compact: true })).toEqual(total);
    expect(total).toEqual({ w: 400, h: 300 });
  });

  it('en modo enfoque los paneles con flag abierto no quitan espacio', () => {
    useUiStore.setState({ browserOpen: true, claudePanelOpen: true, compact: true });
    const view = fakeWorkspace(1.5);
    applyPreset('arreglar');
    expect(useUiStore.getState().windows.playlist.w).toBe(view.total.w - 24);
  });

  it('guardar un preset usa su área destino sin alterar el escritorio actual', () => {
    useUiStore.setState({ browserOpen: true, claudePanelOpen: true, compact: false });
    const view = fakeWorkspace(1.25);
    const before = captureLayout();
    const history = store.history.length;
    expect(savePresetAs('mezclar', 'BUG028 prueba')).toBe(true);
    expect(captureLayout()).toEqual(before);
    expect(store.project.layouts?.['BUG028 prueba']?.['mixer']?.w).toBe(view.total.w - 24);
    expect(store.history.length).toBe(history + 1);
    expect(applyLayout('BUG028 prueba')).toBe(true);
    expect(useUiStore.getState().windows.mixer.w).toBe(view.total.w - 24);
    store.undo();
  });

  it('el aviso es descartable y se limpia al volver a una distribución normal', () => {
    useUiStore.setState({ browserOpen: false, claudePanelOpen: false, compact: false });
    fakeWorkspace(1.5);
    applyPreset('componer');
    expect(layoutToast()).not.toBeNull();
    showLayoutNotice(null);
    expect(layoutToast()).toBeNull();
    applyPreset('componer');
    fakeWorkspace(1);
    applyPreset('mezclar');
    expect(layoutToast()).toBeNull();
  });

  it('guardar el modo estrecho no cambia el aviso ni añade metadatos al proyecto', () => {
    useUiStore.setState({ browserOpen: false, claudePanelOpen: false, compact: false });
    fakeWorkspace(1.5);
    showLayoutNotice('Aviso anterior');
    const before = captureLayout();
    expect(savePresetAs('componer', 'BUG028 estrecho')).toBe(true);
    try {
      expect(captureLayout()).toEqual(before);
      expect(layoutToast()).toBe('Aviso anterior');
      const saved = store.project.layouts?.['BUG028 estrecho'];
      expect(Object.keys(saved ?? {}).sort()).toEqual(['browser', 'channelRack', 'claudePanel']);
      expect(applyLayout('BUG028 estrecho')).toBe(true);
      expect(useUiStore.getState().windows.channelRack.open).toBe(true);
      expect(useUiStore.getState().windows.pianoRoll.open).toBe(false);
      expect(layoutToast()).toBeNull();
    } finally {
      store.undo();
    }
  });

  it('consultar el área actual sigue midiendo el render presente, sin anticipar flags', () => {
    useUiStore.setState({ browserOpen: true, claudePanelOpen: false, compact: false });
    const view = fakeWorkspace(1.25);
    useUiStore.setState({ browserOpen: false });
    expect(workspaceArea().w).toBe(view.total.w - 240);
    view.commitRender();
    expect(workspaceArea().w).toBe(view.total.w);
  });
});

describe('presets: cabida con los mínimos reales de los editores', () => {
  it.each([
    [1, ['channelRack', 'playlist']],
    [1.25, ['channelRack', 'playlist']],
    [1.5, ['playlist']],
  ] as const)('el arranque sin memoria no solapa Rack y Playlist a escala %s', (scale, expected) => {
    useUiStore.setState({ browserOpen: true, claudePanelOpen: false, compact: false });
    // 1280×720 con el chrome real: titlebar 38 + toolbar 44 + nav 44 = 126 px
    // de layout. El test viejo no los descontaba y por eso daba por bueno un
    // arranque que en la app solapaba 82 px a 150 %.
    const view = fakeWorkspace(scale, 240, 280, 720, 126);
    applyStartupLayout();
    view.commitRender();
    const open = (['channelRack', 'playlist'] as const).filter(
      (id) => useUiStore.getState().windows[id].open,
    );
    expect([...open].sort()).toEqual([...expected].sort());
    const area = { w: view.total.w - 240, h: view.total.h - 126 };
    expectVisibleWithoutOverlap(captureLayout(), area);
  });

  it('a 1280×720 al 150 % el Rack se cierra con aviso, no se apila encima', () => {
    useUiStore.setState({ browserOpen: true, claudePanelOpen: false, compact: false });
    const view = fakeWorkspace(1.5, 240, 280, 720, 126);
    applyStartupLayout();
    view.commitRender();
    expect(useUiStore.getState().windows.channelRack.open).toBe(false);
    const playlist = useUiStore.getState().windows.playlist;
    expect(playlist.open).toBe(true);
    expect(playlist.y + playlist.h).toBeLessThanOrEqual(view.total.h - 126);
    expect(layoutToast()).toContain('Abre Channel Rack');
  });

  it.each([
    ['componer', { w: 1126, h: 600 }, ['channelRack', 'pianoRoll']],
    ['componer', { w: 852, h: 450 }, ['channelRack']],
    ['componer', { w: 670, h: 337 }, ['channelRack']],
    ['componer', { w: 250, h: 170 }, ['channelRack']],
    // C-01: sin ancho para el lado a lado con el patrón entero, se apilan si
    // el alto da para el rack (200) y un Piano Roll con su barra (260),
    // pegados (C-15) y con 12 px de margen arriba y abajo.
    ['componer', { w: 915, h: 600 }, ['channelRack', 'pianoRoll']],
    ['componer', { w: 915, h: 484 }, ['channelRack', 'pianoRoll']],
    // Sin alto para apilar: lado a lado con el rack en su mínimo si caben
    // 320 + 560 + 24; si no, solo el rack.
    ['componer', { w: 904, h: 483 }, ['channelRack', 'pianoRoll']],
    ['componer', { w: 903, h: 483 }, ['channelRack']],
    ['componer', { w: 916, h: 600 }, ['channelRack', 'pianoRoll']],
    ['mezclar', { w: 1366, h: 600 }, ['playlist', 'mixer']],
    ['mezclar', { w: 911, h: 337 }, ['mixer']],
    // Pegados (C-15): 200 + 200 + 24 de margen.
    ['mezclar', { w: 1366, h: 423 }, ['mixer']],
    ['mezclar', { w: 1366, h: 424 }, ['playlist', 'mixer']],
    ['mezclar', { w: 583, h: 600 }, ['mixer']],
    ['mezclar', { w: 584, h: 600 }, ['playlist', 'mixer']],
    ['grabar-voz', { w: 1366, h: 600 }, ['playlist', 'mixer']],
    ['grabar-voz', { w: 800, h: 600 }, ['playlist', 'mixer']],
    ['grabar-voz', { w: 1366, h: 423 }, ['playlist']],
    ['grabar-voz', { w: 583, h: 600 }, ['playlist']],
  ] as const)('%s en %j conserva visibles %j sin solapar', (id, area, expected) => {
    const preset = LAYOUT_PRESETS.find((p) => p.id === id)!;
    const windows = preset.build(area);
    const open = Object.keys(PRESET_EDITOR_MINIMUMS).filter((key) => windows[key]?.open);
    expect(open.sort()).toEqual([...expected].sort());
    expectVisibleWithoutOverlap(windows, area);
  });
});

describe('escritorio «Grabar voz»', () => {
  const build = (area: { w: number; h: number }) => LAYOUT_PRESETS.find((p) => p.id === 'grabar-voz')!.build(area);

  it('Playlist arriba a lo ancho, Teleprompter a su lado y Mixer abajo, sin Browser', () => {
    const area = { w: 1366, h: 600 };
    const w = build(area);
    expect(w['prompter']?.open).toBe(true);
    expect(w['browser']?.open).toBe(false);
    expect(w['playlist']!.y).toBe(w['prompter']!.y);
    expect(w['playlist']!.x + w['playlist']!.w).toBeLessThanOrEqual(w['prompter']!.x);
    expect(w['mixer']!.y).toBeGreaterThan(w['playlist']!.y + w['playlist']!.h - 1);
    expect(w['mixer']!.w).toBe(area.w - 24);
    expectVisibleWithoutOverlap(w, area);
  });

  it('en estrecho sobra primero el Teleprompter, y la Playlist nunca baja de su mínimo', () => {
    const w = build({ w: 800, h: 600 });
    expect(w['prompter']).toBeUndefined();
    expect(w['playlist']!.w).toBeGreaterThanOrEqual(PRESET_EDITOR_MINIMUMS.playlist.w);
  });

  it('sin sitio para el Mixer avisa de cómo abrirlo, con los nombres del catálogo', async () => {
    const { presetNotice } = await import('../src/state/layouts');
    expect(presetNotice('grabar-voz', build({ w: 1366, h: 423 }))).toBe(
      'Espacio reducido: Playlist ocupa el escritorio. Abre Mixer desde la barra para ajustar el nivel de la voz.',
    );
    expect(presetNotice('grabar-voz', build({ w: 1366, h: 600 }))).toBeNull();
  });
});
