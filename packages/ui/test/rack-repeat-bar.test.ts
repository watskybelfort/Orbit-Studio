/** «Repetir» del rack: el compás 1 en los demás, en un solo Deshacer. */
import { describe, expect, it } from 'vitest';
import { createChannel, ProjectStore, type Note } from '@orbit/core';
import { canRepeatBar, repeatBarCommand } from '../src/editors/rack/repeat-bar';

const note = (start: number, duration = 0.25): Note => ({ id: `n${start}`, start, duration, key: 60, velocity: 0.8, pan: 0, slide: false });

function rack(length: number, rows: Record<string, Note[]>) {
  const store = new ProjectStore();
  const patternId = store.project.patternOrder[0]!;
  store.dispatch({ type: 'patchPattern', patternId, patch: { length } });
  for (const [id, notes] of Object.entries(rows)) {
    store.dispatch({ type: 'addChannel', channel: { ...createChannel('drums', 0, id), id } });
    if (notes.length > 0) store.dispatch({ type: 'addNotes', patternId, channelId: id, notes });
  }
  const pattern = () => store.project.patterns[patternId]!;
  const starts = (id: string) => (pattern().notes[id] ?? []).map((n) => n.start).sort((a, b) => a - b);
  return { store, pattern, starts };
}

describe('repetir el compás 1', () => {
  it('lo copia en cada compás, sustituye lo que hubiera y no toca el canal que no tiene nada en el 1', () => {
    const { store, pattern, starts } = rack(16, { kick: [note(0), note(2.5), note(5)], fill: [note(7)] });
    store.dispatch(repeatBarCommand(pattern(), 4, 'x')!, { label: 'x' });
    expect(starts('kick')).toEqual([0, 2.5, 4, 6.5, 8, 10.5, 12, 14.5]);
    expect(starts('fill')).toEqual([7]);
    expect(new Set(pattern().notes['kick']!.map((n) => n.id)).size).toBe(8);
    store.undo();
    expect(starts('kick')).toEqual([0, 2.5, 5]);
  });

  it('nada se sale del patrón', () => {
    const { store, pattern } = rack(6, { kick: [note(1, 2), note(3)] });
    store.dispatch(repeatBarCommand(pattern(), 4, 'x')!, { label: 'x' });
    expect(pattern().notes['kick']!.map((n) => [n.start, n.duration])).toEqual([[1, 2], [3, 0.25], [5, 1]]);
  });

  it('un paso humanizado un pelo antes del compás 2 es del 2: no se repite dos veces', () => {
    const { store, pattern, starts } = rack(8, { kick: [note(0), note(3.99)] });
    store.dispatch(repeatBarCommand(pattern(), 4, 'x')!, { label: 'x' });
    expect(starts('kick')).toEqual([0, 4]);
  });

  it('con un solo compás o con el 1 vacío no hay nada que repetir', () => {
    expect(canRepeatBar(rack(4, { kick: [note(0)] }).pattern(), 4)).toBe(false);
    expect(repeatBarCommand(rack(8, { kick: [note(5)] }).pattern(), 4, 'x')).toBeNull();
  });
});
