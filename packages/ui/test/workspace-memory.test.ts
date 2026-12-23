import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  forgetWorkspace,
  parseWorkspace,
  setWorkspaceMemory,
} from '../src/state/workspace-memory';
import { useUiStore } from '../src/state/ui';

const AREA = { w: 1400, h: 780 };

describe('disposiciÃ³n guardada del escritorio', () => {
  it('acepta una disposiciÃ³n normal tal cual', () => {
    const got = parseWorkspace(
      {
        playlist: { open: true, x: 20, y: 30, w: 800, h: 400 },
        mixer: { open: false, x: 100, y: 100, w: 600, h: 300 },
        browser: { open: false },
      },
      AREA,
    );
    expect(got?.['playlist']).toEqual({ open: true, x: 20, y: 30, w: 800, h: 400 });
    expect(got?.['mixer']?.open).toBe(false);
    expect(got?.['browser']).toEqual({ open: false, x: 0, y: 0, w: 0, h: 0 });
  });

  it('una ventana que se quedÃ³ en el monitor que ya no estÃ¡ vuelve a la vista', () => {
    // Segundo monitor a la derecha: x = 2600 en un escritorio de 1400.
    const got = parseWorkspace({ mixer: { open: true, x: 2600, y: 1900, w: 600, h: 300 } }, AREA);
    expect(got?.['mixer']?.x).toBeLessThanOrEqual(AREA.w);
    expect(got?.['mixer']?.y).toBeLessThanOrEqual(AREA.h);
    expect(got?.['mixer']?.open).toBe(true);
  });

  it('una ventana mÃ¡s grande que la pantalla se encoge hasta caber', () => {
    const got = parseWorkspace({ mixer: { open: true, x: 0, y: 0, w: 4000, h: 3000 } }, AREA);
    expect(got?.['mixer']?.w).toBeLessThanOrEqual(AREA.w);
    expect(got?.['mixer']?.h).toBeLessThanOrEqual(AREA.h);
  });

  it('nunca deja una ventana por debajo de su tamaÃ±o mÃ­nimo', () => {
    const got = parseWorkspace({ mixer: { open: true, x: 0, y: 0, w: 10, h: 10 } }, AREA);
    expect(got?.['mixer']?.w).toBeGreaterThanOrEqual(320);
    expect(got?.['mixer']?.h).toBeGreaterThanOrEqual(200);
  });

  it('una entrada rota se ignora sin tumbar las buenas', () => {
    const got = parseWorkspace(
      {
        playlist: { open: true, x: 10, y: 10, w: 700, h: 400 },
        mixer: { open: true, x: 'ahÃ­', y: null, w: 600 },
        inventada: { open: true, x: 0, y: 0, w: 500, h: 300 },
      },
      AREA,
    );
    expect(Object.keys(got ?? {})).toEqual(['playlist']);
  });

  it('sin nada aprovechable no se restaura nada', () => {
    expect(parseWorkspace(null, AREA)).toBeNull();
    expect(parseWorkspace('{}', AREA)).toBeNull();
    expect(parseWorkspace({}, AREA)).toBeNull();
    // Solo paneles, sin una sola ventana: no merece pisar el escritorio.
    expect(parseWorkspace({ browser: { open: true } }, AREA)).toBeNull();
  });

  it('una caja que llenaba el escritorio vuelve como ventana flotante', () => {
    // La memoria de una versión anterior guardó la geometría de una ventana
    // maximizada. Con la caja completa el botón «Maximizar» no tendría nada que
    // hacer y la ventana no podría moverse (no cabe un desplazamiento), así que
    // se restaura un tamaño de descanso centrado.
    for (const y of [0, 120]) {
      const got = parseWorkspace(
        { playlist: { open: true, x: 0, y, w: AREA.w, h: AREA.h } },
        AREA,
      );
      const box = got?.['playlist'];
      expect(box?.open, `y=${y}`).toBe(true);
      expect(box?.w, `y=${y}`).toBeLessThan(AREA.w);
      expect(box?.h, `y=${y}`).toBeLessThan(AREA.h);
      expect(box?.x, `y=${y}`).toBeGreaterThan(0);
      expect(box?.y, `y=${y}`).toBeGreaterThan(0);
    }
  });
});

