/**
 * Doble clic en un clip de patrón (crítica 91 §2.1): antes no hacía nada.
 * Con notas abre el Piano Roll y con solo pasos el Channel Rack, en un canal que
 * tenga algo que enseñar en ese patrón. Alt + doble clic abre el otro.
 */
import { describe, expect, it } from 'vitest';
import { createChannel, createEmptyProject, ProjectStore, type InstrumentKind, type Note, type Project } from '@orbit/core';
import { COMPOSER_GENRES, composeBeat, planToCommands } from '@orbit/sound-library';
import { editorForPattern } from '../src/editors/playlist/pattern-editor';

const note = (key: number, start: number, duration = 0.25): Note => ({
  id: `n${key}-${start}`, key, start, duration, velocity: 0.8, pan: 0, slide: false,
});
const steps = (key = 60) => [0, 1, 2.5].map((start) => note(key, start));

/** Un proyecto con esos canales, y un patrón «p» con las notas de cada uno. */
function project(channels: Record<string, { kind?: InstrumentKind; notes?: Note[] }>): Project {
  const out = createEmptyProject();
  const pattern = Object.values(out.patterns)[0]!;
  out.channels = {};
  out.channelOrder = Object.keys(channels);
  for (const [id, { kind = 'sampler' }] of Object.entries(channels)) {
    out.channels[id] = { ...createChannel(kind, 0, id), id };
  }
  out.patterns = {
    p: { ...pattern, id: 'p', notes: Object.fromEntries(Object.entries(channels).flatMap(([id, c]) => (c.notes ? [[id, c.notes]] : []))) },
  };
  return out;
}

describe('qué abre el doble clic en un clip de patrón', () => {
  it('con notas, el Piano Roll del canal que las tiene', () => {
    const beat = project({ bombo: { notes: steps() }, bajo: { kind: 'sub808', notes: [note(33, 0, 1.5), note(36, 2, 1)] } });
    expect(editorForPattern(beat, 'p', 'bombo')).toEqual({ window: 'pianoRoll', channelId: 'bajo' });
  });

  it('con solo pasos, el Channel Rack', () => {
    const beat = project({ voz: {}, bombo: { notes: steps() }, caja: { notes: steps(38) } });
    expect(editorForPattern(beat, 'p', null)).toEqual({ window: 'channelRack', channelId: 'bombo' });
  });

  it('un arpegio de semicorcheas son notas, aunque cada una dure un paso', () => {
    const arp = project({ sinte: { kind: 'nova', notes: [60, 63, 67, 72].map((key, i) => note(key, i * 0.25)) } });
    expect(editorForPattern(arp, 'p', null).window).toBe('pianoRoll');
  });

  it('un redoble de fusas no cabe en los pasos', () => {
    const roll = project({ hats: { notes: [0, 0.125, 0.25].map((start) => note(60, start, 0.125)) } });
    expect(editorForPattern(roll, 'p', null).window).toBe('pianoRoll');
  });

  it('se queda en el canal que ya estaba elegido si tiene notas ahí', () => {
    const duo = project({ piano: { notes: [note(60, 0, 2)] }, bajo: { notes: [note(33, 0, 2)] } });
    expect(editorForPattern(duo, 'p', 'bajo').channelId).toBe('bajo');
    expect(editorForPattern(duo, 'p', 'borrado').channelId).toBe('piano');
  });

  it('Alt abre el otro', () => {
    const drums = project({ bombo: { notes: steps() } });
    expect(editorForPattern(drums, 'p', null, true)).toEqual({ window: 'pianoRoll', channelId: 'bombo' });
    const lead = project({ sinte: { notes: [note(60, 0, 2)] } });
    expect(editorForPattern(lead, 'p', null, true)).toEqual({ window: 'channelRack', channelId: 'sinte' });
  });

  it('un patrón vacío abre el Channel Rack sin cambiar de canal', () => {
    const empty = project({ bombo: {}, caja: {} });
    expect(editorForPattern(empty, 'p', 'caja')).toEqual({ window: 'channelRack', channelId: 'caja' });
    expect(editorForPattern(empty, 'p', null)).toEqual({ window: 'channelRack', channelId: undefined });
  });

  it.each(COMPOSER_GENRES)('%s: desde cualquier clip del beat se llega a un canal con notas', (genre) => {
    const store = new ProjectStore(createEmptyProject());
    store.dispatch({ type: 'batch', commands: planToCommands(store.project, composeBeat({ genre, seed: 7 })).commands });
    const clips = Object.values(store.project.clips).filter((c) => c.kind === 'pattern');
    expect(clips.length).toBeGreaterThan(5);
    for (const { patternId } of clips) {
      const { channelId } = editorForPattern(store.project, patternId!, null);
      expect(store.project.patterns[patternId!]!.notes[channelId!]?.length, store.project.patterns[patternId!]!.name).toBeGreaterThan(0);
    }
  });
});
