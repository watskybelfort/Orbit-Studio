/**
 * El LED de actividad MIDI de Ajustes, en aritmética pura.
 *
 * Antes un `setInterval` de 150 ms repintaba la sección MIDI ENTERA (más de
 * 600 líneas, con la calibración de latencia) solo para poder apagar el LED,
 * estuviera encendido o no (auditoría 04-H15). Ahora el LED es su propio
 * componente y solo programa UN temporizador mientras está encendido: hasta el
 * instante exacto en que tiene que apagarse.
 */

/** Cuánto se queda encendido el LED tras el último mensaje. */
export const MIDI_ACTIVITY_MS = 250;

/** ¿Está encendido ahora? */
export function midiLedOn(lastMessageAt: number, now: number): boolean {
  return lastMessageAt > 0 && now - lastMessageAt < MIDI_ACTIVITY_MS;
}

/** Milisegundos hasta que se apague, o null si ya está apagado (no hace falta temporizador). */
export function midiLedOffIn(lastMessageAt: number, now: number): number | null {
  if (!midiLedOn(lastMessageAt, now)) return null;
  return Math.max(0, MIDI_ACTIVITY_MS - (now - lastMessageAt));
}
