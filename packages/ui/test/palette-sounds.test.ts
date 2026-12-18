import { describe, expect, it, vi } from 'vitest';
import type { SoundEntry } from '@orbit/sound-library';
import {
  frontEditor,
  getPaletteCommands,
  registerEditorPaletteProvider,
  registerPaletteProvider,
  setPaletteWindowSource,
  type PaletteCommand,
} from '../src/palette/registry';
import { searchCommands } from '../src/palette/search';
import { soundPaletteCommands } from '../src/palette/sound-search';

function entry(id: string, name: string, extra: Partial<SoundEntry> = {}): SoundEntry {
  return { id, name, category: '808s', file: `${id}.wav`, tags: [], durationSec: 1, ...extra } as SoundEntry;
}

const SOUNDS = [
  entry('808s/trap/808-long', '808 Long', { keyRoot: 'C', tags: ['long', 'glide'] }),
  entry('808s/trap/808-punch', '808 Punch'),
  entry('drums/trap/kick-01', 'Kick 01', { category: 'drums' }),
  entry('melodic-loops/keys-140', 'Keys Loop', { category: 'melodic-loops', bpm: 140 }),
];

const COMMANDS: PaletteCommand[] = [
  { id: 'ver.pianoroll', title: 'Abrir Piano Roll', group: 'Ver', keywords: '808 notas melodia', run: () => undefined },
  { id: 'archivo.guardar', title: 'Guardar proyecto', group: 'Archivo', run: () => undefined },
];

function sounds(load = vi.fn()) {
  return soundPaletteCommands(SOUNDS, {
    rackName: 'Channel Rack',
    playlistName: 'Playlist',
    categoryLabel: (c) => c,
    isLoop: (e) => e.bpm !== undefined,
    load,
  });
}

describe('la paleta busca sonidos de la librería (crítico C-26)', () => {
  it('«808» encuentra los 808, por delante de un comando que solo lo tiene de palabra clave', () => {
    const found = searchCommands([...COMMANDS, ...sounds()], '808').map((c) => c.id);
    expect(found.slice(0, 2).sort()).toEqual(['sonido.808s/trap/808-long', 'sonido.808s/trap/808-punch']);
    expect(found).toContain('ver.pianoroll');
  });

  it('con la paleta vacía no salen: son cientos y taparían los comandos', () => {
    expect(searchCommands([...COMMANDS, ...sounds()], '').map((c) => c.id)).toEqual(['ver.pianoroll', 'archivo.guardar']);
  });

  it('un one-shot se carga en el rack; un loop va a la Playlist; ejecutarlo llama a cargar', () => {
    const load = vi.fn();
    const list = sounds(load);
    expect(list[2]!.title).toBe('Cargar «Kick 01» en el Channel Rack');
    expect(list[3]!.title).toBe('«Keys Loop» a la Playlist');
    list[0]!.run();
    expect(load).toHaveBeenCalledWith(SOUNDS[0]);
  });

  it('se encuentran también por tags, nota y BPM', () => {
    expect(searchCommands(sounds(), 'glide').map((c) => c.id)).toEqual(['sonido.808s/trap/808-long']);
    expect(searchCommands(sounds(), '140 bpm').map((c) => c.id)).toEqual(['sonido.melodic-loops/keys-140']);
  });
});

describe('acciones del editor activo en la paleta (crítico C-26)', () => {
  it('frontEditor elige la ventana abierta de más arriba entre las que tienen acciones', () => {
    const windows = {
      pianoRoll: { open: true, z: 5 },
      playlist: { open: true, z: 9 },
      mixer: { open: false, z: 20 },
    };
    expect(frontEditor(windows, ['pianoRoll', 'playlist', 'mixer'])).toBe('playlist');
    expect(frontEditor(windows, ['pianoRoll', 'mixer'])).toBe('pianoRoll');
    expect(frontEditor(windows, ['mixer'])).toBeNull();
  });

  it('las del editor de delante salen primero; las de un editor de detrás, solo buscando (ronda 2, C-26)', () => {
    const windows: Record<string, { open: boolean; z: number }> = {
      pianoRoll: { open: true, z: 5 },
      playlist: { open: true, z: 2 },
    };
    setPaletteWindowSource(() => windows);
    const offBase = registerPaletteProvider(() => [COMMANDS[1]!]);
    const offPr = registerEditorPaletteProvider('pianoRoll', () => [
      { id: 'pr.slide', title: 'Slide en las notas elegidas', group: 'Piano Roll', run: () => undefined },
    ]);
    const offPl = registerEditorPaletteProvider('playlist', () => [
      { id: 'pl.split', title: 'Dividir clips', group: 'Playlist', run: () => undefined },
    ]);
    const front = getPaletteCommands();
    expect(front.map((c) => c.id)).toEqual(['pr.slide', 'pl.split', 'archivo.guardar']);
    expect(front.map((c) => c.searchOnly === true)).toEqual([false, true, false]);
    windows['playlist'] = { open: true, z: 7 };
    const swapped = getPaletteCommands();
    expect(swapped.map((c) => c.id)).toEqual(['pl.split', 'pr.slide', 'archivo.guardar']);
    expect(swapped.map((c) => c.searchOnly === true)).toEqual([false, true, false]);
    offPr();
    offPl();
    offBase();
    setPaletteWindowSource(() => ({}));
  });
});