describe('olvidar la disposiciÃ³n', () => {
  afterEach(() => {
    setWorkspaceMemory(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('cancela el guardado que estaba en vuelo', () => {
    vi.useFakeTimers();
    const set = vi.fn(async (_patch: Record<string, unknown>) => undefined);
    vi.stubGlobal('window', { orbit: { settings: { set } } });
    setWorkspaceMemory(true);
    set.mockClear();

    // Mover una ventana agenda el guardado con 700 ms de retardoâ€¦
    const playlist = useUiStore.getState().windows.playlist;
    useUiStore.setState({
      windows: { ...useUiStore.getState().windows, playlist: { ...playlist, x: playlist.x + 40 } },
    });
    // â€¦y olvidar antes de que dispare no puede dejar que dispare despuÃ©s.
    forgetWorkspace();
    vi.advanceTimersByTime(2000);

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ workspaceLayout: null });
  });

  it('el primer cambio despuÃ©s de olvidar vuelve a guardarse', () => {
    vi.useFakeTimers();
    const set = vi.fn(async (_patch: Record<string, unknown>) => undefined);
    vi.stubGlobal('window', { orbit: { settings: { set } } });
    setWorkspaceMemory(true);
    forgetWorkspace();
    set.mockClear();

    const playlist = useUiStore.getState().windows.playlist;
    useUiStore.setState({
      windows: { ...useUiStore.getState().windows, playlist: { ...playlist, x: playlist.x + 10 } },
    });
    vi.advanceTimersByTime(1000);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0]![0]).toHaveProperty('workspaceLayout');
  });
});

// ── v3.19: área, maximizadas, modo enfoque y guardado al cerrar ──────────────

describe('lo que acompaña a la disposición guardada', () => {
  it('max y __compact se leen sin romper entradas viejas', async () => {
    const { parseWorkspaceMeta } = await import('../src/state/workspace-memory');
    const meta = parseWorkspaceMeta({
      playlist: { open: true, x: 0, y: 0, w: 900, h: 500, max: true },
      mixer: { open: false, x: 0, y: 0, w: 600, h: 300, max: true },
      pianoRoll: { open: true, x: 10, y: 10, w: 700, h: 400 },
      __compact: true,
      __area: { w: 2800, h: 1500 },
    });
    expect(meta.maximized).toEqual(['playlist']);
    expect(meta.compact).toBe(true);
    expect(meta.area).toEqual({ w: 2800, h: 1500 });
    expect(meta.boxes['pianoRoll']).toEqual({ open: true, x: 10, y: 10, w: 700, h: 400 });

    const old = parseWorkspaceMeta({ playlist: { open: true, x: 0, y: 0, w: 900, h: 500 } });
    expect(old).toMatchObject({ maximized: [], compact: null, area: null });
  });

  it('Editor de audio, Ajustes y Exportar no se reabren al arrancar (su sitio sí se recuerda)', () => {
    const got = parseWorkspace(
      {
        playlist: { open: true, x: 20, y: 20, w: 800, h: 400 },
        audioEditor: { open: true, x: 300, y: 200, w: 700, h: 300 },
        settings: { open: true, x: 100, y: 60, w: 520, h: 600 },
        export: { open: true, x: 120, y: 80, w: 420, h: 500 },
      },
      AREA,
    );
    expect(got?.['playlist']?.open).toBe(true);
    for (const id of ['audioEditor', 'settings', 'export']) {
      expect(got?.[id]?.open, id).toBe(false);
      expect(got?.[id]?.w, id).toBeGreaterThan(0);
    }
  });

  it('guardada en un escritorio grande y abierta en uno chico se escala en proporción', () => {
    const got = parseWorkspace(
      { playlist: { open: true, x: 1400, y: 0, w: 1400, h: 750 }, __area: { w: 2800, h: 1500 } },
      AREA,
    );
    expect(got?.['playlist']).toEqual({ open: true, x: 700, y: 0, w: 700, h: 390 });
  });

  it('ida y vuelta captura → parse conserva max y compact', async () => {
    const memory = await import('../src/state/workspace-memory');
    const actions = await import('../src/state/window-actions');
    const restore = await import('../src/state/window-restore');
    restore.clearWindowRestore();
    const ui = useUiStore.getState();
    useUiStore.setState({
      compact: true,
      windows: { ...ui.windows, playlist: { ...ui.windows.playlist, open: true, x: 30, y: 30, w: 800, h: 400 } },
    });
    expect(actions.maximizeWindow('playlist', AREA, { w: 320, h: 200 })).toBe(true);
    const saved = JSON.parse(JSON.stringify(memory.captureWorkspaceMemory())) as Record<string, unknown>;
    // Se guarda la caja de DESCANSO con la marca, no la maximizada.
    expect(saved['playlist']).toEqual({ open: true, x: 30, y: 30, w: 800, h: 400, max: true });
    const meta = memory.parseWorkspaceMeta(saved);
    expect(meta.maximized).toContain('playlist');
    expect(meta.compact).toBe(true);
    restore.clearWindowRestore();
    useUiStore.setState({ compact: false });
  });
});

