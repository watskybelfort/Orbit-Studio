/**
 * Zoom, rejilla y scroll de los editores, recordados en settings.json (no en el
 * proyecto ni por el bus). Puro + guardado con retardo, sin DOM: el `window`
 * es de mentira (`vi.stubGlobal`), como en live-input-bend.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function load() {
  vi.resetModules();
  return import('../src/state/editor-view-prefs');
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('editor-view-prefs: lo puro', () => {
  it('basura → fábrica (24 px/beat en la Playlist, 48 en el Piano Roll)', async () => {
    const m = await load();
    for (const raw of [null, 3, 'x', [], { playlist: 'no' }]) {
      const prefs = m.parseViewPrefs(raw);
      expect(prefs.playlist).toEqual({ zoom: 24, snapIdx: 0 });
      expect(prefs.pianoRoll).toEqual({ zoom: 48, snapIdx: 0 });
      expect(prefs.byProject).toEqual({});
    }
  });

  it('clamp a los límites reales de cada editor', async () => {
    const m = await load();
    expect(m.clampZoom('playlist', 1000)).toBe(120);
    expect(m.clampZoom('playlist', 1)).toBe(6);
    expect(m.clampZoom('pianoRoll', 5)).toBe(12);
    expect(m.clampZoom('pianoRoll', Number.NaN)).toBe(48);
    expect(m.parseViewPrefs({ playlist: { zoom: 60, snapIdx: 99 } }).playlist).toEqual({ zoom: 60, snapIdx: 4 });
  });

  it('cambiar un editor no pisa el otro', async () => {
    const m = await load();
    const base = m.parseViewPrefs({ pianoRoll: { zoom: 90, snapIdx: 3 } });
    const next = m.mergeViewPrefs(base, 'playlist', { zoom: 40 });
    expect(next.playlist).toEqual({ zoom: 40, snapIdx: 0 });
    expect(next.pianoRoll).toEqual({ zoom: 90, snapIdx: 3 });
  });

  it('scroll por proyecto con tope LRU de 20: se olvida el más viejo', async () => {
    const m = await load();
    let prefs = m.parseViewPrefs(null);
    for (let i = 0; i < 21; i++) prefs = m.rememberScroll(prefs, `p${i}`, 'playlist', { x: i, y: 0 });
    expect(Object.keys(prefs.byProject)).toHaveLength(m.MAX_PROJECT_SCROLLS);
    expect(m.projectScroll(prefs, 'p0', 'playlist')).toBeNull();
    expect(m.projectScroll(prefs, 'p20', 'playlist')).toEqual({ x: 20, y: 0 });
    // Tocar uno viejo lo vuelve el más reciente: ya no es el que se olvida.
    prefs = m.rememberScroll(prefs, 'p1', 'playlist', { x: 5, y: 5 });
    prefs = m.rememberScroll(prefs, 'nuevo', 'playlist', { x: 0, y: 0 });
    expect(m.projectScroll(prefs, 'p1', 'playlist')).toEqual({ x: 5, y: 5 });
    expect(m.projectScroll(prefs, 'p2', 'playlist')).toBeNull();
  });

  it('el Piano Roll recuerda un sitio por patrón y canal, y ninguno pisa al otro ni a la Playlist (DIS-05)', async () => {
    const m = await load();
    const bass = m.pianoRollPlace('verso', 'bajo');
    const lead = m.pianoRollPlace('verso', 'melodía');
    let prefs = m.rememberScroll(m.parseViewPrefs(null), 'p', 'playlist', { x: 32, y: 10 });
    prefs = m.rememberScroll(prefs, 'p', bass, { x: 0, y: 1100 });
    prefs = m.rememberScroll(prefs, 'p', lead, { x: 4, y: 600 });
    const read = m.parseViewPrefs(JSON.parse(JSON.stringify(prefs)));
    expect(m.projectScroll(read, 'p', bass)).toEqual({ x: 0, y: 1100 });
    expect(m.projectScroll(read, 'p', lead)).toEqual({ x: 4, y: 600 });
    expect(m.projectScroll(read, 'p', m.pianoRollPlace('hook', 'bajo'))).toBeNull();
    expect(m.projectScroll(read, 'p', 'playlist')).toEqual({ x: 32, y: 10 });
  });

  it('por proyecto se guardan 40 sitios del Piano Roll: se olvida el que hace más que no se usa', async () => {
    const m = await load();
    const place = (i: number) => m.pianoRollPlace('patrón', `canal${i}`);
    let prefs = m.rememberScroll(m.parseViewPrefs(null), 'p', 'playlist', { x: 1, y: 1 });
    for (let i = 0; i < 40; i++) prefs = m.rememberScroll(prefs, 'p', place(i), { x: i, y: 0 });
    prefs = m.rememberScroll(prefs, 'p', place(0), { x: 99, y: 0 });
    prefs = m.rememberScroll(prefs, 'p', place(40), { x: 40, y: 0 });
    for (const kept of [prefs, m.parseViewPrefs(prefs)]) {
      expect(m.projectScroll(kept, 'p', place(1))).toBeNull();
      expect(m.projectScroll(kept, 'p', place(0))).toEqual({ x: 99, y: 0 });
      expect(m.projectScroll(kept, 'p', place(40))).toEqual({ x: 40, y: 0 });
      expect(m.projectScroll(kept, 'p', 'playlist')).toEqual({ x: 1, y: 1 });
    }
    // Un archivo hinchado a mano también vuelve a su tamaño.
    const fat = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [place(i), { x: i, y: 0 }]));
    const read = m.parseViewPrefs({ byProject: { p: { ...fat, playlist: { x: 1, y: 1 } } } });
    expect(Object.keys(read.byProject['p']!)).toHaveLength(41);
    expect(m.projectScroll(read, 'p', place(89))).toEqual({ x: 89, y: 0 });
    expect(m.projectScroll(read, 'p', 'playlist')).toEqual({ x: 1, y: 1 });
  });

  it('el sitio único por proyecto de la v3 no vale para ningún canal: se deja ir', async () => {
    const m = await load();
    const read = m.parseViewPrefs({ byProject: { p: { pianoRoll: { x: 0, y: 728 }, playlist: { x: 8, y: 2 } } } });
    expect(read.byProject['p']).toEqual({ playlist: { x: 8, y: 2 } });
  });

  it('una clave de proyecto peligrosa no entra', async () => {
    const m = await load();
    const prefs = m.rememberScroll(m.parseViewPrefs(null), '__proto__', 'playlist', { x: 1, y: 1 });
    expect(Object.keys(prefs.byProject)).toEqual([]);
    expect(m.parseViewPrefs(JSON.parse('{"byProject":{"__proto__":{"playlist":{"x":1,"y":1}}}}')).byProject).toEqual({});
  });
});

describe('editor-view-prefs: guardado', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('N cambios seguidos de zoom dan UNA escritura, 500 ms después del último', async () => {
    const set = vi.fn(async (patch: Record<string, unknown>) => patch);
    vi.stubGlobal('window', { orbit: { settings: { set, get: async () => ({}) } } });
    const m = await load();
    for (let z = 25; z < 45; z++) m.setEditorView('playlist', { zoom: z });
    m.setProjectScroll('proj', 'playlist', { x: 32, y: 10 });
    expect(set).not.toHaveBeenCalled();
    vi.advanceTimersByTime(m.VIEW_SAVE_DEBOUNCE_MS - 1);
    expect(set).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(set).toHaveBeenCalledTimes(1);
    const saved = set.mock.calls[0]![0][m.EDITOR_VIEW_KEY] as ReturnType<typeof m.getViewPrefs>;
    expect(saved.playlist.zoom).toBe(44);
    expect(saved.byProject['proj']).toEqual({ playlist: { x: 32, y: 10 } });
  });

  it('lo mismo que ya había no escribe nada', async () => {
    const set = vi.fn(async (patch: Record<string, unknown>) => patch);
    vi.stubGlobal('window', { orbit: { settings: { set, get: async () => ({}) } } });
    const m = await load();
    m.setEditorView('playlist', { zoom: 24, snapIdx: 0 });
    vi.advanceTimersByTime(2000);
    expect(set).not.toHaveBeenCalled();
  });

  it('al cargar, aplica lo guardado y avisa; si el usuario ya tocó el zoom, gana lo suyo', async () => {
    vi.useRealTimers();
    const stored = { editorView: { playlist: { zoom: 70, snapIdx: 2 } } };
    vi.stubGlobal('window', { orbit: { settings: { set: vi.fn(async () => ({})), get: async () => stored } } });
    const m = await load();
    const heard = vi.fn();
    m.subscribeViewPrefs(heard);
    await m.loadEditorViewPrefs();
    expect(m.getViewPrefs().playlist).toEqual({ zoom: 70, snapIdx: 2 });
    expect(heard).toHaveBeenCalled();
    expect(m.viewPrefsLoaded()).toBe(true);

    const again = await load();
    again.setEditorView('playlist', { zoom: 30 });
    await again.loadEditorViewPrefs();
    expect(again.getViewPrefs().playlist.zoom).toBe(30);
  });

  it('el editor al montarse (scroll en el origen, lo de fábrica) no tapa lo guardado que llega después', async () => {
    vi.useRealTimers();
    const set = vi.fn(async () => ({}));
    const stored = { editorView: { playlist: { zoom: 70, snapIdx: 2 } } };
    // La lectura de ajustes resuelve DESPUÉS del montaje, como el IPC real.
    let release: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => { release = resolve; });
    vi.stubGlobal('window', { orbit: { settings: { set, get: () => pending } } });
    const m = await load();
    // Lo que hace la Playlist al montarse: publica su estado inicial.
    m.setEditorView('playlist', { zoom: m.getViewPrefs().playlist.zoom, snapIdx: m.getViewPrefs().playlist.snapIdx });
    m.setProjectScroll('p1', 'playlist', { x: 0, y: 0 });
    release(stored);
    await m.loadEditorViewPrefs();
    expect(m.getViewPrefs().playlist).toEqual({ zoom: 70, snapIdx: 2 });
    expect(set).not.toHaveBeenCalled();
  });

  it('flushPendingViewPrefs escribe ya lo pendiente (cierre de la ventana) y nada si no hay', async () => {
    const set = vi.fn(async (patch: Record<string, unknown>) => patch);
    vi.stubGlobal('window', { orbit: { settings: { set, get: async () => ({}) } } });
    const m = await load();
    const write = vi.fn();
    expect(m.flushPendingViewPrefs(write)).toBe(false);
    m.setEditorView('pianoRoll', { zoom: 100 });
    expect(m.flushPendingViewPrefs(write)).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(set).not.toHaveBeenCalled();
  });
});
