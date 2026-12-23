/**
 * El árbol de la barra de menús, sin DOM: qué menús hay y en qué orden, que
 * toda ventana se pueda abrir desde alguno, que no haya entradas que prometan
 * nada («Cortar 0 clips») y que las acciones del flujo que aún no existen no se
 * enseñen hasta que alguien registre su manejador.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WINDOW_IDS, type WindowId } from '../src/state/ui';
import {
  FLOW_ACTIONS,
  MENU_ORDER,
  availableFlowActions,
  buildMenus,
  organizeItems,
  registerFlowAction,
  selectionLabel,
  toolItems,
  type Menu,
  type MenuActions,
  type MenuItem,
  type MenuSnapshot,
} from '../src/shell/menu-model';
import { WINDOW_CATALOG } from '../src/shell/window-catalog';
import { readSource } from './read-source';

function snapshot(patch: Partial<MenuSnapshot> = {}): MenuSnapshot {
  const windowsOpen = Object.fromEntries(WINDOW_IDS.map((id) => [id, false])) as Record<WindowId, boolean>;
  return {
    windowsOpen,
    browserOpen: true,
    claudePanelOpen: false,
    compact: false,
    away: null,
    pattern: { name: 'Patrón 1', clipsHint: '' },
    canRemovePattern: false,
    recents: [],
    templates: [{ id: 'factory:trap', name: 'Trap', factory: true }],
    undoLabel: null,
    redoLabel: null,
    edit: null,
    layouts: { presets: [{ id: 'mezclar', name: 'Mezclar' }], saved: [] },
    recording: {
      phase: 'idle',
      countInBars: 1,
      monitor: false,
      midiArmed: false,
      paramArmed: false,
      pcPiano: true,
      metronome: true,
    },
    flowActions: [],
    ...patch,
  };
}

function actions(): MenuActions {
  const handler = { get: () => vi.fn() };
  return new Proxy({}, handler) as MenuActions;
}

/** Todas las entradas de un menú, submenús incluidos. */
function flatten(items: readonly MenuItem[]): MenuItem[] {
  return items.flatMap((i) => [i, ...(i.submenu ? flatten(i.submenu) : [])]);
}

function menu(menus: Menu[], name: string): MenuItem[] {
  return menus.find((m) => m.name === name)!.items;
}

function labels(items: readonly MenuItem[]): string[] {
  return items.filter((i) => !i.separator && !i.heading).map((i) => i.label);
}

afterEach(() => {
  for (const { info } of availableFlowActions()) registerFlowAction(info.id, { run: () => {} })();
});

