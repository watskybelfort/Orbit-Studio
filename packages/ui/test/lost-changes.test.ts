/** El aviso de un cambio propio que la sala descartó (cuándo salta: `packages/collab/test/lost-batch.test.ts`). */

import { expect, it } from 'vitest';
import type { Command } from '@orbit/core';
import { lostNotice } from '../src/collab/lost-changes';
import { readSource } from './read-source';

const batch = (label: string): Command => ({ type: 'batch', label, commands: [] });

it('nombra lo que se perdió, y con varios no se alarga', () => {
  expect(lostNotice([batch('Componer')])).toMatch(/^«Componer» no se ha quedado: otra persona/);
  expect(lostNotice([batch('A'), batch('A')])).toMatch(/^«A» no se ha quedado/);
  expect(lostNotice(['A', 'B', 'C', 'D'].map(batch))).toMatch(/^4 cambios tuyos no se han quedado \(«A», «B», «C»…\)/);
  // Sin nombre de lote, el que le pone el historial.
  expect(lostNotice([{ type: 'setTempo', tempo: 120 }])).not.toContain('undefined');
});

it('la sala lo enseña como aviso que no caduca solo', () => {
  expect(readSource('collab/collab-state.ts')).toMatch(/onLost: \(commands\) => \{[^}]*lostNotice\(commands\), kind: 'warning', sticky: true/);
});
