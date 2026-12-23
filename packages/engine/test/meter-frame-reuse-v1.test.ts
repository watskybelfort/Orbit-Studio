/**
 * El cuadro de medidores sale del hilo de audio 23 veces por segundo. Con el osciloscopio abierto, el panel del Autotune a
 * la vista o una toma en marcha, cada uno reservaba sus arrays (PLG-35): 192 KB/s el osciloscopio y 770 KB/s grabar con
 * efectos de entrada. Ahora son siempre los mismos: el puerto copia lo que se le pasa en el momento de mandarlo.
 */

import { applyCommand, createChannel, createEmptyProject, defaultEffectParams, newId, type EffectSlot } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compile';
import { KernelCore, MAX_BLOCK } from '../src/kernel-core';
import { METER_INTERVAL_BLOCKS, type MeterFrame } from '../src/protocol';
import { countAllocations } from './count-allocations';

const SR = 48000;

/** Una sesión con todo lo que puede ir en el cuadro: osciloscopio, dos micros con Autotune, su medidor y la pista grabándose. */
function session(): KernelCore {
  const project = createEmptyProject('Cuadro');
  const tune: EffectSlot = { id: newId(), kind: 'autotune', enabled: true, mix: 1, params: defaultEffectParams('autotune') };
  applyCommand(project, { type: 'setInputEffect', trackIndex: 1, slotIndex: 0, slot: tune });
  applyCommand(project, { type: 'addChannel', channel: createChannel('synth', 0, 'Teclas') });
  const core = new KernelCore(SR);
  core.handleMessage({ type: 'snapshot', project: compileProject(project, { mode: 'song' }) });
  core.handleMessage({
    type: 'setInputRoutes',
    routes: [0, 1].map((srcL) => ({ srcL, srcR: -1, mixerTrack: 1, gain: 1, monitor: true })),
  });
  core.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: 1, gain: 1 });
  core.handleMessage({ type: 'setInputCapture', enabled: true, routes: [0, 1] });
  core.handleMessage({ type: 'setTrackCapture', trackIndex: 1, enabled: true });
  core.handleMessage({ type: 'setScope', enabled: true, trackIndex: 1 });
  core.handleMessage({ type: 'watchTune', slotId: tune.id });
  for (const key of [60, 64, 67]) core.handleMessage({ type: 'previewNote', on: true, channelIndex: 0, key });
  return core;
}

const outL = new Float32Array(MAX_BLOCK);
const outR = new Float32Array(MAX_BLOCK);
const mics = [new Float32Array(MAX_BLOCK), new Float32Array(MAX_BLOCK)];
/** Lo que el worklet hace entre dos cuadros: dieciséis bloques, con dos voces distintas en los micros. */
function run(core: KernelCore, frame: number, blocks = METER_INTERVAL_BLOCKS): void {
  for (let b = 0; b < blocks; b++) {
    const at = (frame * METER_INTERVAL_BLOCKS + b) * MAX_BLOCK;
    for (let i = 0; i < MAX_BLOCK; i++) {
      const t = (at + i) / SR;
      mics[0]![i] = 0.3 * Math.sin(2 * Math.PI * 226 * t) + 0.1 * Math.sin(2 * Math.PI * 452 * t);
      mics[1]![i] = 0.2 * Math.sin(2 * Math.PI * 171 * t);
    }
    core.process(outL, outR, MAX_BLOCK, mics);
  }
}

describe('el cuadro de medidores del worklet (`reuse`)', () => {
  it('no reserva ni un array, con todo encendido', () => {
    const core = session();
    let frame = 0;
    let last: MeterFrame | undefined;
    // El Autotune da 16, 17 o 18 puntos por cuadro: el primer segundo hace un array de cada tamaño.
    for (; frame < 24; frame++) {
      run(core, frame);
      last = core.meterFrame(0, true);
    }
    // Está todo: si un día dejara de salir, esta prueba no mediría nada.
    expect(last).toMatchObject({ inputPeaks: { length: 2 }, notes: { length: 3 }, scope: { length: 2048 }, master: { length: 2048 }, captureL: { length: 2048 } });
    expect(last!.inputCaptures).toHaveLength(2);
    expect(last!.inputCaptures![1]!.printedR).toHaveLength(2048);
    expect(last!.tune!.length).toBeGreaterThan(40);

    const made = countAllocations(() => {
      for (const end = frame + 24; frame < end; frame++) {
        run(core, frame);
        core.meterFrame(0, true);
      }
    });
    expect(made).toEqual({ typed: 0, collections: 0, views: 0 });
    core.dispose();
  });

  it('manda lo mismo que uno que hace sus copias', () => {
    const reusing = session();
    const copying = session();
    for (let frame = 0; frame < 12; frame++) {
      // Un primer cuadro a medias y una nota que se suelta: cambian los tamaños.
      const blocks = frame === 0 ? 5 : METER_INTERVAL_BLOCKS;
      for (const core of [reusing, copying]) {
        if (frame === 6) core.handleMessage({ type: 'previewNote', on: false, channelIndex: 0, key: 64 });
        run(core, frame, blocks);
      }
      // `structuredClone` es lo que hace el puerto.
      const sent = structuredClone(reusing.meterFrame(0, true));
      expect(sent).toEqual(copying.meterFrame(0));
    }
    reusing.dispose();
    copying.dispose();
  });
});
