/**
 * Un lote que nombra algo que otra persona borró antes se descarta entero. Quien
 * lo hizo lo había visto hecho y desaparecía sin una palabra (solo en consola).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Command } from '@orbit/core';
import { room } from './room';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const note = (id: string) => ({ id, start: 1, duration: 1, key: 64, velocity: 0.8, pan: 0, slide: false });
/** Un tempo y unas notas en un canal: lo primero vale siempre, lo segundo necesita el canal. */
const batch = (patternId: string): Command => ({
  type: 'batch',
  label: 'Componer',
  commands: [
    { type: 'setTempo', tempo: 133 },
    { type: 'setChannelParam', channelId: 'c1', key: 'cutoff', value: 900 },
    { type: 'addNotes', patternId, channelId: 'c1', notes: [note('nueva')] },
  ],
});
const gone: Command = { type: 'removeChannel', channelId: 'c1' };

describe('lo que la sala no pudo aplicar', () => {
  it('lo sabe quien lo hizo, y solo esa persona', () => {
    // El borrado de A (cliente 1) queda delante en el log.
    const r = room(1, 2);
    r.b.store.dispatch(batch(r.pattern));
    r.a.store.dispatch(gone);
    r.settle();
    r.equal();
    expect(r.b.store.project.tempo).not.toBe(133);
    expect(r.b.lost).toEqual([[expect.objectContaining({ type: 'batch', label: 'Componer' })]]);
    expect(r.a.lost).toEqual([]);
  });

  it('se dice una vez, aunque el log se vuelva a recorrer', () => {
    const r = room(1, 2);
    r.b.store.dispatch(batch(r.pattern));
    r.a.store.dispatch(gone);
    r.settle();
    for (let i = 0; i < 3; i++) {
      // Dos cambios que no conmutan: obligan a rehacer el proyecto desde el log.
      r.a.store.dispatch({ type: 'addNotes', patternId: r.pattern, channelId: 'c2', notes: [note(`x${i}`)] });
      r.b.store.dispatch({ type: 'patchNotes', patternId: r.pattern, channelId: 'c2', patches: [{ id: 'c2n', start: i + 1 }] });
      r.settle();
    }
    r.equal();
    expect(r.b.replaced).toBeGreaterThan(1);
    expect(r.b.lost).toHaveLength(1);
  });

  it('si el lote llegó antes que el borrado no se ha perdido nada, y no se avisa', () => {
    const r = room(2, 1);
    r.b.store.dispatch(batch(r.pattern));
    r.a.store.dispatch(gone);
    r.settle();
    r.equal();
    expect(r.b.store.project.tempo).toBe(133);
    expect([...r.a.lost, ...r.b.lost]).toEqual([]);
  });

  it('borrar los dos lo mismo no es perder nada', () => {
    const r = room(1, 2);
    r.a.store.dispatch(gone);
    r.b.store.dispatch(gone);
    r.settle();
    r.equal();
    expect([...r.a.lost, ...r.b.lost]).toEqual([]);
  });
});
