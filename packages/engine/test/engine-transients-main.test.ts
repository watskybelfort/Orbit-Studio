/**
 * Los ataques del time-stretch se calculan en el hilo de la UI (`engine.ts`) y
 * viajan hechos en `loadSample.transients`: si no vienen, el kernel los mide al
 * recibir el mensaje y eso son ~9 ms de un tema de 3 min en el hilo de audio.
 *
 * `engine.ts` necesita un AudioContext real para decodificar, así que la regla
 * se comprueba sobre su código fuente (el mismo criterio que los tests de
 * cableado de la UI), y el cálculo en sí con la función de verdad.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stretchTransients } from '../src/render/stretch';

const source = readFileSync(new URL('../src/engine.ts', import.meta.url), 'utf8');

describe('loadSample: ataques calculados fuera del hilo de audio', () => {
  it('engine.ts calcula stretchTransients y los manda (transferidos) en loadSample', () => {
    expect(source).toMatch(/import \{ stretchTransients \} from '\.\/render\/stretch'/);
    const send = source.slice(source.indexOf("type: 'loadSample'") - 200, source.indexOf("type: 'loadSample'") + 200);
    expect(send).toMatch(/stretchTransients\(left, right, decoded\.sampleRate\)/);
    expect(send).toMatch(/sampleRate: decoded\.sampleRate, transients \}/);
    expect(send).toMatch(/transients\.buffer\]/);
  });

  it('el cálculo da un Float64Array (transferible) con los ataques de un loop', () => {
    const sr = 44100;
    const n = 2 * sr;
    const left = new Float32Array(n);
    for (let hit = 0; hit < 4; hit++) {
      const at = hit * (sr / 2);
      for (let i = 0; i < 2000; i++) left[at + i] = 0.8 * Math.exp(-i / 300) * Math.sin(i * 0.05);
    }
    const t = stretchTransients(left, left, sr);
    expect(t).toBeInstanceOf(Float64Array);
    expect(t.length).toBeGreaterThanOrEqual(3);
  });
});
