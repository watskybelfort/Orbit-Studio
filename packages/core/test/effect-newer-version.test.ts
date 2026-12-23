/**
 * Un efecto de una versión más nueva (DSP-29).
 *
 * La v3.24 se quedaba en blanco entera con uno: leía `EFFECT_PARAMS[kind].length`
 * de un tipo que no estaba en la tabla. Aquí se vigila la parte del núcleo: el
 * proyecto lo guarda tal cual, tiene nombre, no tiene perillas y se puede apagar
 * y quitar como cualquier otro.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  describeParamRef,
  effectLabel,
  effectSpecs,
  isAutomatableParamRef,
  isKnownEffect,
  paramRefNorm,
  paramRefValue,
  paramSpecOf,
  parseProject,
  serializeProject,
  EFFECT_LABELS,
  EFFECT_PARAMS,
  type EffectKind,
  type EffectSlot,
  type ParamRef,
  type Project,
} from '../src/index';

const FUTURE = 'multibanda-2028';

const slot = (id: string): EffectSlot => ({
  id,
  kind: FUTURE as EffectKind,
  enabled: true,
  mix: 0.7,
  params: { cruce: 180, techo: -2 },
});

/** Una Orbit más nueva dejó el mismo efecto en las tres cadenas. */
function fromTheFuture(): Project {
  const project = createEmptyProject('Mañana');
  const channel = createChannel('synth', 0, 'Acordes');
  applyCommand(project, { type: 'addChannel', channel });
  applyCommand(project, { type: 'setEffect', trackIndex: 2, slotIndex: 1, slot: slot('ins') });
  applyCommand(project, { type: 'setInputEffect', trackIndex: 2, slotIndex: 0, slot: slot('ent') });
  applyCommand(project, { type: 'setChannelEffect', channelId: channel.id, slotIndex: 3, slot: slot('can') });
  return project;
}

describe('un efecto que esta versión no conoce', () => {
  it('se guarda y se abre sin perder nada', () => {
    const project = fromTheFuture();
    const back = parseProject(serializeProject(project));
    const channelId = back.channelOrder[back.channelOrder.length - 1]!;
    expect(back.mixer[2]!.slots[1]).toEqual(slot('ins'));
    expect(back.mixer[2]!.inputSlots![0]).toEqual(slot('ent'));
    expect(back.channels[channelId]!.fx![3]).toEqual(slot('can'));
  });

  it('tiene nombre, no tiene perillas y se sabe que es desconocido', () => {
    expect(isKnownEffect(FUTURE)).toBe(false);
    expect(effectSpecs(FUTURE)).toEqual([]);
    expect(effectLabel(FUTURE)).toBe('Efecto de una versión más nueva');
  });

  it('los de esta versión siguen con su nombre y sus perillas', () => {
    for (const kind of Object.keys(EFFECT_PARAMS) as EffectKind[]) {
      expect(isKnownEffect(kind)).toBe(true);
      expect(effectSpecs(kind)).toBe(EFFECT_PARAMS[kind]);
      expect(effectLabel(kind)).toBe(EFFECT_LABELS[kind]);
    }
  });

  it('un nombre heredado de cualquier objeto tampoco es un efecto', () => {
    for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(isKnownEffect(kind)).toBe(false);
      expect(effectSpecs(kind)).toEqual([]);
      expect(effectLabel(kind)).toBe('Efecto de una versión más nueva');
    }
  });

  it('una automatización que apunta a él se nombra y se calcula sin romper', () => {
    const project = fromTheFuture();
    const channelId = project.channelOrder[project.channelOrder.length - 1]!;
    const refs: ParamRef[] = [
      { kind: 'effect', trackIndex: 2, slotIndex: 1, param: 'cruce' },
      { kind: 'channelFx', channelId, slotIndex: 3, param: 'cruce' },
    ];
    for (const ref of refs) {
      expect(paramSpecOf(ref, project)).toBeUndefined();
      expect(describeParamRef(ref, project)).toContain('Efecto de una versión más nueva · cruce');
      expect(Number.isFinite(paramRefValue(0.5, ref, project))).toBe(true);
      expect(Number.isFinite(paramRefNorm(ref, project) ?? 0)).toBe(true);
      expect(typeof isAutomatableParamRef(ref, project)).toBe('boolean');
    }
  });

  it('se apaga y se quita con los comandos de siempre, en las tres cadenas', () => {
    const project = fromTheFuture();
    const channelId = project.channelOrder[project.channelOrder.length - 1]!;
    applyCommand(project, { type: 'patchEffect', trackIndex: 2, slotIndex: 1, patch: { enabled: false } });
    applyCommand(project, { type: 'patchInputEffect', trackIndex: 2, slotIndex: 0, patch: { enabled: false } });
    applyCommand(project, { type: 'patchChannelEffect', channelId, slotIndex: 3, patch: { enabled: false } });
    expect(project.mixer[2]!.slots[1]).toEqual({ ...slot('ins'), enabled: false });
    expect(project.mixer[2]!.inputSlots![0]!.enabled).toBe(false);
    expect(project.channels[channelId]!.fx![3]!.enabled).toBe(false);
    applyCommand(project, { type: 'setEffect', trackIndex: 2, slotIndex: 1, slot: null });
    applyCommand(project, { type: 'setInputEffect', trackIndex: 2, slotIndex: 0, slot: null });
    applyCommand(project, { type: 'setChannelEffect', channelId, slotIndex: 3, slot: null });
    expect(JSON.stringify(project)).not.toContain(FUTURE);
  });
});
