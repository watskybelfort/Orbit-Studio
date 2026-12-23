/** Las pruebas de un grupo del corpus. Cada `corpus-<grupo>.test.ts` llama a esta: así Vitest las reparte. */

import { readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { CORPUS, CORPUS_BASELINE_URL, corpusFingerprint, type CorpusBaseline, type CorpusGroup } from './corpus';
import { expectSameSound } from './expect-same';

/** Son temas enteros con decenas de voces: el más caro tarda 5,5 s con el PC ocupado, y 1,5 s libre. */
const RENDER_TIMEOUT_MS = 60_000;

export const readCorpusBaseline = (): CorpusBaseline => JSON.parse(readFileSync(CORPUS_BASELINE_URL, 'utf8')) as CorpusBaseline;

export function corpusSuite(group: CorpusGroup): void {
  const baseline = readCorpusBaseline();
  describe(`corpus de la v3.24: ${group}`, () => {
    for (const entry of CORPUS.filter((e) => e.group === group)) {
      it(`${entry.name} — ${entry.covers}`, () => {
        expectSameSound(entry.name, entry.covers, baseline.fixtures[entry.name], corpusFingerprint(entry));
      }, RENDER_TIMEOUT_MS);
    }
  });
}
