/**
 * C-09 (crítico externo): cabeceras de pista de la Playlist. Con 140 px fijos
 * «Pista 1» se leía «Pista» y «Melodía», «Meloc» (cortado a medio carácter), y
 * armar, silenciar y color eran tres bolitas iguales.
 *
 * Lo puro (el ancho recordado y sus límites) se prueba contra el módulo de
 * preferencias con un `window` de mentira; lo visual, sobre el texto del CSS y
 * del componente.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSource } from './read-source';

async function load() {
  vi.resetModules();
  return import('../src/state/editor-view-prefs');
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ancho de las cabeceras, recordado por máquina', () => {
  it('de fábrica deja sitio para ~12 caracteres y se ciñe a sus límites', async () => {
    const m = await load();
    expect(m.getViewPrefs().playlistHeaderW).toBe(m.PLAYLIST_HEADER_W.def);
    expect(m.PLAYLIST_HEADER_W.min).toBeGreaterThanOrEqual(180);
    expect(m.clampHeaderWidth(50)).toBe(m.PLAYLIST_HEADER_W.min);
    expect(m.clampHeaderWidth(5000)).toBe(m.PLAYLIST_HEADER_W.max);
    expect(m.clampHeaderWidth('ancho')).toBe(m.PLAYLIST_HEADER_W.def);
    expect(m.parseViewPrefs({ playlistHeaderW: 260.4 }).playlistHeaderW).toBe(260);
  });

  it('se guarda con retardo y sobrevive a otros cambios de vista', async () => {
    vi.useFakeTimers();
    const set = vi.fn(async (patch: Record<string, unknown>) => patch);
    vi.stubGlobal('window', { orbit: { settings: { set } } });
    const m = await load();
    m.setPlaylistHeaderWidth(260);
    m.setEditorView('playlist', { zoom: 40 });
    vi.advanceTimersByTime(m.VIEW_SAVE_DEBOUNCE_MS + 1);
    expect(set).toHaveBeenCalledTimes(1);
    const saved = (set.mock.calls[0]![0] as Record<string, { playlistHeaderW: number }>)[m.EDITOR_VIEW_KEY]!;
    expect(saved.playlistHeaderW).toBe(260);
  });
});

describe('cabeceras en el CSS y en el componente', () => {
  const css = readSource('editors/playlist/playlist.css');
  const tsx = readSource('editors/playlist/Playlist.tsx');

  it('la columna y la esquina de secciones usan el mismo ancho variable', () => {
    expect(css).toMatch(/\.pl-headers \{[^}]*width: var\(--pl-head-w\);/);
    expect(css).toMatch(/\.pl-sections-corner \{[^}]*width: var\(--pl-head-w\);/);
    expect(tsx).toMatch(/style=\{\{ '--pl-head-w': `\$\{headW\}px` \} as React\.CSSProperties\}/);
  });

  it('el nombre acaba en «…» (bloque, no inline-flex, que ignora text-overflow)', () => {
    const raw = css.slice(css.indexOf('.pl-track-name {'), css.indexOf('}', css.indexOf('.pl-track-name {')));
    const rule = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rule).toContain('display: block;');
    expect(rule).toContain('text-overflow: ellipsis;');
    expect(rule).not.toContain('inline-flex');
  });

  it('el borde derecho se arrastra (y con flechas) y se recuerda', () => {
    expect(tsx).toContain('className="pl-headers-resize"');
    expect(tsx).toContain('setPlaylistHeaderWidth(next)');
  });

  it('silenciar se lee «M» y armar lleva el punto rojo de grabar', () => {
    expect(tsx).toMatch(/\{\.\.\.ledJack\}\s*>\s*M\s*<\/button>/);
    expect(css).toMatch(/\.pl-arm::after \{[^}]*background: var\(--meter-clip\);/);
  });
});