describe('barra de menús', () => {
  it('sigue el flujo: Archivo · Editar · Crear · Grabar · Audio · Mezcla · Ver · Ayuda', () => {
    expect(buildMenus(snapshot(), actions()).map((m) => m.name)).toEqual([...MENU_ORDER]);
    expect([...MENU_ORDER]).toEqual(['Archivo', 'Editar', 'Crear', 'Grabar', 'Audio', 'Mezcla', 'Ver', 'Ayuda']);
  });

  it('toda ventana del catálogo se abre desde algún menú, con su nombre del catálogo', () => {
    const all = buildMenus(snapshot(), actions()).flatMap((m) => labels(flatten(m.items)));
    for (const id of WINDOW_IDS) {
      const name = WINDOW_CATALOG[id].name;
      expect(
        all.some((l) => l === name || l === `${name}…`),
        `${id} (${name})`,
      ).toBe(true);
    }
  });

  it('no hay dos entradas con la misma etiqueta en un mismo menú', () => {
    for (const m of buildMenus(snapshot(), actions())) {
      const list = labels(m.items);
      expect(new Set(list).size, m.name).toBe(list.length);
    }
  });

  it('Archivo trae Importar audio… junto a Importar MIDI…', () => {
    const archivo = labels(menu(buildMenus(snapshot(), actions()), 'Archivo'));
    const audio = archivo.indexOf('Importar audio…');
    expect(audio).toBeGreaterThan(-1);
    expect(archivo[audio + 1]).toBe('Importar MIDI…');
  });

  it('Buscar los audios que faltan… solo está si falta alguno', () => {
    const archivo = (patch: Partial<MenuSnapshot>) => labels(menu(buildMenus(snapshot(patch), actions()), 'Archivo'));
    expect(archivo({}).some((l) => l.startsWith('Buscar los audios'))).toBe(false);
    expect(archivo({ missingAudios: 3 })).toContain('Buscar los audios que faltan (3)…');
  });

  it('Importar audio… llama a la acción de importar', () => {
    const act = actions();
    const importAudio = vi.fn();
    const menus = buildMenus(snapshot(), { ...act, importAudio } as MenuActions);
    menu(menus, 'Archivo').find((i) => i.label === 'Importar audio…')!.action!();
    expect(importAudio).toHaveBeenCalledOnce();
  });

  it('Grabar tiene la voz, la cuenta atrás marcada y lleva a la entrada y la latencia', () => {
    const grabar = menu(buildMenus(snapshot(), actions()), 'Grabar');
    expect(labels(grabar)).toContain('Preparar y grabar voz…');
    expect(labels(grabar)).toContain('Grabar voz ahora');
    expect(labels(grabar)).not.toContain('Preparar la pista de voz');
    expect(labels(grabar)).toContain('Entrada, micro y latencia…');
    const cuenta = grabar.find((i) => i.label === 'Cuenta atrás')!.submenu!;
    expect(cuenta.filter((i) => i.checked).map((i) => i.label)).toEqual(['1 compás']);
  });

  it('C-06: «Preparar y grabar voz…» abre la preparación y «Grabar voz ahora» graba', () => {
    const prepareVoice = vi.fn();
    const recordVoice = vi.fn();
    const grabar = menu(buildMenus(snapshot(), { ...actions(), prepareVoice, recordVoice } as MenuActions), 'Grabar');
    grabar.find((i) => i.label === 'Preparar y grabar voz…')!.action!();
    expect(prepareVoice).toHaveBeenCalledOnce();
    expect(recordVoice).not.toHaveBeenCalled();
    grabar.find((i) => i.label === 'Grabar voz ahora')!.action!();
    expect(recordVoice).toHaveBeenCalledOnce();
  });

  it('con una toma en marcha, Grabar voz se desactiva y el otro botón dice Parar', () => {
    const s = snapshot({ recording: { ...snapshot().recording, phase: 'recording' } });
    const grabar = menu(buildMenus(s, actions()), 'Grabar');
    expect(grabar.find((i) => i.label === 'Preparar y grabar voz…')!.disabled).toBe(true);
    expect(labels(grabar)).toContain('Parar la grabación');
  });

  it('Historial vive en Editar, junto a Deshacer; Ayuda empieza por la pantalla de inicio y la Guía', () => {
    const menus = buildMenus(snapshot(), actions());
    expect(labels(menu(menus, 'Editar'))).toContain(`${WINDOW_CATALOG.history.name}…`);
    expect(labels(menu(menus, 'Ayuda')).slice(0, 2)).toEqual(['Pantalla de inicio…', 'Guía del estudio…']);
  });

  it('Ver → Pantalla completa con F11; Grabar → Grabar voz sobre un beat… (no en Archivo)', () => {
    const act = actions();
    const menus = buildMenus(snapshot(), act);
    const full = flatten(menu(menus, 'Ver')).find((i) => i.label === 'Pantalla completa')!;
    expect(full.shortcut).toBe('F11');
    expect(labels(menu(menus, 'Grabar'))[0]).toBe('Grabar voz sobre un beat…');
    expect(labels(menu(menus, 'Archivo'))).not.toContain('Grabar voz sobre un beat…');
  });

  it('cada cosa vive en UN menú: ni Exportar en Mezcla, ni Importar audio en Audio, ni ventanas en Crear', () => {
    const menus = buildMenus(snapshot(), actions());
    expect(labels(menu(menus, 'Mezcla'))).not.toContain('Exportar…');
    expect(labels(menu(menus, 'Audio'))).not.toContain('Importar audio…');
    const crear = labels(menu(menus, 'Crear'));
    for (const id of ['channelRack', 'pianoRoll', 'playlist', 'liveView'] as const) {
      expect(crear).not.toContain(WINDOW_CATALOG[id].name);
    }
    expect(labels(menu(menus, 'Archivo'))).toEqual(expect.arrayContaining(['Exportar…', 'Importar audio…']));
  });

  it('sin selección no hay «Cortar 0 clips»: el verbo solo y en gris', () => {
    const edit = { selectionCount: 0, noun: 'clips', canPaste: false };
    const editar = menu(buildMenus(snapshot({ edit }), actions()), 'Editar');
    const cortar = editar.find((i) => i.shortcut === 'Ctrl+X')!;
    expect(cortar.label).toBe('Cortar');
    expect(cortar.disabled).toBe(true);
    expect(labels(editar).join(' ')).not.toMatch(/\b0 (clips|notas)\b/);
  });

  it('con selección, la entrada dice qué va a tocar (y en singular si es uno)', () => {
    expect(selectionLabel('Copiar', { selectionCount: 3, noun: 'notas', canPaste: true })).toBe('Copiar 3 notas');
    expect(selectionLabel('Copiar', { selectionCount: 1, noun: 'clips', canPaste: true })).toBe('Copiar 1 clip');
  });

  it('borrar el único patrón sale en gris y explica por qué', () => {
    const crear = menu(buildMenus(snapshot(), actions()), 'Crear');
    const borrar = crear.find((i) => i.label.startsWith('Borrar'))!;
    expect(borrar.disabled).toBe(true);
    expect(borrar.title).toMatch(/al menos un patrón/);
  });

  it('las ventanas abiertas llevan su ✓', () => {
    const s = snapshot();
    const windowsOpen = { ...s.windowsOpen, mixer: true };
    const ver = menu(buildMenus({ ...s, windowsOpen }, actions()), 'Ver');
    expect(ver.find((i) => i.label === 'Mixer')!.checked).toBe(true);
    expect(ver.find((i) => i.label === 'Playlist')!.checked).toBe(false);
  });

  it('los menús no empiezan ni acaban con un separador, ni los repiten', () => {
    for (const m of buildMenus(snapshot(), actions())) {
      expect(m.items[0]!.separator, m.name).toBeFalsy();
      expect(m.items[m.items.length - 1]!.separator, m.name).toBeFalsy();
      m.items.forEach((item, i) => {
        if (item.separator) expect(m.items[i - 1]!.separator, m.name).toBeFalsy();
      });
    }
  });
});

