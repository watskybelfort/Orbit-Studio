/**
 * El corpus de la v3.24 (ver `corpus.ts` y `docs/GOLDEN.md`). Este archivo lleva además lo que vale para todos los
 * grupos: que los archivos son los de entonces y que nada quedó sin línea base.
 */

import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CORPUS, corpusFiles } from './corpus';
import { corpusSuite, readCorpusBaseline } from './corpus-suite';
import { BASELINE_FORMAT_VERSION } from './run';

describe('corpus de la v3.24: los archivos', () => {
  const baseline = readCorpusBaseline();

  it('siguen siendo los que guardó la v3.24: no se editan ni se regeneran', () => {
    expect(corpusFiles()).toEqual(baseline.files);
  });

  it('hay una línea base por proyecto, y ninguna sobra', () => {
    expect(baseline.formatVersion).toBe(BASELINE_FORMAT_VERSION);
    expect(Object.keys(baseline.fixtures).sort()).toEqual(CORPUS.map((e) => e.name).sort());
  });

  it('cada archivo guardado se usa, y cada grupo tiene su prueba', () => {
    const used = new Set(CORPUS.map((e) => `${e.file}.orbit`));
    expect(Object.keys(baseline.files).filter((f) => f.endsWith('.orbit') && !used.has(f))).toEqual([]);
    const tested = readdirSync(new URL('./', import.meta.url)).flatMap((f) => /^corpus-(.+)\.test\.ts$/.exec(f)?.[1] ?? []);
    expect([...new Set<string>(CORPUS.map((e) => e.group))].sort()).toEqual(tested.sort());
  });
});

corpusSuite('plantillas');
