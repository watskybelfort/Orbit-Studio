import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * N-06 (crítico ronda 2): el análisis de un audio importado recibe el tempo del
 * proyecto para elegir la octava (70 o 140 de la MISMA rejilla). El motor ya lo
 * prueba con el beat real (`engine/test/analysis-beat-kit-v1.test.ts`); aquí se
 * fija que el dato llega, por los dos caminos (worker y sin worker), leyendo el
 * código de verdad en vez de montar un Worker.
 */
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('el tempo del proyecto llega al análisis del audio importado', () => {
  const analysis = read('../src/state/audio-analysis.ts');
  const worker = read('../src/state/analysis-worker.ts');

  it('la importación mide con el tempo del proyecto', () => {
    expect(analysis).toMatch(/runAnalysis\(mono, sampleRate, projectTempo\(\)\)/);
    expect(analysis).toMatch(/store\.project\.tempo/);
  });

  it('sin worker y con worker se pasa igual', () => {
    expect(analysis.match(/analyzeAudio\(mono, sampleRate, \{ contextBpm \}\)/g)).toHaveLength(2);
    expect(analysis).toMatch(/\{ mono, sampleRate, contextBpm \} satisfies AnalysisWorkerRequest/);
    expect(worker).toMatch(/contextBpm: e\.data\.contextBpm/);
  });
});
