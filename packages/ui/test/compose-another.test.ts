/** «Otro beat» va en el sitio del anterior, en un solo Deshacer, y pregunta si alguien lo tocó. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createChannel, createEmptyProject, type Project } from '@orbit/core';
import { ToolExecutor } from '@orbit/claude-bridge';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const loop = (seed: number) => ({ genre: 'trap', seed, shape: 'loop', loopBars: 4 }) as const;
const size = (p: Project) => [p.channelOrder.length, Object.keys(p.playlistTracks).length, p.patternOrder.length, Object.keys(p.clips).length];
const notes = (p: Project) => JSON.stringify(Object.values(p.patterns).map((x) => x.notes));

describe('Otro beat', () => {
  let store: (typeof import('../src/state/app'))['store'];
  let composer: typeof import('../src/state/composer');
  let dialog: (typeof import('../src/shell/confirm-dialog'))['useConfirmDialogStore'];

  beforeEach(async () => {
    ({ store } = await import('../src/state/app'));
    composer = await import('../src/state/composer');
    dialog = (await import('../src/shell/confirm-dialog')).useConfirmDialogStore;
    store.replaceProject(createEmptyProject());
  });

  it('sustituye al anterior desde el mismo compás, y un Deshacer lo trae de vuelta', async () => {
    composer.composeIntoProject(loop(3));
    const first = structuredClone(store.project);
    await composer.composeAnother(loop(4));
    expect(size(store.project)[0]).toBeLessThanOrEqual(9);
    expect(Object.keys(store.project.playlistTracks).length).toBe(Object.keys(first.playlistTracks).length);
    expect(Math.min(...Object.values(store.project.clips).map((c) => c.start))).toBe(0);
    expect(Object.keys(first.channels).some((id) => id in store.project.channels)).toBe(false);
    expect(store.project.mixer[0]!.slots.filter((s) => s?.kind === 'limiter')).toHaveLength(1);
    store.undo();
    expect(store.project).toEqual(first);
    // Y el siguiente sustituye a ese, no se pone detrás.
    await composer.composeAnother(loop(5));
    expect(Object.keys(first.channels).some((id) => id in store.project.channels)).toBe(false);
    expect(dialog.getState().request).toBeNull();
  });

  it('respeta lo que no es del beat', async () => {
    const mine = { ...createChannel('synth', 0, 'Mío'), id: 'mio' };
    store.dispatch({ type: 'addChannel', channel: mine });
    composer.composeIntoProject(loop(3));
    store.dispatch({ type: 'setProjectKey', key: { root: 5, scale: 'Menor natural', source: 'manual', confidence: 1 } });
    await composer.composeAnother(loop(4));
    expect(store.project.channels['mio']).toMatchObject({ name: 'Mío' });
    expect(store.project.key).toMatchObject({ root: 5, source: 'manual' });
  });

  it('«Otra melodía», silenciar y lo de Claude no cuentan como tocarlo', async () => {
    composer.composeIntoProject(loop(3));
    composer.recomposeLast('melody', true);
    const [id] = store.project.channelOrder;
    store.dispatch({ type: 'patchChannel', channelId: id!, patch: { mute: true } });
    await composer.composeAnother(loop(4));
    expect(id! in store.project.channels).toBe(false);
    const executor = new ToolExecutor(store, undefined, undefined, undefined, undefined, undefined, composer.composerHost());
    store.replaceProject(createEmptyProject());
    await executor.execute('compose_beat', { genre: 'reggaeton', seed: 2 });
    await executor.execute('recompose_part', { part: 'melody', seed: 99 });
    const claude = store.project.channelOrder[0]!;
    await composer.composeAnother(loop(4));
    expect(claude in store.project.channels).toBe(false);
    expect(dialog.getState().request).toBeNull();
  });

  it('si se ha tocado pregunta: cancelar no hace nada, añadir lo deja y sustituir lo quita', async () => {
    composer.composeIntoProject(loop(3));
    const [id] = store.project.channelOrder;
    store.dispatch({ type: 'patchChannel', channelId: id!, patch: { volume: 0.123 } });
    const touched = structuredClone(store.project);
    const answer = async (choice: string) => {
      const done = composer.composeAnother(loop(4));
      expect(dialog.getState().request?.actions.map((a) => a.id)).toEqual(['cancel', 'replace', 'append']);
      dialog.getState().choose(choice);
      await done;
    };
    await answer('cancel');
    expect(store.project).toEqual(touched);
    await answer('append');
    expect(store.project.channels[id!]).toEqual(touched.channels[id!]);
    expect(store.project.channelOrder.length).toBeGreaterThan(touched.channelOrder.length);
    store.undo();
    await answer('replace');
    expect(id! in store.project.channels).toBe(false);
    store.undo();
    expect(store.project).toEqual(touched);
  });

  it('un Master que alguien cambió se queda, y borrar una pista del beat no lo rompe', async () => {
    composer.composeIntoProject(loop(3));
    const slot = store.project.mixer[0]!.slots.findIndex((s) => s?.kind === 'limiter');
    store.dispatch({ type: 'setEffectParam', trackIndex: 0, slotIndex: slot, slotId: store.project.mixer[0]!.slots[slot]!.id, key: 'ceiling', value: -3 });
    store.dispatch({ type: 'removeChannel', channelId: store.project.channelOrder[1]! });
    const rest = [...store.project.channelOrder];
    const done = composer.composeAnother(loop(4));
    dialog.getState().choose('replace');
    await done;
    expect(store.project.mixer[0]!.slots[slot]!.params['ceiling']).toBe(-3);
    expect(rest.some((id) => id in store.project.channels)).toBe(false);
  });

  it('en un arreglo nuevo, el siguiente ocupa el suyo', async () => {
    composer.composeIntoProject(loop(3));
    const before = notes(store.project);
    composer.composeIntoProject(loop(4), 'new-arrangement');
    await composer.composeAnother(loop(5), 'new-arrangement');
    expect(store.project.arrangementOrder).toHaveLength(2);
    store.undo();
    store.undo();
    expect(notes(store.project)).toBe(before);
  });
});
