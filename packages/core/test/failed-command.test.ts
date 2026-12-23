/** Un comando que falla no toca nada: quien deshace lo que ya no se puede se separaba del resto de la sala. */

import { describe, expect, it } from 'vitest';
import { applyCommand, createChannel, createEmptyProject, ProjectStore, serializeProject, type Command } from '../src/index';

const group = (id: string) => ({ id, name: id, color: 'red', collapsed: false });

function filled() {
  const store = new ProjectStore(createEmptyProject('Fallos'));
  const pattern = store.project.patternOrder[0]!;
  const channel = { ...createChannel('synth', 0, 'Bajo'), id: 'c1' };
  store.dispatch({ type: 'addChannel', channel });
  store.dispatch({ type: 'addNotes', patternId: pattern, channelId: 'c1', notes: [
    { id: 'n1', start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false },
    { id: 'n2', start: 1, duration: 1, key: 62, velocity: 0.8, pan: 0, slide: false },
  ] });
  store.dispatch({ type: 'addChannelGroup', group: group('g1'), members: ['c1'] });
  return { store, pattern, channel };
}

describe('un comando que falla deja el proyecto como estaba', () => {
  const { store, pattern, channel } = filled();
  const cases: Record<string, Command> = {
    'una carpeta con un canal que ya está en otra': { type: 'addChannelGroup', group: group('g2'), members: ['c1'] },
    'un canal en un sitio que no es un número entero': { type: 'addChannel', channel: { ...channel, id: 'c2' }, index: 0.5 },
    'un patrón en un sitio que no es un número entero': {
      type: 'addPattern', pattern: { id: 'p2', name: 'P', color: 'red', length: 4, notes: {} }, index: 0.5,
    },
    'dos notas, la segunda con un campo que no existe': {
      type: 'patchNotes', patternId: pattern, channelId: 'c1', patches: [{ id: 'n1', key: 70 }, { id: 'n2', raro: 1 } as never],
    },
  };
  for (const [name, cmd] of Object.entries(cases)) {
    it(name, () => {
      const before = serializeProject(store.project);
      expect(() => applyCommand(store.project, cmd)).toThrow();
      expect(serializeProject(store.project)).toBe(before);
    });
  }

  it('deshacer el borrado de una carpeta cuando otro ya metió su canal en otra', () => {
    const { store } = filled();
    store.dispatch({ type: 'removeChannelGroup', groupId: 'g1' });
    store.dispatch({ type: 'addChannelGroup', group: group('g2') }, { origin: 'remote:B' });
    store.dispatch({ type: 'patchChannel', channelId: 'c1', patch: { groupId: 'g2' } }, { origin: 'remote:B' });
    const before = serializeProject(store.project);
    expect(store.undo()).toBe(false);
    expect(serializeProject(store.project)).toBe(before);
  });
});
