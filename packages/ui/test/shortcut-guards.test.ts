/**
 * Atajos que se disparaban donde no tocaba (auditoría 2026-12-17):
 * H8 Espacio en una ventana desacoplada, H10 atajos con un modal delante,
 * H11 modificadores de más y el catálogo que decía «Q», y H13 el bucle y el
 * cursor del proyecto anterior.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ROLL_KEYS } from '../src/editors/pianoroll/roll-keys';
import { isModalOpen, shouldForwardDetachedKey, trackAltClick } from '../src/hooks/shortcut-space';

vi.setConfig({ testTimeout: 60_000 });

const src = (rel: string) => readFileSync(join(__dirname, '../src', rel), 'utf8');
const el = (tagName: string, attrs: Record<string, string> = {}, parentElement: unknown = null) => ({
  tagName,
  parentElement,
  getAttribute: (name: string) => attrs[name] ?? null,
});

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('H8: teclas de una ventana desacoplada', () => {
  const key = (code: string, target: unknown) => ({ code, defaultPrevented: false, target });

  it('Espacio con un botón o un select enfocado se queda en la hija', () => {
    expect(shouldForwardDetachedKey(key('Space', el('BUTTON')))).toBe(false);
    expect(shouldForwardDetachedKey(key('Space', el('SELECT')))).toBe(false);
    expect(shouldForwardDetachedKey(key('Space', el('SPAN', {}, el('DIV', { role: 'slider' }))))).toBe(false);
  });

  it('Espacio sobre el lienzo de un editor sí va al transporte', () => {
    expect(shouldForwardDetachedKey(key('Space', el('CANVAS', {}, el('DIV'))))).toBe(true);
  });

  it('escribiendo (también en un select) no se reenvía nada', () => {
    expect(shouldForwardDetachedKey(key('KeyS', el('INPUT')))).toBe(false);
    expect(shouldForwardDetachedKey(key('KeyS', el('SELECT')))).toBe(false);
    expect(shouldForwardDetachedKey(key('KeyZ', el('DIV')))).toBe(true);
    expect(shouldForwardDetachedKey({ code: 'KeyZ', defaultPrevented: true, target: el('DIV') })).toBe(false);
  });

  it('Alt+clic en la hija no abre la barra de menús de la principal; Alt a secas sí', () => {
    const alt = trackAltClick();
    const down = (repeat = false) => alt.keep({ type: 'keydown', key: 'Alt', repeat });
    const up = () => alt.keep({ type: 'keyup', key: 'Alt' });
    expect([down(), up()]).toEqual([false, false]);
    // Con la tecla mantenida, Windows la repite: el clic no se olvida.
    expect(down()).toBe(false);
    alt.press({ altKey: true });
    expect(down(true)).toBe(false);
    expect(up()).toBe(true);
    // El siguiente Alt a secas vuelve a abrirla, y un clic sin Alt no cuenta.
    alt.press({ altKey: false });
    expect([down(), up()]).toEqual([false, false]);
    expect(alt.keep({ type: 'keyup', key: 'a' })).toBe(false);
  });

  it('DetachedWindow usa la regla', () => {
    expect(src('shell/DetachedWindow.tsx')).toContain('if (!shouldForwardDetachedKey(e)) return;');
  });
});

describe('H10: con un diálogo modal delante', () => {
  it('detecta un showModal() y, sin :modal, cualquier dialog abierto', () => {
    expect(isModalOpen({ querySelector: (s: string) => (s === 'dialog:modal' ? {} : null) })).toBe(true);
    expect(isModalOpen({ querySelector: () => null })).toBe(false);
    const old = {
      querySelector: (s: string) => {
        if (s === 'dialog:modal') throw new SyntaxError('no :modal');
        return s === 'dialog[open]' ? {} : null;
      },
    };
    expect(isModalOpen(old)).toBe(true);
    expect(isModalOpen(null)).toBe(false);
  });

  it('el callback real de useShortcuts sale con un modal delante (ni deshace ni guarda)', () => {
    // Mismo arnés que shortcut-space.test.ts: el callback de verdad, sin React.
    const source = src('hooks/useShortcuts.ts');
    const begin = source.indexOf('    const onKey =');
    const finish = source.indexOf("    window.addEventListener('keydown'", begin);
    const undo = vi.fn();
    const preventDefault = vi.fn();
    const context = {
      isModalOpen,
      document: { querySelector: (s: string) => (s === 'dialog:modal' ? {} : null) },
      shouldHandleTransportSpace: () => false,
      shouldHandleRecordKey: () => false,
      shouldHandleRecordAgainKey: () => false,
      store: { undo },
      useUiStore: { getState: () => ({}) },
      onKey: undefined as ((event: object) => void) | undefined,
    };
    runInNewContext(`${stripTypeScriptTypes(source.slice(begin, finish))}\nglobalThis.onKey = onKey;`, context);
    context.onKey!({ code: 'KeyZ', ctrlKey: true, shiftKey: false, altKey: false, defaultPrevented: false, target: null, preventDefault });
    expect(undo).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });
});

describe('H11: modificadores exactos y catálogo', () => {
  const shortcuts = src('hooks/useShortcuts.ts');

  it('Ctrl+E, Ctrl+O, Ctrl+S y L no saltan con modificadores de más', () => {
    expect(shortcuts).toContain("e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyE'");
    expect(shortcuts).toContain("e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyO'");
    expect(shortcuts).toContain("e.ctrlKey && !e.altKey && e.code === 'KeyS'");
    expect(shortcuts).toMatch(/case 'KeyL':\s*\/\/[^\n]*\n\s*if \(e\.ctrlKey \|\| e\.altKey \|\| e\.shiftKey \|\| e\.metaKey\) break;/);
  });

  it('el catálogo dice Ctrl+Q, que es lo que hace el Piano Roll', () => {
    const catalog = src('shell/shortcuts-catalog.ts');
    expect(catalog).toContain("keys: 'Ctrl+Q'");
    expect(catalog).not.toContain("keys: 'Q'");
    expect(ROLL_KEYS['ctrl+KeyQ']).toBe('quantize');
    expect(ROLL_KEYS['KeyQ']).toBeUndefined();
  });

  it('el catálogo enseña las flechas del Piano Roll tal como las implementa el editor', () => {
    const catalog = src('shell/shortcuts-catalog.ts');
    expect(catalog).toContain("keys: 'Shift+↑ · Shift+↓'");
    expect(catalog).toMatch(/keys: '← · →', what: tr\('[^']*con Mayús, un cuarto/);
    expect(catalog).toMatch(/keys: '↑ · ↓', what: tr\('[^']*en carriles de batería, a la pieza de al lado/);
    // Y el editor hace eso: Mayús divide el paso entre 4 en horizontal y es
    // la octava en vertical; en carriles, ↑ ↓ cambian de fila.
    const roll = src('editors/pianoroll/PianoRoll.tsx');
    expect(roll).toContain('(snapStep ?? 0.25) / (fine ? 4 : 1)');
    expect(roll).toContain('let semis = fine ? 12 * sign : sign;');
    expect(roll).toMatch(/if \(drumView\) \{[\s\S]{0,120}pieza de al lado/);
  });
});

describe('H13: otro proyecto no hereda el bucle ni el cursor', () => {
  it('replaceProject limpia la región, el cursor y el clip de audio', async () => {
    vi.resetModules();
    const { store } = await import('../src/state/app');
    const { useUiStore } = await import('../src/state/ui');
    const { createEmptyProject } = await import('@orbit/core');
    useUiStore.setState({ loopRegion: { start: 128, end: 160 }, positionBeats: 140, audioClipId: 'clip-viejo' });
    store.replaceProject(createEmptyProject());
    const ui = useUiStore.getState();
    expect(ui.loopRegion).toBeNull();
    expect(ui.positionBeats).toBe(0);
    expect(ui.audioClipId).toBeNull();
  });
});
