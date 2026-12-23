/**
 * Con la v3.24 en la sala, abrir uno de los efectos nuevos le deja la app en
 * blanco a esa persona. Aquí se avisa: con quién y con qué, y una sola vez.
 */

import { describe, expect, it } from 'vitest';
import { ProjectStore, createEmptyProject, freshEffectParams, type EffectKind } from '@orbit/core';
import { newerEffects, olderPeersNotice } from '../src/collab/older-peers';
import { readSource } from './read-source';

const slot = (kind: EffectKind) => ({ id: `s-${kind}`, kind, enabled: true, mix: 1, params: freshEffectParams(kind) });

function project(...kinds: EffectKind[]) {
  const store = new ProjectStore(createEmptyProject('Sala'));
  kinds.forEach((kind, slotIndex) => store.dispatch({ type: 'setEffect', trackIndex: 3, slotIndex, slot: slot(kind) }));
  return store;
}

const me = { user: { name: 'Yo' }, isSelf: true };
const old = (name: string) => ({ user: { name }, isSelf: false, outdated: true });

describe('efectos que la v3.24 no conoce', () => {
  it('son Clip, De-esser, Bombeo y Tiempo, y ninguno de los de siempre', () => {
    const store = project('clipper', 'deesser', 'pump', 'timefx', 'eq', 'reverb');
    expect(newerEffects(store.project, 1)).toEqual(['Orbit Clip', 'Orbit De-esser', 'Orbit Bombeo', 'Orbit Tiempo']);
    expect(newerEffects(store.project, 2)).toEqual([]);
  });

  it('también se miran la entrada de una pista y los de un canal', () => {
    const store = project();
    store.dispatch({ type: 'setInputEffect', trackIndex: 2, slotIndex: 0, slot: slot('deesser') });
    const channelId = 'c1';
    store.dispatch({
      type: 'addChannel',
      channel: { id: channelId, name: 'Kick', kind: 'synth', color: 'red', volume: 0.8, pan: 0, mute: false, solo: false, mixerTrack: 1, params: {} } as never,
    });
    store.dispatch({ type: 'setChannelEffect', channelId, slotIndex: 0, slot: slot('pump') });
    expect(newerEffects(store.project, 1)).toEqual(['Orbit De-esser', 'Orbit Bombeo']);
  });
});

describe('el aviso', () => {
  it('dice quién y qué, una vez por persona aunque se le corte y vuelva', () => {
    const { project: p } = project('clipper', 'pump');
    const told = new Set<string>();
    const text = olderPeersNotice(p, [me, old('Ana')], 1, told);
    expect(text).toContain('Ana tiene una versión anterior');
    expect(text).toContain('«Orbit Clip» y «Orbit Bombeo»');
    expect(olderPeersNotice(p, [me, old('Ana')], 1, told)).toBeNull();
    // Entra otra persona: de ella sí, y solo de ella.
    expect(olderPeersNotice(p, [me, old('Ana'), old('Leo')], 1, told)).toMatch(/^Leo tiene/);
  });

  it('sin efectos nuevos o sin nadie atrasado no hay aviso, y no se gasta', () => {
    const told = new Set<string>();
    expect(olderPeersNotice(project('eq').project, [me, old('Ana')], 1, told)).toBeNull();
    expect(olderPeersNotice(project('pump').project, [me, { user: { name: 'Leo' }, isSelf: false }], 2, told)).toBeNull();
    expect(olderPeersNotice(project('pump').project, [me, old('Ana')], 1, told)).not.toBeNull();
  });

  it('la sala lo mira con su latido y lo olvida al salir', () => {
    const src = readSource('collab/collab-state.ts');
    expect(src.slice(src.indexOf('pollTimer = setInterval'))).toMatch(/^[^}]*warnOlderPeers\(s\);/);
    const teardown = src.slice(src.indexOf('function teardownSession'), src.indexOf('function refreshPhase'));
    expect(teardown).toContain('toldOlder.clear();');
  });
});
