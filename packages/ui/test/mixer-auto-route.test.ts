import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createChannel, ProjectStore } from '@orbit/core';
import { freeInsert, isInsertFree, routeNewChannel, spreadToInsertsCommand } from '../src/editors/mixer/auto-route';
import { insertIdentity } from '../src/editors/mixer/insert-identity';

/** «Cada canal a su insert libre, heredando el nombre» (crítico externo C-10). */
describe('canales a su propio insert', () => {
  it('un proyecto nuevo tiene libre el canal 1 del Mixer', () => {
    const store = new ProjectStore();
    expect(freeInsert(store.project)).toBe(1);
    expect(isInsertFree(store.project, 0)).toBe(false); // el Master nunca
  });

  it('un canal nuevo va al primer insert libre y el Mixer lo enseña con su nombre', () => {
    const store = new ProjectStore();
    const kick = routeNewChannel(store.project, createChannel('drums', 0, 'Kick'), undefined, true);
    expect(kick.mixerTrack).toBe(1);
    store.dispatch({ type: 'addChannel', channel: kick });
    const hat = routeNewChannel(store.project, createChannel('drums', 1, 'Hat'), undefined, true);
    expect(hat.mixerTrack).toBe(2);
    store.dispatch({ type: 'addChannel', channel: hat });
    const id = insertIdentity(store.project, 1);
    expect(id.name).toBe('Kick');
    expect(id.derived).toBe(true);
  });

  it('con la preferencia apagada, o si ya traía pista, no se toca', () => {
    const store = new ProjectStore();
    expect(routeNewChannel(store.project, createChannel('drums', 0), undefined, false).mixerTrack).toBe(0);
    const c = createChannel('drums', 0);
    c.mixerTrack = 7;
    expect(routeNewChannel(store.project, c, undefined, true).mixerTrack).toBe(7);
  });

  it('un insert con nombre propio, efectos, envíos o algo enrutado no está libre', () => {
    const store = new ProjectStore();
    store.dispatch({ type: 'patchMixerTrack', trackIndex: 1, patch: { name: 'Bombo' } });
    expect(isInsertFree(store.project, 1)).toBe(false);
    const ch = createChannel('sampler', 0);
    ch.mixerTrack = 2;
    store.dispatch({ type: 'addChannel', channel: ch });
    expect(isInsertFree(store.project, 2)).toBe(false);
    expect(freeInsert(store.project)).toBe(3);
  });

  it('repartir manda a su insert los canales que iban al Master, en un solo undo', () => {
    const store = new ProjectStore();
    for (const name of ['Kick', 'Clap', 'Hat']) store.dispatch({ type: 'addChannel', channel: createChannel('sampler', 0, name) });
    const spread = spreadToInsertsCommand(store.project)!;
    expect(spread.moved).toBe(3);
    store.dispatch(spread.command, { label: spread.label });
    const tracks = store.project.channelOrder.map((id) => store.project.channels[id]!.mixerTrack);
    expect(tracks).toEqual([1, 2, 3]);
    expect(spreadToInsertsCommand(store.project)).toBeNull();
    store.undo();
    expect(store.project.channelOrder.map((id) => store.project.channels[id]!.mixerTrack)).toEqual([0, 0, 0]);
  });

  it('el rack rutea en el mismo addChannel (un paso de undo)', () => {
    const rack = readFileSync(new URL('../src/editors/rack/ChannelRack.tsx', import.meta.url), 'utf8');
    expect(rack).toContain('addInstrumentChannel(kind)');
    const src = readFileSync(new URL('../src/state/add-channel.ts', import.meta.url), 'utf8');
    const add = src.slice(src.indexOf('export function addInstrumentChannel('));
    expect(add.indexOf('routeNewChannel(store.project, channel)')).toBeGreaterThan(0);
    expect(add.indexOf('routeNewChannel')).toBeLessThan(add.indexOf("type: 'addChannel'"));
  });
});
