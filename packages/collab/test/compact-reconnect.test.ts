/**
 * Auditoría 2026-12-17 · 01-H1: un cliente que vuelve DESPUÉS de una compactación
 * recibe el snapshot nuevo y el log recortado en un único update (el sync step2
 * de y-protocols). Las entradas que el snapshot absorbió nunca le llegaron como
 * entradas: si solo se filtraba `applied`, se quedaba sin ellas y la sala
 * divergía en silencio (medido: A swing 0.3 | B swing 0).
 */

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createEmptyProject, parseProject, ProjectStore, serializeProject } from '@orbit/core';
import { CommandLogBinding } from '../src/command-log';

function pair(threshold: number) {
  const base = createEmptyProject('X');
  const clone = () => parseProject(serializeProject(base));
  const storeA = new ProjectStore(clone());
  const storeB = new ProjectStore(clone());
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  let online = true;
  docA.on('update', (u: Uint8Array, o: unknown) => {
    if (online && o !== 'net') Y.applyUpdate(docB, u, 'net');
  });
  docB.on('update', (u: Uint8Array, o: unknown) => {
    if (online && o !== 'net') Y.applyUpdate(docA, u, 'net');
  });
  const bA = new CommandLogBinding(storeA, docA, { name: 'A', color: '#000' }, { compactThreshold: threshold, isHost: () => true });
  const bB = new CommandLogBinding(storeB, docB, { name: 'B', color: '#000' }, { compactThreshold: threshold, isHost: () => false });
  bA.start();
  bB.start();
  const reconnect = () => {
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA, Y.encodeStateVector(docB)), 'net');
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB, Y.encodeStateVector(docA)), 'net');
    online = true;
  };
  return { storeA, storeB, docA, docB, offline: () => { online = false; }, reconnect };
}

describe('01-H1: volver tras una compactación converge', () => {
  it('B había aplicado parte de lo absorbido y vuelve con step2', () => {
    const c = pair(4);
    c.storeA.dispatch({ type: 'setTempo', tempo: 100 });
    expect(c.storeB.project.tempo).toBe(100);
    c.offline();
    c.storeA.dispatch({ type: 'setSwing', swing: 0.3 });
    for (let i = 0; i < 6; i++) c.storeA.dispatch({ type: 'setTempo', tempo: 110 + i });
    c.reconnect();
    expect(c.storeB.project.swing).toBe(0.3);
    expect(c.storeB.project.tempo).toBe(115);
    expect(serializeProject(c.storeB.project)).toBe(serializeProject(c.storeA.project));
  });

  it('B no tenía nada del log aplicado (log vacío tras otra compactación) y vuelve', () => {
    const c = pair(2);
    for (let i = 0; i < 3; i++) c.storeA.dispatch({ type: 'setTempo', tempo: 90 + i });
    // Primera compactación ya vista por B en línea.
    expect(serializeProject(c.storeB.project)).toBe(serializeProject(c.storeA.project));
    c.offline();
    c.storeA.dispatch({ type: 'setSwing', swing: 0.45 });
    for (let i = 0; i < 4; i++) c.storeA.dispatch({ type: 'setTempo', tempo: 120 + i });
    c.reconnect();
    expect(c.storeB.project.swing).toBe(0.45);
    expect(serializeProject(c.storeB.project)).toBe(serializeProject(c.storeA.project));
  });

  it('una compactación vista en línea NO re-deriva (el historial local sigue)', () => {
    const c = pair(4);
    c.storeB.dispatch({ type: 'setSwing', swing: 0.2 });
    for (let i = 0; i < 6; i++) c.storeA.dispatch({ type: 'setTempo', tempo: 100 + i });
    expect(c.docA.getMap('meta').get('snapshotSeq')).toBeGreaterThan(0);
    // B sigue pudiendo deshacer su cambio: no hubo replaceProject.
    expect(c.storeB.undo()).toBe(true);
    expect(c.storeA.project.swing).toBe(c.storeB.project.swing);
    expect(serializeProject(c.storeB.project)).toBe(serializeProject(c.storeA.project));
  });

  it('01-H3: el snapshot de la sala va sin sangría y se lee igual', () => {
    const c = pair(2);
    for (let i = 0; i < 4; i++) c.storeA.dispatch({ type: 'setTempo', tempo: 90 + i });
    const snapshot = c.docA.getMap('meta').get('snapshot') as string;
    expect(snapshot.includes('\n')).toBe(false);
    expect(snapshot.length).toBeLessThan(serializeProject(c.storeA.project).length);
    // Compactó al pasar de 2 entradas (90, 91, 92); el 93 sigue en el log.
    expect(parseProject(snapshot).tempo).toBe(92);
    expect(serializeProject(c.storeB.project)).toBe(serializeProject(c.storeA.project));
  });
});
