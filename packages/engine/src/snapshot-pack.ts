/**
 * El proyecto compilado, empaquetado para cruzar al hilo de audio.
 *
 * `postMessage` serializa en el hilo de la UI, pero DESERIALIZA en el que
 * recibe: con `CompiledProject.events` como lista de objetos, cada edición con
 * el tema sonando obligaba al hilo de audio a crear un objeto por nota antes
 * del siguiente bloque. Medido (`bench/snapshot-bench.ts`): 1,2 ms con 1 400
 * notas y 3,6 ms con 4 300, cuando un bloque de 128 muestras a 48 kHz tiene
 * 2,67 ms para todo. Es decir: en un tema con cuerpo, mover una nota mientras
 * sonaba se comía el margen entero del bloque.
 *
 * Empaquetado, las notas son UN `Float64Array` cuyo buffer se TRANSFIERE (no se
 * copia ni se deserializa), y las curvas de automatización también. Los
 * números son los mismos doubles: el sonido no cambia un bit.
 */

import type { CompiledNoteEvent, CompiledProject } from './protocol';

/** Doubles por nota en `CompiledProject.packedEvents`. */
export const EVENT_STRIDE = 7;
export const EV_START = 0;
export const EV_DURATION = 1;
export const EV_KEY = 2;
export const EV_VELOCITY = 3;
export const EV_PAN = 4;
/** 1 = nota slide. */
export const EV_SLIDE = 5;
export const EV_CHANNEL = 6;

/** Las notas (ya ordenadas por inicio) en un solo buffer de doubles. */
export function packEvents(events: readonly CompiledNoteEvent[]): Float64Array<ArrayBuffer> {
  const out = new Float64Array(events.length * EVENT_STRIDE);
  for (let i = 0, o = 0; i < events.length; i++, o += EVENT_STRIDE) {
    const ev = events[i]!;
    out[o + EV_START] = ev.start;
    out[o + EV_DURATION] = ev.duration;
    out[o + EV_KEY] = ev.key;
    out[o + EV_VELOCITY] = ev.velocity;
    out[o + EV_PAN] = ev.pan;
    out[o + EV_SLIDE] = ev.slide ? 1 : 0;
    out[o + EV_CHANNEL] = ev.channelIndex;
  }
  return out;
}

/**
 * Copia de `compiled` lista para `postMessage(msg, transfer)`. No toca el
 * original: quien lo compiló puede seguir leyendo sus `events`.
 */
export function packForKernel(compiled: CompiledProject): {
  project: CompiledProject;
  transfer: Transferable[];
} {
  const packedEvents = packEvents(compiled.events);
  const transfer: Transferable[] = [packedEvents.buffer];
  const automation = compiled.automation.map((a) => {
    const values = Float64Array.from(a.values);
    transfer.push(values.buffer);
    if (a.jumps === undefined) return { ...a, values };
    const jumps = Float64Array.from(a.jumps);
    transfer.push(jumps.buffer);
    return { ...a, values, jumps };
  });
  return { project: { ...compiled, events: [], packedEvents, automation }, transfer };
}
