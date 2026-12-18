/**
 * 03-H1 (auditoría 2026-12-17): el Piano Roll no se repintaba tras un
 * `addNotes`/`patchNotes`/undo que no hizo él mismo (Channel Rack, Ctrl+Z,
 * Claude por MCP, un colaborador).
 *
 * La causa, medida contra el store real: el núcleo muta
 * `pattern.notes[channelId]` EN SITIO, así que el array, el patrón y el canal
 * conservan la referencia tras el comando. El memo `notes` del Piano Roll
 * devolvía ese mismo array, `draw` y `drawMini` conservaban su identidad y el
 * `useEffect(() => draw(), [draw])` no corría.
 *
 * Se prueban las dos mitades del arreglo sin montar React: la instantánea
 * (`channelNotesSnapshot`) es una referencia NUEVA con los valores de ahora
 * tras cada comando, y el componente la usa como `notes` y la lista en las
 * deps de los dos dibujos.
 */

import { describe, expect, it } from 'vitest';
import { createChannel, ProjectStore, type Note } from '@orbit/core';
import { channelNotesSnapshot } from '../src/editors/pianoroll/note-tools';
import { readSource } from './read-source';

function nota(id: string, start: number, key = 60): Note {
  return { id, start, duration: 0.25, key, velocity: 0.8, pan: 0, slide: false };
}

function rig() {
  const store = new ProjectStore();
  const channel = createChannel('sampler', 0, 'Hat');
  store.dispatch({ type: 'addChannel', channel });
  const patternId = store.project.patternOrder[0]!;
  store.dispatch({ type: 'addNotes', patternId, channelId: channel.id, notes: [nota('a', 0)] });
  const snap = () => channelNotesSnapshot(store.project.patterns[patternId]!.notes, channel.id);
  return { store, patternId, channelId: channel.id, snap };
}

describe('channelNotesSnapshot', () => {
  it('el núcleo de verdad muta en sitio (si esto deja de ser cierto, el arreglo sobra pero no estorba)', () => {
    const { store, patternId, channelId } = rig();
    const before = store.project.patterns[patternId]!.notes[channelId];
    store.dispatch({ type: 'addNotes', patternId, channelId, notes: [nota('b', 1)] });
    expect(store.project.patterns[patternId]!.notes[channelId]).toBe(before);
  });

  it('un paso añadido desde fuera (el rack) da una instantánea nueva con la nota', () => {
    const { store, patternId, channelId, snap } = rig();
    const before = snap();
    store.dispatch({ type: 'addNotes', patternId, channelId, notes: [nota('b', 1)] });
    const after = snap();
    expect(after).not.toBe(before);
    expect(after.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('Ctrl+Z de un movimiento da una instantánea nueva con la posición vieja', () => {
    const { store, patternId, channelId, snap } = rig();
    store.dispatch({ type: 'patchNotes', patternId, channelId, patches: [{ id: 'a', start: 2 }] });
    const moved = snap();
    expect(moved[0]!.start).toBe(2);
    store.undo();
    const undone = snap();
    expect(undone).not.toBe(moved);
    expect(undone[0]!.start).toBe(0);
  });

  it('sin patrón o sin canal, vacía', () => {
    expect(channelNotesSnapshot(undefined, 'x')).toEqual([]);
    expect(channelNotesSnapshot({}, null)).toEqual([]);
    expect(channelNotesSnapshot({}, 'x')).toEqual([]);
  });
});

describe('PianoRoll.tsx usa la instantánea y la lista en sus dibujos', () => {
  const source = readSource('editors/pianoroll/PianoRoll.tsx');

  it('el memo de `notes` sale de channelNotesSnapshot y depende de `project`', () => {
    const m = source.match(/const notes = useMemo\(\s*\(\) => ([^\n]+)\n[\s\S]*?\[([^\]]*)\],?\s*\);/);
    expect(m, 'no se encontró el memo de notes').not.toBeNull();
    expect(m![1]).toContain('channelNotesSnapshot(');
    expect(m![2]!.split(',').map((s) => s.trim())).toContain('project');
  });

  for (const name of ['draw', 'drawMini']) {
    it(`${name} lista \`notes\` en sus deps`, () => {
      const start = source.indexOf(`const ${name} = useCallback(() => {`);
      expect(start).toBeGreaterThan(-1);
      // El array de deps es el primer `}, [` tras el arranque del callback a nivel de cierre.
      const close = source.indexOf('\n  }, [', start);
      const deps = source.slice(close, source.indexOf(']', close));
      expect(deps).toMatch(/\bnotes\b/);
    });
  }
});
