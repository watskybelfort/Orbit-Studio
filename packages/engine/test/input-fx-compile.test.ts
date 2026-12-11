/**
 * Efectos de entrada (v3.20) en el COMPILADOR y en el recuento de samples.
 *
 * - `inputSlots` viaja por pista solo si hay alguno (una pista sin entrada
 *   compila exactamente igual que antes) y `midiSource` se resuelve a índice.
 * - Las tomas impresas (`project.printedTakes`) cuentan como referencia de sus
 *   DOS samples: la que no suena tiene que seguir cargada, volver a ella es un
 *   clic (`usePrintedTake`).
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  defaultEffectParams,
  newId,
  type EffectSlot,
  type Project,
} from '@orbit/core';
import { compileProject, countSampleRefs, sampleIsUsed, sampleKeepSet } from '../src/compile';

function autotune(extra: Partial<EffectSlot> = {}): EffectSlot {
  return {
    id: newId(),
    kind: 'autotune',
    enabled: true,
    mix: 1,
    params: { ...defaultEffectParams('autotune'), midi: 1 },
    ...extra,
  };
}

const song = (p: Project) => compileProject(p, { mode: 'song' });

describe('compilar los efectos de entrada', () => {
  it('una pista sin entrada no lleva el campo', () => {
    const compiled = song(createEmptyProject('Nada'));
    for (const t of compiled.mixer) expect('inputSlots' in t).toBe(false);
  });

  it('pasa inputSlots por pista, con sus huecos, y resuelve midiSource a índice', () => {
    const project = createEmptyProject('Entrada');
    const ch = createChannel('synth', 0, 'Guía');
    applyCommand(project, { type: 'addChannel', channel: ch });
    const slot = autotune({ midiSource: ch.id });
    applyCommand(project, { type: 'setInputEffect', trackIndex: 3, slotIndex: 2, slot });
    const compiled = song(project);
    const input = compiled.mixer[3]!.inputSlots!;
    expect(input.length).toBe(project.mixer[3]!.inputSlots!.length);
    expect(input[0]).toBeNull();
    expect(input[2]!.id).toBe(slot.id);
    expect(input[2]!.kind).toBe('autotune');
    expect(input[2]!.midiSource).toBe(project.channelOrder.indexOf(ch.id));
    // Una copia: el kernel no puede quedarse con los params del modelo.
    expect(input[2]!.params).not.toBe(project.mixer[3]!.inputSlots![2]!.params);
    // Los inserts no se enteran.
    expect(compiled.mixer[3]!.slots.every((s) => s === null)).toBe(true);
  });

  it('un midiSource cuyo canal ya no existe no viaja (también en inserts)', () => {
    const project = createEmptyProject('Huérfano');
    applyCommand(project, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: autotune({ midiSource: 'no-existe' }) });
    applyCommand(project, { type: 'setEffect', trackIndex: 1, slotIndex: 0, slot: autotune({ midiSource: 'no-existe' }) });
    const compiled = song(project);
    expect('midiSource' in compiled.mixer[1]!.inputSlots![0]!).toBe(false);
    expect('midiSource' in compiled.mixer[1]!.slots[0]!).toBe(false);
  });

  it('una entrada toda vacía no viaja', () => {
    const project = createEmptyProject('Vacía');
    project.mixer[1]!.inputSlots = [null, null, null, null];
    expect('inputSlots' in song(project).mixer[1]!).toBe(false);
  });
});

describe('recuento de samples con tomas impresas', () => {
  function withTake(): Project {
    const project = createEmptyProject('Toma');
    const clipId = newId();
    project.printedTakes = {
      [clipId]: { clipId, rawSampleId: 'cruda', printedSampleId: 'impresa', chain: [] },
    };
    return project;
  }

  it('cuenta la cruda y la impresa', () => {
    const counts = countSampleRefs(withTake());
    expect(counts.get('cruda')).toMatchObject({ printedTakes: 1, audioClips: 0, registered: false });
    expect(counts.get('impresa')).toMatchObject({ printedTakes: 1, audioClips: 0, registered: false });
  });

  it('una toma impresa basta para que el sample se quede (aunque no esté registrado)', () => {
    const counts = countSampleRefs(withTake());
    expect(sampleIsUsed(counts.get('cruda')!, false)).toBe(true);
    expect(sampleIsUsed(counts.get('impresa')!, false)).toBe(true);
    const keep = sampleKeepSet(withTake(), { keepRegistered: false });
    expect(keep).toContain('cruda');
    expect(keep).toContain('impresa');
  });

  it('sin tomas impresas el contador queda a cero', () => {
    const project = createEmptyProject('Sin tomas');
    for (const c of countSampleRefs(project).values()) expect(c.printedTakes).toBe(0);
  });
});
