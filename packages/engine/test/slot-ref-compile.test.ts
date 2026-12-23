/**
 * El motor sigue al EFECTO y no al hueco (PLG-06): la curva y el LFO se compilan
 * hacia donde el efecto está ahora, y sin él no se compilan.
 */
import { describe, expect, it } from 'vitest';
import { createEmptyProject, createLfo, defaultEffectParams, type EffectSlot, type ParamRef } from '@orbit/core';
import { compileProject } from '../src/compile';

const slot = (id: string, kind: EffectSlot['kind']): EffectSlot => ({ id, kind, enabled: true, mix: 1, params: { ...defaultEffectParams(kind) } });

/** La reverb está en el hueco 5 de la pista 2; el destino recuerda el 0 de la pista 1. */
function rig(target: ParamRef) {
  const project = createEmptyProject('Tema');
  project.channels['voz'] = {
    id: 'voz', name: 'Voz', kind: 'synth', color: 'red', volume: 0.8, pan: 0, mute: false, solo: false, mixerTrack: 1, params: {},
    fx: [null, null, null, null],
  };
  project.channelOrder.push('voz');
  project.mixer[1]!.slots[0] = slot('eq', 'eq');
  project.mixer[2]!.slots[5] = slot('reverb', 'reverb');
  const track = Object.values(project.playlistTracks)[0]!;
  project.clips['curva'] = {
    id: 'curva', kind: 'automation', playlistTrackId: track.id, start: 0, length: 4, muted: false, target,
    points: [{ id: 'p', time: 0, value: 0.5, tension: 0 }],
  };
  project.lfos['lfo'] = { ...createLfo(target), id: 'lfo' };
  const compiled = () => {
    const c = compileProject(project, { mode: 'song' });
    return { automation: c.automation.map((e) => e.target), lfos: c.lfos.map((l) => l.target) };
  };
  return { project, compiled };
}

const reverb: ParamRef = { kind: 'effect', trackIndex: 1, slotIndex: 0, slotId: 'reverb', param: 'size' };

describe('una curva y un LFO de un efecto', () => {
  it('van a donde el efecto está ahora, aunque el número sea viejo', () => {
    const { compiled } = rig(reverb);
    const target = { scope: 'effect', trackIndex: 2, slotIndex: 5, key: 'size' };
    expect(compiled()).toEqual({ automation: [target], lfos: [target] });
  });

  it('también si ahora es un efecto de canal', () => {
    const { project, compiled } = rig(reverb);
    project.channels['voz']!.fx![3] = project.mixer[2]!.slots[5]!;
    project.mixer[2]!.slots[5] = null;
    const target = { scope: 'channelFx', channelIndex: 0, slotIndex: 3, key: 'size' };
    expect(compiled()).toEqual({ automation: [target], lfos: [target] });
  });

  it('sin el efecto, o con él en la entrada, no mueven nada', () => {
    const { project, compiled } = rig(reverb);
    project.mixer[2]!.inputSlots = [project.mixer[2]!.slots[5]!, null, null, null];
    project.mixer[2]!.slots[5] = null;
    expect(compiled()).toEqual({ automation: [], lfos: [] });
    delete project.mixer[2]!.inputSlots;
    expect(compiled()).toEqual({ automation: [], lfos: [] });
  });

  it('dos LFO sobre el mismo parámetro, uno por id y otro por número, son el mismo destino', () => {
    const { project, compiled } = rig(reverb);
    project.lfos['otro'] = { ...createLfo({ kind: 'effect', trackIndex: 2, slotIndex: 5, param: 'size' }), id: 'otro' };
    expect(compiled().lfos).toHaveLength(1);
  });
});