describe('acciones del flujo (ids estables para la tanda siguiente)', () => {
  it('sin manejador no se enseñan en ningún menú', () => {
    const all = buildMenus(snapshot(), actions()).flatMap((m) => labels(flatten(m.items)));
    for (const info of Object.values(FLOW_ACTIONS)) expect(all).not.toContain(info.label);
  });

  it('al registrar el manejador aparecen en su menú, y se van al retirarlo', () => {
    const run = vi.fn();
    const off = registerFlowAction('audio.afinar-al-tema', { run });
    const s = snapshot({ flowActions: availableFlowActions() });
    const audio = menu(buildMenus(s, { ...actions(), runFlowAction: () => run() } as MenuActions), 'Audio');
    const afinar = audio.find((i) => i.label === 'Afinar al tema…')!;
    expect(afinar).toBeDefined();
    afinar.action!();
    expect(run).toHaveBeenCalledOnce();
    off();
    expect(availableFlowActions()).toEqual([]);
  });

  it('un manejador puede dejar su entrada en gris', () => {
    registerFlowAction('audio.cuadrar-al-proyecto', { run: () => {}, disabled: () => true });
    const s = snapshot({ flowActions: availableFlowActions() });
    const audio = menu(buildMenus(s, actions()), 'Audio');
    expect(audio.find((i) => i.label === 'Cuadrar al proyecto…')!.disabled).toBe(true);
  });
});

describe('menús de la barra de editores', () => {
  it('«Más herramientas» lista por bloques todas las ventanas sin botón propio', () => {
    const s = snapshot();
    const exclude: WindowId[] = ['channelRack', 'pianoRoll', 'playlist', 'mixer', 'export'];
    const items = toolItems(s.windowsOpen, () => {}, exclude);
    const names = labels(items);
    for (const id of WINDOW_IDS) {
      const name = WINDOW_CATALOG[id].name;
      if (exclude.includes(id)) expect(names).not.toContain(name);
      else expect(names, id).toContain(name);
    }
    // Las que el select viejo no tenía: Nova, Prisma y el editor del canal.
    expect(names).toContain('Orbit Nova');
    expect(items.some((i) => i.heading)).toBe(true);
  });

  it('«Organizar» ofrece guardar el escritorio aunque no haya layouts guardados', () => {
    const act = { applyPreset: vi.fn(), applyLayout: vi.fn(), saveLayout: vi.fn() };
    const items = organizeItems({ presets: [{ id: 'mezclar', name: 'Mezclar' }], saved: [] }, act);
    expect(labels(items)).toEqual(['Mezclar', 'Guardar el escritorio actual…']);
    items.find((i) => i.label === 'Mezclar')!.action!();
    expect(act.applyPreset).toHaveBeenCalledWith('mezclar');
  });

  it('StudioNavigation ya no usa <select> que actúen al cambiar con las flechas', () => {
    const src = readSource('shell/StudioNavigation.tsx');
    expect(src).not.toMatch(/<select/);
    expect(src).not.toMatch(/onChange=/);
    expect(src).toContain('<MenuButton');
    expect(src).toContain('toolItems(');
    expect(src).toContain('organizeItems(');
  });

  it('MenuBar pinta el árbol del modelo con el desplegable compartido', () => {
    const src = readSource('shell/MenuBar.tsx');
    expect(src).toContain('buildMenus(readSnapshot(), ACTIONS)');
    expect(src).toContain("from './menu-list'");
    expect(src).not.toMatch(/function MenuList/);
  });
});
