/**
 * La tabla de tools de `docs/CLAUDE-INTEGRATION.md` es la lista de verdad
 * (auditoría 2026-12-17, puente, hallazgo 22): anunciaba 36 tools cuando había
 * 39 y le faltaban `move_effect`, `use_take` y `tune_to_song`. Como hace
 * `tools/eslint/package-graph.test.ts` con el grafo, esto falla si la tabla o
 * el número del título dejan de coincidir con `TOOLS`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { TOOLS } from '../src/tools';

const doc = readFileSync(fileURLToPath(new URL('../../../docs/CLAUDE-INTEGRATION.md', import.meta.url)), 'utf8')
  .replace(/\r\n?/g, '\n');
const section = doc.slice(doc.indexOf('## Herramientas MCP'), doc.indexOf('\n## ', doc.indexOf('## Herramientas MCP') + 1));

it('la tabla de la documentación nombra exactamente las tools que existen', () => {
  const documented = new Set<string>();
  for (const line of section.split('\n')) {
    if (!line.startsWith('| `')) continue;
    const firstCell = line.split('|')[1] ?? '';
    for (const m of firstCell.matchAll(/`([a-z_]+)`/g)) documented.add(m[1]!);
  }
  const real = TOOLS.map((t) => t.name);
  expect([...documented].sort()).toEqual([...real].sort());
});

it('el título dice cuántas hay', () => {
  const m = /## Herramientas MCP \((\d+),/.exec(section);
  expect(Number(m?.[1])).toBe(TOOLS.length);
});
