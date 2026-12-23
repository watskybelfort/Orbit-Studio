/**
 * A un proyecto viejo le faltan los parámetros que se añadieron después. Ese hueco vale el valor de fábrica, y se lee y
 * se escribe como cualquier otro: si `paramRefNorm` dijera «no existe», un LFO sobre él no haría nada (DSP-35).
 */

import { describe, expect, it } from 'vitest';
import {
  EFFECT_PARAMS,
  INSTRUMENT_PARAMS,
  applyCommand,
  completeEffectParams,
  createChannel,
  createEmptyProject,
  newId,
  normalizeParam,
  paramRefCommand,
  paramRefNorm,
  type EffectKind,
  type EffectSlot,
  type InstrumentKind,
  type ParamRef,
  type Project,
} from '../src/index';

const bare = (kind: EffectKind): EffectSlot => ({ id: newId(), kind, enabled: true, mix: 1, params: {} });

/** Un proyecto con un canal y un efecto de cada sitio, todos sin un solo parámetro guardado. */
function oldProject(instrument: InstrumentKind, effect: EffectKind): { project: Project; channelId: string } {
  const project = createEmptyProject();
  const channel = createChannel(instrument, 0, 'Canal');
  channel.params = {};
  channel.fx = [bare(effect), null, null, null];
  applyCommand(project, { type: 'addChannel', channel });
  project.mixer[1]!.slots[0] = bare(effect);
  return { project, channelId: channel.id };
}

describe('un parámetro que falta en el proyecto', () => {
  it('se lee en su valor de fábrica: todos los de todos los efectos, en pista y en canal', () => {
    for (const kind of Object.keys(EFFECT_PARAMS) as EffectKind[]) {
      const { project, channelId } = oldProject('synth', kind);
      for (const spec of EFFECT_PARAMS[kind]) {
        const norm = normalizeParam(spec, spec.default);
        expect(paramRefNorm({ kind: 'effect', trackIndex: 1, slotIndex: 0, param: spec.key }, project), `${kind}.${spec.key}`).toBe(norm);
        expect(paramRefNorm({ kind: 'channelFx', channelId, slotIndex: 0, param: spec.key }, project), `${kind}.${spec.key}`).toBe(norm);
      }
    }
  });

  it('y todos los de todos los instrumentos', () => {
    for (const kind of Object.keys(INSTRUMENT_PARAMS) as InstrumentKind[]) {
      const { project, channelId } = oldProject(kind, 'eq');
      for (const spec of INSTRUMENT_PARAMS[kind]) {
        expect(paramRefNorm({ kind: 'channel', channelId, param: spec.key }, project), `${kind}.${spec.key}`).toBe(normalizeParam(spec, spec.default));
      }
    }
  });

  it('se puede escribir: un mando MIDI o la paleta ya no lo dan por perdido', () => {
    const { project, channelId } = oldProject('synth', 'delay');
    const refs: ParamRef[] = [
      { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'feedback' },
      { kind: 'channelFx', channelId, slotIndex: 0, param: 'feedback' },
      { kind: 'channel', channelId, param: 'cutoff' },
    ];
    for (const ref of refs) {
      applyCommand(project, paramRefCommand(ref, 0.3, project)!);
      expect(paramRefNorm(ref, project)).toBeCloseTo(0.3, 9);
    }
  });

  it('lo que no existe sigue sin existir: otro parámetro, un hueco vacío, un canal borrado', () => {
    const { project, channelId } = oldProject('synth', 'delay');
    const gone: ParamRef[] = [
      { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'inventado' },
      { kind: 'effect', trackIndex: 1, slotIndex: 5, param: 'feedback' },
      { kind: 'channelFx', channelId, slotIndex: 3, param: 'feedback' },
      { kind: 'channel', channelId, param: 'inventado' },
      { kind: 'channel', channelId: 'borrado', param: 'cutoff' },
    ];
    for (const ref of gone) {
      expect(paramRefNorm(ref, project)).toBeNull();
      expect(paramRefCommand(ref, 0.5, project)).toBeNull();
    }
  });

  it('completar no pisa lo guardado, y un efecto de una versión más nueva no rompe', () => {
    expect(completeEffectParams('delay', { feedback: 0.9 })).toMatchObject({ feedback: 0.9, time: 4 });
    expect(completeEffectParams('del-futuro' as EffectKind, { x: 1 })).toEqual({ x: 1 });
  });
});
