/**
 * Primera apertura de las ventanas flotantes (C-02 del crítico): tamaño
 * proporcional al escritorio, sin apilarse en la esquina, y la caja que deje
 * el usuario se respeta. Y el Piano Roll no tapa entero el rack (C-18).
 */

import { describe, expect, it, vi } from 'vitest';
import { initialWindowSize, placeNewWindow, placesOnFirstOpen, type PlacedNeighbour } from '../src/shell/window-placement';
import type { WindowBox } from '../src/shell/window-bounds';

vi.setConfig({ testTimeout: 60_000 });

const ULTRAWIDE = { w: 3200, h: 1250 };
const LAPTOP = { w: 1040, h: 600 };

function overlapArea(a: WindowBox, b: WindowBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function within(box: WindowBox, area: { w: number; h: number }) {
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.w).toBeLessThanOrEqual(area.w);
  expect(box.y + box.h).toBeLessThanOrEqual(area.h);
}

describe('initialWindowSize', () => {
  it('en un ultrawide crece con el escritorio (y con techo)', () => {
    const settings = initialWindowSize('settings', ULTRAWIDE, { w: 640, h: 480 }, { w: 320, h: 200 });
    expect(settings.w).toBeGreaterThan(900);
    expect(settings.w).toBeLessThanOrEqual(1100);
    expect(settings.h).toBeGreaterThan(900);
    const mixer = initialWindowSize('mixer', ULTRAWIDE, { w: 980, h: 440 }, { w: 560, h: 200 });
    expect(mixer.w).toBe(ULTRAWIDE.w - 24);
  });

  it('en un portátil nunca baja de la caja de fábrica ni se sale', () => {
    const exp = initialWindowSize('export', LAPTOP, { w: 420, h: 500 }, { w: 380, h: 200 });
    expect(exp.w).toBeGreaterThanOrEqual(420);
    expect(exp.h).toBeLessThanOrEqual(LAPTOP.h - 24);
    const tiny = initialWindowSize('prisma', { w: 600, h: 400 }, { w: 940, h: 580 }, { w: 720, h: 460 });
    expect(tiny.w).toBe(720);
    expect(tiny.h).toBe(460);
  });

  it('una ventana alta sale entera si el escritorio da', () => {
    const factory = { w: 720, h: 640 };
    expect(initialWindowSize('export', { w: 1040, h: 700 }, factory, { w: 380, h: 200 }).h).toBeGreaterThanOrEqual(600);
    // Donde no cabe, el escritorio manda.
    expect(initialWindowSize('export', { w: 1040, h: 480 }, factory, { w: 380, h: 200 }).h).toBe(480 - 24);
  });

  it('el rack y la Playlist los colocan los layouts, no la primera apertura', () => {
    expect(placesOnFirstOpen('channelRack')).toBe(false);
    expect(placesOnFirstOpen('playlist')).toBe(false);
    expect(placesOnFirstOpen('mixer')).toBe(true);
    expect(placesOnFirstOpen('settings')).toBe(true);
  });
});

