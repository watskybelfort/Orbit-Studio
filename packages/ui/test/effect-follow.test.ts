/**
 * Lo que se ata a un efecto lo sigue cuando se mueve (PLG-06): el mando MIDI
 * aprendido, «lo último que tocaste», la grabación de perillas, el LFO del menú
 * y el camino rápido al motor.
 *
 * Las perillas dan su destino por el hueco, que es lo que pintan. El id se pone
 * al pasar por aquí, y desde entonces manda.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChannel, createEmptyProject, createLfo, defaultEffectParams, type Command, type EffectSlot, type ParamRef } from '@orbit/core';
import { engine, store } from '../src/state/app';
import { fastPathMessages } from '../src/state/engine-fast-path';
import * as midi from '../src/state/midi-learn';
import * as actions from '../src/state/param-actions';
import { toggleParamRecordArmed, useParamRecord } from '../src/state/param-record';
import { touchParam, useParamTouch } from '../src/state/param-touch';

/** Como lo da una perilla: el hueco que se ve, sin id. */
const at = (slotIndex: number, param = 'size', trackIndex = 1): ParamRef => ({ kind: 'effect', trackIndex, slotIndex, param });
const slot = (id: string, kind: EffectSlot['kind']): EffectSlot => ({ id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind) });

/** Abre un proyecto con una reverb en el hueco 0 y otra detrás, en el 1. */
function open(title: string, prefix = ''): void {
  const p = createEmptyProject(title);
  p.mixer[1]!.slots[0] = slot(`${prefix}reverb`, 'reverb');
  p.mixer[1]!.slots[1] = slot(`${prefix}otra`, 'reverb');
  store.replaceProject(p);
}

function rig(saved: unknown[] = []) {
  vi.useFakeTimers();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frames.push(fn); return frames.length; });
  const set = vi.fn(async (_: Record<string, unknown>) => ({}));
  vi.stubGlobal('window', { orbit: { settings: { get: async () => ({ midiMappings: saved }), set } } });
  midi.useMidiLearnStore.setState({ mappings: {}, learning: null });
  useParamTouch.setState({ last: null, key: null });
  useParamRecord.setState({ armed: false, recording: false, lanes: 0 });
  open('Tema');

  const slots = () => store.project.mixer[1]!.slots;
  return {
    slots,
    size: (id: string) => store.project.mixer.flatMap((t) => t.slots).find((s) => s?.id === id)?.params['size'],
    /** Cambia de sitio las dos reverbs, como lo haría cualquier orden de mover. */
    swap: () => {
      const [a, b] = structuredClone([slots()[0]!, slots()[1]!]);
      store.dispatch({ type: 'batch', commands: [
        { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: b! },
        { type: 'setEffect', trackIndex: 1, slotIndex: 1, slot: a! },
      ] });
    },
    learn: (ref: ParamRef) => { midi.startMidiLearn(ref); midi.onMidiControl('cc:74', 0); },
    turn: (value: number) => {
      midi.onMidiControl('cc:74', value);
      for (const fn of frames.splice(0)) fn(0);
    },
    lastSaved: () => set.mock.calls.at(-1)?.[0]['midiMappings'],
    /** Un cuadro de medidores: mueve el cabezal y arranca o para. */
    frameAt: (positionBeats: number, playing: boolean) => engine.onMeters?.({
      peaks: new Float32Array(1), rms: new Float32Array(1), masterRms: [0, 0], positionBeats, playing, inputPeak: 0, cpu: 0,
    }),
  };
}

afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('un mando MIDI aprendido', () => {
  it('sigue a su efecto al moverlo, y no toca al que quedó en su hueco', () => {
    const r = rig();
    r.learn(at(0));
    const before = r.size('otra');
    r.swap();
    r.turn(1);
    expect(r.slots()[1]!.id).toBe('reverb');
    expect(r.size('reverb')).toBe(1);
    expect(r.size('otra')).toBe(before);
  });

  it('sin su efecto no mueve nada, ni al que se ponga en su sitio', () => {
    const r = rig();
    r.learn(at(0));
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: null });
    const steps = store.history.length;
    r.turn(1);
    expect(store.history).toHaveLength(steps);
    store.dispatch({ type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: { ...structuredClone(r.slots()[1]!), id: 'nueva' } });
    const before = r.size('nueva');
    r.turn(1);
    expect(r.size('nueva')).toBe(before);
    // Y al reponerlo, vuelve.
    store.undo(); store.undo();
    r.turn(1);
    expect(r.size('reverb')).toBe(1);
  });

  it('en otro proyecto mueve al que esté en el mismo hueco', () => {
    const r = rig();
    r.learn(at(0));
    open('Otro tema', 'b-');
    r.turn(1);
    expect(r.size('b-reverb')).toBe(1);
    // Y al volver al suyo, sigue siendo el de siempre.
    open('Tema');
    r.turn(1);
    expect(r.size('reverb')).toBe(1);
  });

  it('se guarda con el efecto, y así se vuelve a leer', () => {
    const r = rig();
    r.learn(at(0));
    expect(r.lastSaved()).toMatchObject([{ source: 'cc:74', ref: { slotId: 'reverb', slotIndex: 0 } }]);
    expect(midi.parseMidiMappings(r.lastSaved())).toEqual(r.lastSaved());
  });

  it('uno guardado antes de la v4, que solo sabe el hueco, también lo sigue', async () => {
    const r = rig([{ source: 'cc:74', ref: at(0) }]);
    await midi.loadMidiMappings();
    r.swap();
    const before = r.size('otra');
    r.turn(1);
    expect(r.size('reverb')).toBe(1);
    expect(r.size('otra')).toBe(before);
  });

  it('también si el proyecto se abre después de leer los ajustes', async () => {
    const r = rig([{ source: 'cc:74', ref: at(0) }]);
    store.replaceProject(createEmptyProject('Vacío'));
    await midi.loadMidiMappings();
    open('Tema');
    r.swap();
    r.turn(1);
    expect(r.size('reverb')).toBe(1);
  });

  it('el menú de la perilla lo encuentra esté donde esté', () => {
    const r = rig();
    r.learn(at(0));
    const { mappings } = midi.useMidiLearnStore.getState();
    const source = (slotIndex: number) => midi.midiMappingFor(at(slotIndex), mappings, store.project)?.source;
    expect([source(0), source(1)]).toEqual(['cc:74', undefined]);
    r.swap();
    expect([source(0), source(1)]).toEqual([undefined, 'cc:74']);
  });

  it('mientras aprende, la que espera es la suya aunque se mueva', () => {
    const r = rig();
    midi.startMidiLearn(at(0));
    r.swap();
    const { learning } = midi.useMidiLearnStore.getState();
    const waiting = (slotIndex: number) => midi.isLearning(at(slotIndex), learning, store.project);
    expect([waiting(0), waiting(1)]).toEqual([false, true]);
  });

  it('grabado como una perilla: un carril, no dos', () => {
    const r = rig();
    r.learn(at(0));
    toggleParamRecordArmed();
    r.frameAt(0, true); r.turn(0.2);
    r.frameAt(1, true); touchParam(at(0));
    r.frameAt(2, true); r.turn(0.9);
    r.frameAt(2, false);
    expect(Object.values(store.project.clips)).toHaveLength(1);
  });
});

describe('lo que se hace desde una perilla', () => {
  it('«lo último que tocaste» sigue siendo ese efecto después de moverlo', () => {
    const r = rig();
    touchParam(at(0));
    r.swap();
    const id = actions.createAutomationClipFor(useParamTouch.getState().last!);
    expect(store.project.clips[id]!.target).toMatchObject({ slotId: 'reverb', slotIndex: 1 });
  });

  it('el LFO que ya tenía se encuentra desde su hueco nuevo, y no se pone otro', () => {
    const r = rig();
    const id = actions.addLfoFor(at(0));
    r.swap();
    expect(actions.findLfoFor(at(1), store.project)?.id).toBe(id);
    expect(actions.findLfoFor(at(0), store.project)).toBeUndefined();
    expect(actions.addLfoFor(at(1))).toBe(id);
    expect(Object.keys(store.project.lfos)).toHaveLength(1);
  });

  it('mover el efecto a mitad de una grabación no parte la curva', () => {
    const r = rig();
    toggleParamRecordArmed();
    r.frameAt(0, true); touchParam(at(0));
    r.swap();
    r.frameAt(1, true); touchParam(at(1));
    r.frameAt(1, false);
    const clips = Object.values(store.project.clips);
    expect(clips).toHaveLength(1);
    expect(clips[0]!.target).toMatchObject({ slotId: 'reverb', slotIndex: 1 });
  });
});

describe('el camino rápido al motor', () => {
  it('la perilla que gira otro llega al efecto aunque ya no esté en ese hueco', () => {
    rig();
    const turn = (slotId: string) => fastPathMessages({ type: 'setEffectParam', trackIndex: 1, slotIndex: 0, slotId, key: 'size', value: 1 }, store.project);
    expect(turn('reverb')).toMatchObject([{ slotIndex: 0 }]);
    expect(turn('otra')).toMatchObject([{ slotIndex: 1 }]);
    expect(turn('quitada')).toBeNull();
  });

  it('un efecto con un LFO va entero aunque el LFO recuerde otro hueco, en una pista o en un canal', () => {
    rig();
    const { project } = store;
    const channel = createChannel('synth', 0);
    channel.fx = [slot('eco', 'delay'), slot('reverb-c', 'reverb'), null, null];
    project.channels[channel.id] = channel;
    project.channelOrder.push(channel.id);
    for (const slotId of ['reverb', 'reverb-c']) {
      project.lfos[slotId] = { ...createLfo({ kind: 'effect', trackIndex: 5, slotIndex: 7, slotId, param: 'size' }), id: slotId };
    }
    const turn = (cmd: { slotIndex: number } & ({ trackIndex: number } | { channelId: string })) =>
      fastPathMessages({ type: 'trackIndex' in cmd ? 'setEffectParam' : 'setChannelEffectParam', key: 'feedback', value: 0.4, ...cmd } as Command, project);
    for (const s of [...project.mixer[1]!.slots, ...channel.fx]) if (s) s.params['feedback'] = 0.4;
    expect(turn({ trackIndex: 1, slotIndex: 0 })).toBeNull();
    expect(turn({ trackIndex: 1, slotIndex: 1 })).toHaveLength(1);
    expect(turn({ channelId: channel.id, slotIndex: 1 })).toBeNull();
    expect(turn({ channelId: channel.id, slotIndex: 0 })).toHaveLength(1);
  });
});
