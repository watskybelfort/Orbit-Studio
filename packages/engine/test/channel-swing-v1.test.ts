/** Swing por canal, en porcentaje de MPC (PRO-23): dónde cae de verdad el segundo 1/16 del par. */

import { describe, expect, it } from 'vitest';
import { channelSwingCommand, createChannel, mpcToSwing, ProjectStore, swingToMpc, type Id } from '@orbit/core';
import { compileProject, renderProject } from '../src';

function beat(): { store: ProjectStore; hat: Id; kick: Id } {
  const store = new ProjectStore();
  const patternId = store.project.patternOrder[0]!;
  const [hat, kick] = [createChannel('drums', 0, 'Hat'), createChannel('drums', 1, 'Kick')];
  for (const channel of [hat, kick]) {
    store.dispatch({ type: 'addChannel', channel });
    store.dispatch({
      type: 'addNotes',
      patternId,
      channelId: channel.id,
      notes: [0, 1, 2, 3].map((i) => ({ id: `${channel.id}-${i}`, start: i * 0.25, duration: 0.2, key: 36, velocity: 0.9, pan: 0, slide: false })),
    });
  }
  return { store, hat: hat.id, kick: kick.id };
}

/** Dónde cae la segunda del primer par, en % del par. */
function pair(store: ProjectStore, channelId: Id): number {
  const index = store.project.channelOrder.indexOf(channelId);
  const starts = compileProject(store.project, { mode: 'pattern', patternId: store.project.patternOrder[0]! })
    .events.filter((e) => e.channelIndex === index)
    .map((e) => e.start)
    .sort((a, b) => a - b);
  return ((starts[1]! - starts[0]!) / 0.5) * 100;
}

describe('swing por canal', () => {
  it('58 % pone el segundo 1/16 al 58 % del par', () => {
    const { store, hat } = beat();
    for (const percent of [54, 58, 62, 66]) {
      store.dispatch({ type: 'setSwing', swing: mpcToSwing(percent) });
      expect(pair(store, hat)).toBeCloseTo(percent, 6);
      expect(swingToMpc(store.project.swing)).toBeCloseTo(percent, 9);
    }
  });

  it('hats con swing y bombo recto; al soltarlo, vuelve al del tema', () => {
    const { store, hat, kick } = beat();
    store.dispatch({ type: 'setSwing', swing: mpcToSwing(62) });
    store.dispatch(channelSwingCommand(kick, 0));
    expect(pair(store, kick)).toBeCloseTo(50, 9);
    expect(pair(store, hat)).toBeCloseTo(62, 6);
    store.dispatch(channelSwingCommand(hat, mpcToSwing(54)));
    expect(pair(store, hat)).toBeCloseTo(54, 6);
    store.dispatch(channelSwingCommand(kick, null));
    expect(Object.keys(store.project.channels[kick]!.params)).not.toContain('channelSwing');
    expect(pair(store, kick)).toBeCloseTo(62, 6);
    store.undo();
    expect(pair(store, kick)).toBeCloseTo(50, 9);
  });

  it('en el audio, el golpe suena donde dice', () => {
    const { store, hat, kick } = beat();
    store.dispatch(channelSwingCommand(kick, mpcToSwing(58)));
    store.dispatch({ type: 'patchChannel', channelId: hat, patch: { mute: true } });
    const render = (swing: number | null) => {
      store.dispatch(channelSwingCommand(kick, swing));
      return renderProject(compileProject(store.project, { mode: 'pattern', patternId: store.project.patternOrder[0]! }), { sampleRate: 48000 }).left;
    };
    // Dos versiones suenan igual hasta el primer segundo golpe que solo una tiene ahí.
    const parts = (a: Float32Array, b: Float32Array) => a.findIndex((v, i) => Math.abs(v - b[i]!) > 1e-4);
    const pairLength = (60 / store.project.tempo) * 0.5 * 48000;
    const swung = render(mpcToSwing(58));
    expect(Math.abs(parts(render(0), swung) / pairLength - 0.5)).toBeLessThan(0.005);
    expect(Math.abs(parts(swung, render(mpcToSwing(66))) / pairLength - 0.58)).toBeLessThan(0.005);
  });
});