describe('placeNewWindow', () => {
  const editors: PlacedNeighbour[] = [
    { id: 'channelRack', floating: false, x: 12, y: 12, w: 1000, h: 1226 },
    { id: 'pianoRoll', floating: false, x: 1024, y: 12, w: 2164, h: 1226 },
  ];

  it('una flotante sale centrada, no en la esquina', () => {
    const size = { w: 1000, h: 900 };
    const box = placeNewWindow('settings', size, ULTRAWIDE, editors);
    within(box, ULTRAWIDE);
    expect(Math.abs(box.x + box.w / 2 - ULTRAWIDE.w / 2)).toBeLessThan(40);
  });

  it('tres flotantes seguidas no se apilan en el mismo sitio', () => {
    const others = [...editors];
    const placed: WindowBox[] = [];
    for (const [id, size] of [['mixer', { w: 3176, h: 550 }], ['export', { w: 760, h: 1000 }], ['settings', { w: 1100, h: 960 }]] as const) {
      const box = placeNewWindow(id, size, ULTRAWIDE, others);
      within(box, ULTRAWIDE);
      placed.push(box);
      others.push({ id, floating: id !== 'mixer', ...box });
    }
    // Exportar y Ajustes no comparten esquina, y Ajustes no tapa entera a Exportar.
    const [, exp, settings] = placed as [WindowBox, WindowBox, WindowBox];
    expect(exp.x === settings.x && exp.y === settings.y).toBe(false);
    expect(overlapArea(exp, settings)).toBeLessThan(exp.w * exp.h * 0.9);
  });

  it('el Mixer va acoplado abajo, a lo ancho', () => {
    const size = initialWindowSize('mixer', ULTRAWIDE, { w: 980, h: 440 }, { w: 560, h: 200 });
    const box = placeNewWindow('mixer', size, ULTRAWIDE, editors, { w: 560, h: 200 });
    expect(box.x).toBe(12);
    expect(box.y + box.h).toBe(ULTRAWIDE.h - 12);
    expect(box.w).toBe(ULTRAWIDE.w - 24);
  });

  it('el Piano Roll se pone al lado del rack si cabe', () => {
    const rack: PlacedNeighbour = { id: 'channelRack', floating: false, x: 12, y: 12, w: 760, h: 1226 };
    const playlist: PlacedNeighbour = { id: 'playlist', floating: false, x: 784, y: 12, w: 2404, h: 1226 };
    const box = placeNewWindow('pianoRoll', { w: 2240, h: 900 }, ULTRAWIDE, [rack, playlist], { w: 560, h: 200 });
    expect(overlapArea(box, rack)).toBe(0);
    expect(box.x).toBeGreaterThanOrEqual(rack.x + rack.w);
  });

  it('y llega hasta abajo aunque el rack sea bajo, que mide lo que lleva', () => {
    const rack: PlacedNeighbour = { id: 'channelRack', floating: false, x: 12, y: 12, w: 760, h: 292 };
    const box = placeNewWindow('pianoRoll', { w: 2240, h: 900 }, ULTRAWIDE, [rack], { w: 560, h: 200 });
    expect(box.y + box.h).toBe(ULTRAWIDE.h - 12);
  });

  it('a 1280×720 (rack arriba, Playlist abajo) el Piano Roll no tapa el rack', () => {
    const rack: PlacedNeighbour = { id: 'channelRack', floating: false, x: 12, y: 12, w: 1016, h: 260 };
    const playlist: PlacedNeighbour = { id: 'playlist', floating: false, x: 12, y: 284, w: 1016, h: 304 };
    const box = placeNewWindow('pianoRoll', { w: 900, h: 520 }, LAPTOP, [rack, playlist], { w: 560, h: 200 });
    within(box, LAPTOP);
    expect(overlapArea(box, rack)).toBe(0);
  });
});

