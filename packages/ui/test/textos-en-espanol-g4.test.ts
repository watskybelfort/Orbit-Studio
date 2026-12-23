/**
 * Restos de inglés y entradas repetidas (críticas del grupo G4):
 *
 * - Ver: «Orbit Nova» y «Orbit Prisma» no decían qué son → llevan subtítulo.
 * - Grabar: tres entradas casi iguales → una sola «Preparar y grabar voz…».
 * - Ajustes: la última pestaña salía cortada («Ac…») → las categorías bajan a
 *   otra fila en vez de desbordar.
 * - Pistas del Mixer nuevas: «Canal N», no «Insert N».
 *
 * Módulos puros y lectura de fuente; sin jsdom.
 */

import { describe, expect, it, vi } from 'vitest';
import { createEmptyProject, isDefaultMixerTrackName } from '@orbit/core';
import { mixerTrackLabel } from '../src/editors/channel/format';
import { buildMenus, type MenuActions, type MenuItem, type MenuSnapshot } from '../src/shell/menu-model';
import { WINDOW_CATALOG } from '../src/shell/window-catalog';
import { WINDOW_SUBTITLES, windowLabelWithSubtitle } from '../src/shell/window-subtitles';
import { WINDOW_IDS } from '../src/state/ui';
import { readSource } from './read-source';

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

const actions = () => new Proxy({}, { get: () => vi.fn() }) as unknown as MenuActions;

function flatten(items: MenuItem[]): MenuItem[] {
  return items.flatMap((i) => [i, ...(i.submenu ? flatten(i.submenu) : [])]);
}

function menuLabels(name: string): string[] {
  const menu = buildMenus(snapshot(), actions()).find((m) => m.name === name)!;
  return flatten(menu.items).map((i) => i.label);
}

describe('menú Ver: las ventanas de marca dicen qué son', () => {
  it('Orbit Nova, Orbit Prisma y las escenas llevan subtítulo APARTE del nombre del catálogo', () => {
    const ver = flatten(buildMenus(snapshot(), actions()).find((m) => m.name === 'Ver')!.items);
    const item = (name: string) => ver.find((i) => i.label === name);
    expect(item(WINDOW_CATALOG.nova.name)?.subtitle).toBe('sintetizador');
    expect(item(WINDOW_CATALOG.prisma.name)?.subtitle).toBe('instrumento de preajustes');
    expect(item(WINDOW_CATALOG.liveView.name)?.subtitle).toBe(WINDOW_SUBTITLES.liveView);
    expect(item(WINDOW_CATALOG.mixer.name)?.subtitle).toBeUndefined();
    expect(windowLabelWithSubtitle('nova')).toBe(`${WINDOW_CATALOG.nova.name} · sintetizador`);
  });

  it('la lista del menú pinta el subtítulo aparte, en su propio span', () => {
    const src = readSource('shell/menu-list.tsx');
    expect(src).toContain('{item.subtitle && <span className="menu-item-subtitle">{item.subtitle}</span>}');
    expect(readSource('shell/shell.css')).toMatch(/\.menu-item-subtitle\s*\{/);
  });

  it('una ventana sin subtítulo se queda con su nombre a secas', () => {
    expect(WINDOW_SUBTITLES.mixer).toBeUndefined();
    expect(windowLabelWithSubtitle('mixer')).toBe(WINDOW_CATALOG.mixer.name);
  });
});

describe('menú Grabar: una sola entrada para preparar y grabar la voz', () => {
  it('«Preparar y grabar voz…» sustituye a las dos casi iguales', () => {
    const grabar = menuLabels('Grabar');
    expect(grabar).toContain('Preparar y grabar voz…');
    expect(grabar).not.toContain('Grabar voz en su pista');
    expect(grabar).not.toContain('Preparar la pista de voz');
    // «Grabar voz sobre un beat…» (proyecto NUEVO con el beat) llegó desde
    // Archivo: es otro gesto, no un duplicado de preparar la voz en ESTE proyecto.
    // C-06: «Preparar…» abre la preparación y «Grabar voz ahora» es el gesto
    // directo (lo que antes hacía «Preparar» sin preguntar).
    expect(grabar.filter((l) => /voz/i.test(l))).toEqual(['Grabar voz sobre un beat…', 'Preparar y grabar voz…', 'Grabar voz ahora']);
  });

  it('la paleta tiene una sola entrada de Grabar para la voz, la misma acción que el menú', () => {
    const src = readSource('palette/default-commands.ts');
    expect(src).toContain("title: tr('Preparar y grabar voz…'");
    expect(src).not.toContain("'Grabar voz en su pista'");
    expect(src).not.toContain("'Preparar para grabar voz'");
    // «…» abre «Preparar la voz»; la que graba al instante es «Grabar voz ahora».
    expect(src).toMatch(/title: tr\('Preparar y grabar voz…',[\s\S]{0,400}run: \(\) => openVoicePrep\(\)/);
    expect(src).toMatch(/title: tr\('Grabar voz ahora',[\s\S]{0,300}run: \(\) => recordVoiceTake\(\)/);
  });
});

describe('Ajustes: las categorías no se cortan', () => {
  it('.settings-nav baja a otra fila en vez de desbordar en horizontal', () => {
    const css = readSource('settings/settings.css');
    const rule = /\.settings-nav \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('flex-wrap: wrap');
    expect(rule).not.toMatch(/overflow-x:\s*auto/);
  });
});

describe('español en lo que se lee', () => {
  it('las pistas del Mixer nuevas se llaman «Canal N»; «Insert N» sigue contando como de fábrica', () => {
    const p = createEmptyProject();
    expect(p.mixer[0]!.name).toBe('Master');
    expect(p.mixer[3]!.name).toBe('Canal 3');
    expect(p.arrangements[p.arrangementOrder[0]!]!.name).toBe('Arreglo 1');
    expect(isDefaultMixerTrackName('Canal 3', 3)).toBe(true);
    expect(isDefaultMixerTrackName('Insert 3', 3)).toBe(true);
    expect(isDefaultMixerTrackName('Canal 2', 3)).toBe(false);
    expect(isDefaultMixerTrackName('Voz')).toBe(false);
    expect(mixerTrackLabel(4, [])).toBe('4 — Canal 4');
  });

  it('el clip se silencia, no se «mutea»', () => {
    const src = readSource('editors/playlist/clip-actions.ts');
    expect(src).toContain("'Silenciar el clip'");
    expect(src).not.toMatch(/Mutear/);
  });
});
