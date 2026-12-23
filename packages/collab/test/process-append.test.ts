/**
 * Auditoría 2026-12-17 · 01-H12: cada update remoto copiaba el conjunto de
 * aplicadas y el log entero. El caso normal (solo se añade al final) va ahora
 * por el delta del evento; lo demás sigue por la pasada completa.
 */

import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createEmptyProject, parseProject, ProjectStore, serializeProject } from '@orbit/core';
import { CommandLogBinding } from '../src/command-log';

function pair() {
  const json = serializeProject(createEmptyProject('X'));
  const sA = new ProjectStore(parseProject(json));
  const sB = new ProjectStore(parseProject(json));
  const dA = new Y.Doc();
  const dB = new Y.Doc();
  let hold = false;
  const queued: Uint8Array[] = [];
  dA.on('update', (u: Uint8Array, o: unknown) => {
    if (o === 'n') return;
    if (hold) queued.push(u);
    else Y.applyUpdate(dB, u, 'n');
  });
  dB.on('update', (u: Uint8Array, o: unknown) => {
    if (o !== 'n') Y.applyUpdate(dA, u, 'n');
  });
  const bA = new CommandLogBinding(sA, dA, { name: 'A', color: '#000' }, { isHost: () => true });
  const bB = new CommandLogBinding(sB, dB, { name: 'B', color: '#000' }, { isHost: () => false });
  bA.start();
  bB.start();
  return {
    sA, sB, bB,
    hold: () => { hold = true; },
    release: () => { hold = false; for (const u of queued.splice(0)) Y.applyUpdate(dB, u, 'n'); },
  };
}

describe('01-H12: el caso normal no recorre el log entero', () => {
  it('añadir al final no pasa por la pasada completa, y converge', () => {
    const c = pair();
    for (let i = 0; i < 50; i++) c.sA.dispatch({ type: 'setTempo', tempo: 80 + i });
    const full = vi.spyOn(c.bB as unknown as { process: () => void }, 'process');
    for (let i = 0; i < 50; i++) c.sA.dispatch({ type: 'setSwing', swing: (i + 1) / 100 });
    expect(full).not.toHaveBeenCalled();
    expect(c.sB.history.length).toBe(100);
    expect(serializeProject(c.sB.project)).toBe(serializeProject(c.sA.project));
  });

  it('varias entradas en un solo update (red retenida) también, en orden', () => {
    const c = pair();
    c.hold();
    for (let i = 0; i < 10; i++) c.sA.dispatch({ type: 'setTempo', tempo: 100 + i });
    c.release();
    expect(c.sB.project.tempo).toBe(109);
    expect(serializeProject(c.sB.project)).toBe(serializeProject(c.sA.project));
  });

  it('ediciones cruzadas siguen re-derivando por la pasada completa', () => {
    const c = pair();
    c.hold();
    c.sA.dispatch({ type: 'setTempo', tempo: 101 });
    c.sB.dispatch({ type: 'setTempo', tempo: 102 });
    c.release();
    expect(serializeProject(c.sB.project)).toBe(serializeProject(c.sA.project));
  });
});