describe('primera apertura sobre el store', () => {
  async function rig() {
    vi.resetModules();
    const { useUiStore } = await import('../src/state/ui');
    const actions = await import('../src/state/window-actions');
    const restore = await import('../src/state/window-restore');
    return { useUiStore, actions, restore };
  }

  it('abre a la medida la primera vez y luego respeta lo que deja el usuario', async () => {
    const { useUiStore, actions, restore } = await rig();
    restore.setPlacedWindows([]);
    const stop = actions.watchFirstOpen();
    try {
      // Sin DOM, `workspaceArea()` da 1400×780.
      useUiStore.getState().openWindow('settings');
      const first = useUiStore.getState().windows.settings;
      expect(first.w).toBeGreaterThan(640);
      expect(restore.isPlaced('settings')).toBe(true);
      // El usuario la mueve y la achica; al cerrar y reabrir vuelve así.
      useUiStore.getState().moveWindow('settings', 40, 30);
      useUiStore.getState().resizeWindow('settings', 500, 400);
      useUiStore.getState().closeWindow('settings');
      useUiStore.getState().openWindow('settings');
      expect(useUiStore.getState().windows.settings).toMatchObject({ x: 40, y: 30, w: 500, h: 400 });
    } finally {
      stop();
    }
  });

  it('Exportar toma el alto de lo que lleva dentro hasta que alguien se lo cambia (DIS-14)', async () => {
    const { useUiStore, actions, restore } = await rig();
    restore.setPlacedWindows([]);
    const area = { w: 1660, h: 980 };
    const stop = actions.watchFirstOpen();
    const box = () => useUiStore.getState().windows.export;
    try {
      useUiStore.getState().openWindow('export');
      expect(actions.followsContent('export')).toBe(true);
      actions.fitWindowToContent('export', 510.2, area);
      expect(box().h).toBe(511);
      // Se despliega algo: crece, y nunca más que su parte del escritorio ni fuera de él.
      actions.fitWindowToContent('export', 4000, area);
      expect(box().h).toBe(Math.round(area.h * 0.86));
      expect(box().y + box().h).toBeLessThanOrEqual(area.h);
      actions.fitWindowToContent('export', 20, area);
      expect(box().h).toBe(360);
      // Moverla no cuenta; cambiarle el alto, sí.
      useUiStore.getState().moveWindow('export', 40, 30);
      expect(actions.followsContent('export')).toBe(true);
      useUiStore.getState().resizeWindow('export', 500, 700);
      expect(actions.followsContent('export')).toBe(false);
    } finally {
      stop();
    }
  });

  it('si cambia el escritorio, la que se ajusta a su contenido recupera su ancho', async () => {
    const { useUiStore, actions, restore } = await rig();
    const box = () => useUiStore.getState().windows.history;
    const small = { w: 700, h: 420 };
    useUiStore.getState().openWindow('history');
    restore.setPlacedWindows(['history', 'export']);
    actions.markFollowsContent('history');
    actions.markFollowsContent('export');
    const following = actions.windowsFollowingContent();
    expect(following.sort()).toEqual(['export', 'history']);
    useUiStore.getState().resizeWindow('history', 210, 170);
    actions.resizeFollowing(following, small);
    expect(box().w).toBeGreaterThanOrEqual(400);
    expect(box().x + box().w).toBeLessThanOrEqual(small.w);
    expect(actions.followsContent('history')).toBe(true);
    // La cerrada se coloca de nuevo cuando se abra.
    expect(restore.isPlaced('export')).toBe(false);
    expect(restore.isPlaced('history')).toBe(true);
  });

  it('una ventana abierta por un layout ya está colocada', async () => {
    const { useUiStore, actions, restore } = await rig();
    restore.setPlacedWindows([]);
    const layouts = await import('../src/state/layouts');
    const stop = actions.watchFirstOpen();
    try {
      layouts.applyLayoutWindows({ mixer: { open: true, x: 5, y: 6, w: 700, h: 300 } });
      expect(useUiStore.getState().windows.mixer).toMatchObject({ x: 5, y: 6, w: 700, h: 300 });
      expect(restore.isPlaced('mixer')).toBe(true);
    } finally {
      stop();
    }
  });

  it('la memoria del escritorio guarda las colocadas', async () => {
    const { restore } = await rig();
    restore.setPlacedWindows(['mixer', 'export']);
    const memory = await import('../src/state/workspace-memory');
    const saved = memory.captureWorkspaceMemory();
    expect(saved['__placed']).toEqual(['export', 'mixer']);
    expect(memory.parseWorkspaceMeta(saved).placed).toEqual(['export', 'mixer']);
    expect(memory.parseWorkspaceMeta({}).placed).toBeNull();
  });

  it('en otro escritorio, la que se ajusta a su contenido se coloca de nuevo; la que alguien estiró, no', async () => {
    const { useUiStore, actions, restore } = await rig();
    restore.setPlacedWindows(['history', 'export']);
    const memory = await import('../src/state/workspace-memory');
    actions.markFollowsContent('history');
    const saved = { ...memory.captureWorkspaceMemory(), __area: { w: 700, h: 400 } };
    expect(memory.parseWorkspaceMeta(saved).fitted).toEqual(['history']);
    restore.setPlacedWindows([]);
    vi.stubGlobal('window', Object.assign(globalThis.window ?? {}, { orbit: { settings: { get: async () => ({ workspaceLayout: saved }), set: async () => {} } } }));
    try {
      await memory.initWorkspaceMemory();
      expect(restore.isPlaced('export')).toBe(true);
      expect(restore.isPlaced('history')).toBe(false);
      expect(useUiStore.getState().windows.history.open).toBe(false);
    } finally {
      memory.setWorkspaceMemory(false);
      vi.unstubAllGlobals();
    }
  });
});
