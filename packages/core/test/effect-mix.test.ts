/**
 * Con cuánta mezcla entra un efecto y qué pista es un retorno (PLG-03).
 *
 * Lo que se cuida son los dos errores posibles, que suenan muy distinto: a 1
 * sobre una voz, la voz desaparece; a 0,25 en un retorno, suena seca y doblada.
 */

import { describe, expect, it } from 'vitest';
import {
  EFFECT_PARAMS,
  ProjectStore,
  addSendCommand,
  createChannel,
  createInputRoute,
  defaultEffectMix,
  defaultEffectParams,
  effectMixAt,
  isReturnTrack,
  newId,
  type EffectKind,
  type EffectSlot,
  type Project,
} from '../src/index';

const VOICE = 2;
const RETURN = 8;
const slot = (kind: EffectKind, mix = defaultEffectMix(kind)): EffectSlot => ({
  id: newId(), kind, enabled: true, mix, params: defaultEffectParams(kind),
});
/** Un proyecto con esos efectos ya puestos en la pista 8. */
function withEffects(...slots: EffectSlot[]): ProjectStore {
  const store = new ProjectStore();
  slots.forEach((s, slotIndex) => store.dispatch({ type: 'setEffect', trackIndex: RETURN, slotIndex, slot: s }));
  return store;
}
const mixes = (p: Project): (number | undefined)[] => p.mixer[RETURN]!.slots.filter(Boolean).map((s) => s?.mix);
const send = (store: ProjectStore, from = VOICE, to = RETURN): void => {
  store.dispatch(addSendCommand(store.project, from, to));
};

/** Lo que hace que una pista tenga sonido propio. */
const OWN_SOUND: [string, (store: ProjectStore) => void][] = [
  ['un canal', (store) => {
    const channel = createChannel('synth', 0);
    channel.mixerTrack = RETURN;
    store.dispatch({ type: 'addChannel', channel });
  }],
  ['una pista de la Playlist', (store) => {
    const trackId = Object.keys(store.project.playlistTracks)[0]!;
    store.dispatch({ type: 'patchPlaylistTrack', trackId, patch: { mixerTrack: RETURN } });
  }],
  ['el micro', (store) => {
    store.dispatch({ type: 'addInputRoute', route: { ...createInputRoute(0), mixerTrack: RETURN } });
  }],
  ['efectos de entrada', (store) => {
    store.dispatch({ type: 'setInputEffect', trackIndex: RETURN, slotIndex: 0, slot: slot('eq') });
  }],
  ['otra pista que desemboca en ella', (store) => store.dispatch({ type: 'setRoute', trackIndex: 3, routeTo: RETURN })],
  ['una carpeta que la usa de bus', (store) => {
    store.dispatch({ type: 'addChannelGroup', group: { id: 'bateria', name: 'Batería', color: '#5aa9e6', collapsed: false, busTrack: RETURN } });
  }],
];

describe('la mezcla de fábrica', () => {
  it('reverb, convolver y delay entran al 25 %, chorus a la mitad y el resto entero', () => {
    const partial = Object.fromEntries(
      (Object.keys(EFFECT_PARAMS) as EffectKind[]).map((kind) => [kind, defaultEffectMix(kind)]).filter(([, mix]) => mix !== 1),
    );
    expect(partial).toEqual({ reverb: 0.25, convolver: 0.25, delay: 0.25, chorus: 0.5 });
  });

  it('en una pista vacía también: puede ser la que alguien prepara para la voz', () => {
    const { project } = new ProjectStore();
    expect(effectMixAt(project, { chain: 'insert', trackIndex: RETURN }, 'reverb')).toBe(0.25);
  });

  it('en un retorno, a 1; en la entrada y en un canal, nunca', () => {
    const store = new ProjectStore();
    send(store);
    const at = (chain: 'insert' | 'input') => effectMixAt(store.project, { chain, trackIndex: RETURN }, 'delay');
    expect(at('insert')).toBe(1);
    expect(at('input')).toBe(0.25);
    expect(effectMixAt(store.project, { chain: 'channel', channelId: 'c' }, 'delay')).toBe(0.25);
    expect(effectMixAt(store.project, { chain: 'insert', trackIndex: RETURN }, 'compressor')).toBe(1);
  });
});

describe('qué pista es un retorno', () => {
  it('la que solo recibe envíos; ni una vacía ni el Master', () => {
    const store = new ProjectStore();
    expect(isReturnTrack(store.project, RETURN)).toBe(false);
    send(store);
    send(store, VOICE, 0);
    expect(isReturnTrack(store.project, RETURN)).toBe(true);
    expect(isReturnTrack(store.project, 0)).toBe(false);
    expect(isReturnTrack(store.project, 999)).toBe(false);
  });

  it.each(OWN_SOUND)('con %s, no: su sonido pasa por ahí', (_name, give) => {
    const store = new ProjectStore();
    send(store);
    give(store);
    expect(isReturnTrack(store.project, RETURN)).toBe(false);
  });
});

describe('crear un envío', () => {
  it('el primero sube a 1 lo que seguía de fábrica, y un solo Deshacer lo quita todo', () => {
    const store = withEffects(slot('eq'), slot('delay'), slot('reverb'));
    const before = structuredClone(store.project.mixer);
    send(store);
    expect(store.project.mixer[VOICE]!.sends).toEqual([{ target: RETURN, level: 0.7 }]);
    expect(mixes(store.project)).toEqual([1, 1, 1]);
    store.undo();
    expect(store.project.mixer).toEqual(before);
  });

  it('una mezcla que alguien movió se queda como estaba', () => {
    const store = withEffects(slot('reverb', 0.4), slot('delay'));
    send(store);
    expect(mixes(store.project)).toEqual([0.4, 1]);
  });

  it('el segundo envío no toca nada: ya era un retorno', () => {
    const store = withEffects(slot('reverb'));
    send(store);
    store.dispatch({ type: 'patchEffect', trackIndex: RETURN, slotIndex: 0, patch: { mix: 0.25 } });
    send(store, 3);
    expect(mixes(store.project)).toEqual([0.25]);
  });

  it.each(OWN_SOUND)('hacia una pista con %s, tampoco', (_name, give) => {
    const store = withEffects(slot('reverb'));
    give(store);
    send(store);
    expect(mixes(store.project)).toEqual([0.25]);
  });

  it('un envío que cerraría un bucle se rechaza entero: la reverb no se queda a 1', () => {
    const store = withEffects(slot('reverb'));
    // 8 desemboca en 2: mandar 2 a 8 cerraría la vuelta.
    store.dispatch({ type: 'setRoute', trackIndex: RETURN, routeTo: VOICE });
    expect(() => send(store)).toThrow(/ciclo/);
    expect(mixes(store.project)).toEqual([0.25]);
    expect(store.project.mixer[VOICE]!.sends).toEqual([]);
  });
});
