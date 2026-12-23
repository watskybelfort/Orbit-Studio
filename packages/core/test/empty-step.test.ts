/** Poner lo que ya había no es un paso: Ctrl+Z tiene que deshacer algo, y Rehacer no se puede perder por nada. */

import { describe, expect, it } from 'vitest';
import { createChannel, createEmptyProject, ProjectStore, serializeProject, type Command } from '../src/index';

function filled() {
  const store = new ProjectStore(createEmptyProject('Vacíos'));
  for (const id of ['c1', 'c2']) store.dispatch({ type: 'addChannel', channel: { ...createChannel('synth', 0, id), id } });
  store.dispatch({ type: 'setSend', trackIndex: 2, target: 4, level: 0.5 });
  store.dispatch({ type: 'setProjectKey', key: { root: 9, scale: 'Menor natural', source: 'manual' } });
  return store;
}

describe('una orden que no cambia nada', () => {
  const p = filled().project;
  const same: Command[] = [
    { type: 'setTempo', tempo: p.tempo },
    { type: 'setSwing', swing: p.swing },
    { type: 'setProjectKey', key: { ...p.key! } },
    { type: 'patchChannel', channelId: 'c1', patch: { name: 'c1', volume: p.channels['c1']!.volume } },
    { type: 'setChannelParam', channelId: 'c1', key: 'cutoff', value: p.channels['c1']!.params['cutoff']! },
    { type: 'patchMixerTrack', trackIndex: 1, patch: { volume: p.mixer[1]!.volume } },
    { type: 'setSend', trackIndex: 2, target: 4, level: 0.5 },
    { type: 'moveChannel', channelId: 'c2', toIndex: p.channelOrder.indexOf('c2') },
    { type: 'batch', commands: [{ type: 'setTempo', tempo: p.tempo }, { type: 'setSwing', swing: p.swing }] },
  ];
  for (const cmd of same) {
    it(`${cmd.type}: ni paso, ni aviso, ni se pierde Rehacer`, () => {
      const store = filled();
      store.dispatch({ type: 'setMeta', patch: { title: 'Otro' } });
      store.undo();
      const steps = store.history.length;
      const before = serializeProject(store.project);
      let heard = 0;
      store.subscribeCommands(() => { heard++; });
      expect(store.dispatch(cmd)).toBeNull();
      expect([store.history.length, heard]).toEqual([steps, 0]);
      expect(serializeProject(store.project)).toBe(before);
      expect(store.redo()).toBe(true);
    });
  }

  it('un lote en el que algo sí cambia es un paso', () => {
    const store = filled();
    const { tempo, swing } = store.project;
    expect(store.dispatch({ type: 'batch', commands: [{ type: 'setTempo', tempo }, { type: 'setSwing', swing: swing + 0.1 }] })).not.toBeNull();
    store.undo();
    expect(store.project.swing).toBe(swing);
  });
});
