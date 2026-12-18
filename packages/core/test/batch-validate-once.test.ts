/**
 * Auditoría 2026-12-17 · 01-H8: un lote se validaba entero en la puerta y otra
 * vez cada hijo al despacharlo (y en un lote anidado a profundidad d, cada hoja
 * d+1 veces). Ahora la validación vive solo en la puerta de `applyCommand`.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, createEmptyProject, type Command } from '../src';

/** Una hoja que cuenta cuántas veces se lee su `type` (lo lee cada validación). */
function countingLeaf(tempo: number): { cmd: Command; reads: () => number } {
  let reads = 0;
  const target = { type: 'setTempo', tempo };
  const cmd = new Proxy(target, {
    get(t, key, receiver) {
      if (key === 'type') reads++;
      return Reflect.get(t, key, receiver) as unknown;
    },
  }) as unknown as Command;
  return { cmd, reads: () => reads };
}

function nest(cmd: Command, depth: number): Command {
  let out = cmd;
  for (let i = 0; i < depth; i++) out = { type: 'batch', commands: [out] };
  return out;
}

describe('01-H8: un lote se valida una vez', () => {
  it('la hoja se lee lo mismo a profundidad 1 que a profundidad 6', () => {
    const a = countingLeaf(100);
    applyCommand(createEmptyProject('a'), nest(a.cmd, 1));
    const b = countingLeaf(100);
    applyCommand(createEmptyProject('b'), nest(b.cmd, 6));
    expect(b.reads()).toBe(a.reads());
  });

  it('un hijo malo sigue tumbando el lote entero sin mutar nada', () => {
    const p = createEmptyProject('c');
    const tempo = p.tempo;
    const bad = { type: 'batch', commands: [{ type: 'setTempo', tempo: 99 }, { type: 'nope' }] } as unknown as Command;
    expect(() => applyCommand(p, bad)).toThrow(/Comando inválido/);
    expect(p.tempo).toBe(tempo);
  });

  it('un hijo con valor fuera de rango hace rollback de lo aplicado', () => {
    const p = createEmptyProject('d');
    const tempo = p.tempo;
    expect(() =>
      applyCommand(p, { type: 'batch', commands: [{ type: 'setTempo', tempo: 99 }, { type: 'setSwing', swing: 7 }] }),
    ).toThrow();
    expect(p.tempo).toBe(tempo);
  });
});
