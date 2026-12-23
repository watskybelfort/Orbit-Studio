/**
 * «Nuevo beat» solo vivía en la pantalla de inicio: buscarlo en Ctrl+K daba
 * «Pantalla de inicio» y «Grabar voz sobre un beat…», y el menú Archivo no lo
 * tenía. Ahora está en la paleta y en Archivo, junto a «Nuevo proyecto», con
 * la misma acción (`startNewBeat`) que la pantalla de inicio.
 *
 * Módulos puros y lectura de fuente; sin jsdom.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@orbit/core';
import { buildMenus, type MenuActions, type MenuItem, type MenuSnapshot } from '../src/shell/menu-model';
import { WINDOW_IDS } from '../src/state/ui';
import { searchCommands } from '../src/palette/search';
import type { PaletteCommand } from '../src/palette/registry';
import { readSource } from './read-source';

afterEach(() => setLocale('es'));

function snapshot(): MenuSnapshot {
  const windowsOpen = Object.fromEntries(WINDOW_IDS.map((id) => [id, false])) as MenuSnapshot['windowsOpen'];
  return {
    windowsOpen,
    browserOpen: true,
    claudePanelOpen: false,
    compact: false,
    away: null,
    pattern: null,
    canRemovePattern: false,
    recents: [],
    templates: [],
    undoLabel: null,
    redoLabel: null,
    edit: null,
    layouts: { presets: [], saved: [] },
    recording: { phase: 'idle', countInBars: 1, monitor: false, midiArmed: false, paramArmed: false, pcPiano: true, metronome: false },
    flowActions: [],
  };
}

function archivo(acts: MenuActions): MenuItem[] {
  // El nombre del menú se fija al cargar el módulo; Archivo es el primero.
  return buildMenus(snapshot(), acts)[0]!.items;
}

describe('«Nuevo beat» en Archivo y en la paleta', () => {
  it('el menú Archivo lo tiene justo después de «Nuevo proyecto» y llama a newBeat', () => {
    const calls: string[] = [];
    const acts = new Proxy({}, { get: (_t, key) => vi.fn(() => calls.push(String(key))) }) as unknown as MenuActions;
    const items = archivo(acts);
    const at = items.findIndex((i) => i.label === 'Nuevo proyecto');
    expect(items[at + 1]!.label).toBe('Nuevo beat');
    items[at + 1]!.action!();
    expect(calls).toEqual(['newBeat']);
  });

  it('en inglés se llama «New beat»', () => {
    setLocale('en');
    const acts = new Proxy({}, { get: () => vi.fn() }) as unknown as MenuActions;
    expect(archivo(acts).map((i) => i.label)).toContain('New beat');
  });

  it('la barra y la paleta usan la misma acción que la pantalla de inicio', () => {
    expect(readSource('shell/MenuBar.tsx')).toContain('newBeat: () => void startNewBeat(),');
    const src = readSource('palette/default-commands.ts');
    expect(src).toContain("id: 'archivo.nuevo-beat'");
    expect(src).toContain("title: tr('Nuevo beat', 'New beat')");
    expect(src).toContain('run: () => void startNewBeat(),');
  });

  it('buscar «nuevo beat» lo pone primero, por delante de Inicio y de la voz', () => {
    const cmd = (id: string, title: string, keywords?: string): PaletteCommand => ({ id, title, group: 'Archivo', keywords, run: () => undefined });
    const commands = [
      cmd('ayuda.inicio', 'Pantalla de inicio', 'empezar nuevo beat plantilla'),
      cmd('archivo.voz-sobre-beat', 'Grabar voz sobre un beat…', 'empezar nuevo proyecto plantilla voz beat'),
      cmd('archivo.nuevo-beat', 'Nuevo beat', 'empezar proyecto kit kick clap hat 808 rack componer start project drums'),
    ];
    expect(searchCommands(commands, 'nuevo beat')[0]!.id).toBe('archivo.nuevo-beat');
  });
});
