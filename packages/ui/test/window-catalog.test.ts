/**
 * El catálogo de ventanas es la única fuente de sus nombres. Se fija que cubra
 * todas las ventanas sin huecos ni nombres repetidos, que las teclas F digan lo
 * mismo que la chuleta de atajos, y que las superficies que YA leen de él
 * (menús, barra de editores, paleta) no vuelvan a escribir un título a mano.
 */
import { describe, expect, it } from 'vitest';
import { WINDOW_IDS } from '../src/state/ui';
import {
  WINDOW_CATALOG,
  WINDOW_GROUPS,
  midSentence,
  PANEL_NAMES,
  windowKeywords,
  windowTooltip,
  windowsInGroup,
  windowsWithKey,
} from '../src/shell/window-catalog';
import { SHORTCUTS } from '../src/shell/shortcuts-catalog';
import { EDITOR_GUIDES } from '../src/shell/editor-guides';
import { readSource } from './read-source';

describe('catálogo de ventanas', () => {
  it('tiene una entrada por cada WindowId, con su propio id', () => {
    expect(Object.keys(WINDOW_CATALOG).sort()).toEqual([...WINDOW_IDS].sort());
    for (const id of WINDOW_IDS) expect(WINDOW_CATALOG[id].id).toBe(id);
  });

  it('no repite nombres: cada herramienta se llama de una sola forma', () => {
    const names = WINDOW_IDS.map((id) => WINDOW_CATALOG[id].name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('los editores de FL se llaman como en FL; el nombre en español queda para buscar', () => {
    expect(WINDOW_CATALOG.playlist.name).toBe('Playlist');
    expect(WINDOW_CATALOG.channelRack.name).toBe('Channel Rack');
    expect(WINDOW_CATALOG.pianoRoll.name).toBe('Piano Roll');
    expect(WINDOW_CATALOG.mixer.name).toBe('Mixer');
    expect(WINDOW_CATALOG.playlist.aliases).toContain('arreglo');
    expect(WINDOW_CATALOG.channelRack.aliases).toContain('ritmos');
    expect(WINDOW_CATALOG.pianoRoll.aliases).toContain('notas');
    expect(WINDOW_CATALOG.mixer.aliases).toContain('mezcla');
    expect(windowKeywords('playlist')).toContain('arreglo');
  });

  it('el editor del canal y el de audio ya no se confunden', () => {
    expect(WINDOW_CATALOG.channelEditor.name).not.toMatch(/sonido|audio/i);
    expect(WINDOW_CATALOG.audioEditor.name).toBe('Editor de audio');
    // Quien lo busque por el nombre viejo lo sigue encontrando.
    expect(WINDOW_CATALOG.channelEditor.aliases).toContain('editor de sonido');
  });

  it('cada ventana está en un bloque, y los bloques no dejan ninguna fuera', () => {
    const grouped = WINDOW_GROUPS.flatMap((g) => windowsInGroup(g.id).map((w) => w.id));
    expect(grouped.sort()).toEqual([...WINDOW_IDS].sort());
  });

  it('las teclas F de la chuleta de atajos son las del catálogo, con su nombre', () => {
    const ventanas = SHORTCUTS.find((g) => g.title === 'Ventanas')!;
    for (const w of windowsWithKey()) {
      expect(ventanas.rows).toContainEqual({ keys: w.key, what: w.name });
    }
    expect(windowsWithKey().map((w) => w.key)).toEqual(['F5', 'F6', 'F7', 'F8', 'F9', 'F10']);
  });

  it('en mitad de una frase baja la primera letra, y Claude sigue siendo Claude', () => {
    expect(midSentence(PANEL_NAMES.claude.name)).toBe('panel de Claude');
    expect(midSentence(PANEL_NAMES.focus.name)).toBe('modo enfoque');
  });

  it('el tooltip lleva el nombre, para qué sirve y el atajo', () => {
    expect(windowTooltip('mixer')).toBe(`Mixer · ${WINDOW_CATALOG.mixer.purpose} (F9)`);
    expect(windowTooltip('graph')).not.toMatch(/\(F/);
  });

  it('las guías no nombran un editor con un nombre que el catálogo ya no usa', () => {
    const texto = Object.values(EDITOR_GUIDES)
      .flatMap((g) => [g.purpose, ...g.steps])
      .join('\n');
    expect(texto).not.toMatch(/\bAbre (Notas|Arreglo|Ritmos|Mezcla)\b/);
  });
});

describe('las superficies leen el catálogo, no escriben títulos', () => {
  // Nombres de ventana que ya no deben aparecer como literal en estas fuentes.
  const LITERALES = [
    "'Enrutado (",
    'Enrutado ·',
    "'Editor de sonido'",
    "label: 'Ritmos'",
    "label: 'Notas'",
    "label: 'Arreglo'",
    "label: 'Mezcla'",
    "title: 'Playlist'",
    "title: 'Mixer'",
    'Modo Zen',
  ];

  for (const file of [
    'shell/MenuBar.tsx',
    'shell/menu-model.ts',
    'shell/StudioNavigation.tsx',
    'palette/default-commands.ts',
    'shell/Workspace.tsx',
    'shell/StudioGuide.tsx',
  ]) {
    it(file, () => {
      const src = readSource(file);
      for (const literal of LITERALES) expect(src, literal).not.toContain(literal);
    });
  }
});

describe('Workspace: cada ventana interna se titula con windowName', () => {
  it('ningún <InternalWindow> lleva un título escrito a mano', () => {
    const src = readSource('shell/Workspace.tsx');
    const windows = [...src.matchAll(/<InternalWindow id="(\w+)" title=\{windowName\('(\w+)'\)\}/g)];
    expect(windows.length).toBe((src.match(/<InternalWindow /g) ?? []).length);
    for (const [, id, named] of windows) expect(named).toBe(id);
    expect(src).not.toMatch(/<InternalWindow[^>]*title="/);
  });
});
