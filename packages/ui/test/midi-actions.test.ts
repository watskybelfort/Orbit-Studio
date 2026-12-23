/** El pedal y el pad que graban (PRO-08). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.stubGlobal('window', {});
const gesture = vi.hoisted(() => ({ recordAgainFromUi: vi.fn(), toggleRecordFromUi: vi.fn() }));
vi.mock('../src/state/record-gesture', () => gesture);

const { learnMidiAction, onMidiButton, parseMidiActions, useMidiActions } = await import('../src/state/midi-actions');
const { useMidiLearnStore } = await import('../src/state/midi-learn');

describe('acciones con pedal o pad', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onMidiButton('cc:64', false);
    useMidiActions.setState({ bindings: {}, learning: null });
    useMidiLearnStore.setState({ mappings: {}, learning: null });
  });

  it('el pedal se ata pisándolo, sin disparar, y luego dispara una vez por pisada', () => {
    learnMidiAction('again');
    expect(onMidiButton('cc:64', true)).toBe(true);
    expect(gesture.recordAgainFromUi).not.toHaveBeenCalled();
    expect(useMidiActions.getState()).toMatchObject({ bindings: { again: 'cc:64' }, learning: null });
    onMidiButton('cc:64', false);
    // Un pedal continuo manda su carrera entera: es una sola pisada.
    for (let i = 0; i < 5; i++) expect(onMidiButton('cc:64', true)).toBe(true);
    expect(gesture.recordAgainFromUi).toHaveBeenCalledTimes(1);
    onMidiButton('cc:64', false);
    onMidiButton('cc:64', true);
    expect(gesture.recordAgainFromUi).toHaveBeenCalledTimes(2);
  });

  it('un pad sin acción sigue sonando; con ella, no', () => {
    expect(onMidiButton('note:36', true)).toBe(false);
    onMidiButton('note:36', false);
    learnMidiAction('record');
    onMidiButton('note:36', true);
    onMidiButton('note:36', false);
    expect(onMidiButton('note:36', true)).toBe(true);
    expect(gesture.toggleRecordFromUi).toHaveBeenCalledOnce();
    expect(onMidiButton('note:37', true)).toBe(false);
  });

  it('un mando hace una sola cosa: la última que se le puso', () => {
    useMidiActions.setState({ bindings: { again: 'cc:20' } });
    learnMidiAction('record');
    onMidiButton('cc:20', true);
    expect(useMidiActions.getState().bindings).toEqual({ record: 'cc:20' });
    onMidiButton('cc:20', false);
    // Al atarlo a un valor, deja la acción y el mensaje sigue su camino.
    useMidiLearnStore.setState({ learning: { kind: 'transport', param: 'tempo' } });
    expect(onMidiButton('cc:20', true)).toBe(false);
    expect(useMidiActions.getState().bindings).toEqual({});
  });

  it('lo guardado roto se descarta', () => {
    expect(parseMidiActions({ again: 'cc:64', record: 'note:128', otra: 'cc:1' })).toEqual({ again: 'cc:64' });
    expect(parseMidiActions({ again: 'cc:64', record: 'cc:64' })).toEqual({ again: 'cc:64' });
    expect(parseMidiActions('x')).toEqual({});
  });
});