describe('el trinquete: restaurar en una ventana chica no encoge para siempre', () => {
  afterEach(() => {
    setWorkspaceMemory(false);
    vi.unstubAllGlobals();
  });

  it('restaurada medida en pequeño, al agrandar vuelve a su tamaño exacto', async () => {
    const memory = await import('../src/state/workspace-memory');
    const layouts = await import('../src/state/layouts');
    const saved = {
      playlist: { open: true, x: 50, y: 40, w: 1700, h: 900 },
      __area: { w: 2800, h: 1500 },
    };
    const set = vi.fn(async (_patch: Record<string, unknown>) => ({}));
    vi.stubGlobal('window', {
      orbit: { settings: { get: async () => ({ workspaceLayout: saved }), set } },
    });
    // Sin DOM el escritorio mide 1400×780: la «ventana pequeña».
    expect(await memory.initWorkspaceMemory()).toBe(true);
    const small = useUiStore.getState().windows.playlist;
    expect(small.w).toBeLessThan(1700);

    // Varias idas y vueltas no reducen nada.
    for (let i = 0; i < 3; i++) {
      layouts.reflowWorkspace({ w: 2800, h: 1500 });
      layouts.reflowWorkspace(AREA);
    }
    layouts.reflowWorkspace({ w: 2800, h: 1500 });
    expect(useUiStore.getState().windows.playlist).toMatchObject({ x: 50, y: 40, w: 1700, h: 900 });
  });
});

describe('vaciar guardados pendientes al cerrar', () => {
  afterEach(() => {
    setWorkspaceMemory(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('un cambio dentro del retardo se escribe exactamente una vez; sin cambios, nada', async () => {
    const { flushWorkspaceMemory } = await import('../src/state/workspace-memory');
    vi.useFakeTimers();
    const set = vi.fn(async (_patch: Record<string, unknown>) => undefined);
    vi.stubGlobal('window', { orbit: { settings: { set } } });
    setWorkspaceMemory(true);
    const write = vi.fn((_patch: Record<string, unknown>) => undefined);

    expect(flushWorkspaceMemory(write)).toBe(false);
    expect(write).not.toHaveBeenCalled();

    const playlist = useUiStore.getState().windows.playlist;
    useUiStore.setState({
      windows: { ...useUiStore.getState().windows, playlist: { ...playlist, x: playlist.x + 25 } },
    });
    expect(flushWorkspaceMemory(write)).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![0]).toHaveProperty('workspaceLayout');
    expect(set).not.toHaveBeenCalled();
    expect(flushWorkspaceMemory(write)).toBe(false);
  });

  it('los anchos de panel: solo si había un guardado esperando', async () => {
    const panels = await import('../src/state/panel-widths');
    vi.useFakeTimers();
    const set = vi.fn(async (_patch: Record<string, unknown>) => undefined);
    vi.stubGlobal('window', { orbit: { settings: { set } } });
    const write = vi.fn((_patch: Record<string, unknown>) => undefined);

    expect(panels.flushPendingPanelWidths(write)).toBe(false);
    panels.setPanelWidth('browser', 300);
    expect(panels.flushPendingPanelWidths(write)).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(write).toHaveBeenCalledTimes(1);
    expect(set).not.toHaveBeenCalled();
  });
});

describe('esperar a que la ventana se asiente', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('fuera de Electron no espera nada', async () => {
    const { whenWindowSettled } = await import('../src/state/workspace-memory');
    vi.stubGlobal('window', {});
    await expect(whenWindowSettled()).resolves.toBeUndefined();
  });

  it('si el main no contesta, sigue al cabo del tope', async () => {
    const { whenWindowSettled } = await import('../src/state/workspace-memory');
    vi.useFakeTimers();
    vi.stubGlobal('window', { orbit: { window: { whenSettled: () => new Promise(() => undefined) } } });
    const done = whenWindowSettled(2500);
    vi.advanceTimersByTime(2600);
    await expect(done).resolves.toBeUndefined();
  });

  it('con la interfaz al 115 % reconoce el tamaño a la primera: no agota el tope', async () => {
    vi.resetModules();
    vi.doMock('../src/theme/ui-scale', async (original) => ({ ...(await original<object>()), currentUiScale: () => 1.15 }));
    const { whenWindowSettled } = await import('../src/state/workspace-memory');
    let frames = 0;
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => { frames++; queueMicrotask(run); });
    // Con la interfaz agrandada, la página se mide dividida por la escala.
    const size = { width: 2560, height: 1400 };
    vi.stubGlobal('window', { innerWidth: size.width / 1.15, innerHeight: size.height / 1.15, orbit: { window: { whenSettled: () => Promise.resolve(size) } } });
    await whenWindowSettled();
    vi.doUnmock('../src/theme/ui-scale');
    expect(frames).toBe(1);
  });

  it('el viewport «llega» con un margen de redondeo', async () => {
    const { viewportMatches } = await import('../src/state/workspace-memory');
    expect(viewportMatches({ width: 3439, height: 1391 }, { width: 3440, height: 1392 })).toBe(true);
    expect(viewportMatches({ width: 1440, height: 900 }, { width: 3440, height: 1392 })).toBe(false);
  });
});
