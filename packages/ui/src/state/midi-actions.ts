/**
 * Grabar con el pie: un pedal o un pad que para la toma o la repite (PRO-08).
 *
 * El mapa de `midi-learn.ts` ata un mando a un VALOR (volumen, corte…). Esto ata un
 * botón a una ACCIÓN: dispara al pisar, no al soltar, y mientras está atado ese pedal o
 * ese pad no hace otra cosa (ni sostiene notas ni las toca). Como allí, la clave es el
 * mando y no el dispositivo: cambiar de puerto USB no lo suelta.
 */

import { create } from 'zustand';
import { midiNoteName, tr } from '@orbit/core';
import { handlesMidiSource, midiSourceLabel, removeMidiMapping, useMidiLearnStore } from './midi-learn';
import { recordAgainFromUi, toggleRecordFromUi } from './record-gesture';

export const MIDI_ACTIONS = ['again', 'record'] as const;
export type MidiActionId = (typeof MIDI_ACTIONS)[number];

const SETTINGS_KEY = 'midiActions';

const RUN: Record<MidiActionId, () => void> = {
  again: recordAgainFromUi,
  record: toggleRecordFromUi,
};

export function midiActionLabel(id: MidiActionId): string {
  return id === 'again' ? tr('Otra vez', 'Again') : tr('Grabar o parar', 'Record or stop');
}

/** El pedal de sostenido llega aparte del resto de controles. */
export const SOURCE_SUSTAIN = 'cc:64';

/** Un pad o una tecla, sin transponer. */
export function noteSource(key: number): string {
  return `note:${key}`;
}

export function actionSourceLabel(source: string): string {
  if (source === SOURCE_SUSTAIN) return tr('Pedal de sostenido', 'Sustain pedal');
  return source.startsWith('note:')
    ? tr(`Nota ${midiNoteName(Number(source.slice(5)))}`, `Note ${midiNoteName(Number(source.slice(5)))}`)
    : midiSourceLabel(source);
}

type Bindings = Partial<Record<MidiActionId, string>>;

/** Lo que se puede fiar de settings.json. */
export function parseMidiActions(raw: unknown): Bindings {
  if (typeof raw !== 'object' || raw === null) return {};
  const out: Bindings = {};
  for (const id of MIDI_ACTIONS) {
    const source = (raw as Record<string, unknown>)[id];
    const number = typeof source === 'string' ? /^(?:cc|note):(\d{1,3})$/.exec(source) : null;
    if (number && Number(number[1]) <= 127 && !Object.values(out).includes(source as string)) out[id] = source as string;
  }
  return out;
}

export const useMidiActions = create<{ bindings: Bindings; learning: MidiActionId | null }>(() => ({
  bindings: {},
  learning: null,
}));

function save(bindings: Bindings): void {
  useMidiActions.setState({ bindings });
  void window.orbit?.settings.set({ [SETTINGS_KEY]: bindings }).catch(() => {
    // Sin puente de escritorio valen para esta sesión.
  });
}

export async function loadMidiActions(): Promise<void> {
  const raw = (await window.orbit?.settings.get().catch(() => null)) as Record<string, unknown> | null | undefined;
  if (raw) useMidiActions.setState({ bindings: parseMidiActions(raw[SETTINGS_KEY]) });
}

/** El siguiente pedal o pad que se pise se queda con la acción. Repetirlo lo cancela. */
export function learnMidiAction(id: MidiActionId): void {
  useMidiActions.setState((s) => ({ learning: s.learning === id ? null : id }));
}

export function stopLearningMidiAction(): void {
  useMidiActions.setState({ learning: null });
}

export function clearMidiAction(id: MidiActionId): void {
  const { [id]: _gone, ...rest } = useMidiActions.getState().bindings;
  save(rest);
}

/** Los que están pisados: un pedal continuo manda su carrera entera y es UNA pisada. */
const down = new Set<string>();

/**
 * Un botón MIDI se pisó o se soltó. `true` si es de una acción: quien llama no hace
 * nada más con el mensaje.
 */
export function onMidiButton(source: string, pressed: boolean): boolean {
  const { bindings, learning } = useMidiActions.getState();
  const id = MIDI_ACTIONS.find((action) => bindings[action] === source);
  // Se está atando un valor: el mando es para eso, y si era de una acción, la deja.
  if (useMidiLearnStore.getState().learning !== null && source.startsWith('cc:')) {
    if (id && pressed) clearMidiAction(id);
    return false;
  }
  const edge = pressed && !down.has(source);
  if (pressed) down.add(source);
  else down.delete(source);
  if (learning) {
    if (!edge) return false;
    if (handlesMidiSource(source)) removeMidiMapping(source);
    const rest = Object.fromEntries(Object.entries(bindings).filter(([, bound]) => bound !== source)) as Bindings;
    save({ ...rest, [learning]: source });
    useMidiActions.setState({ learning: null });
    return true;
  }
  if (!id) return false;
  if (edge) RUN[id]();
  return true;
}
