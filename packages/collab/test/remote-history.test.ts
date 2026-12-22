/**
 * Auditoría 2026-12-17 · 01-H2: la perilla de un colaborador borraba tu undo.
 * El emisor fundía la ráfaga con `mergeKey`, pero cada tick viajaba como entrada
 * propia y el receptor apilaba 600 `remote:` que echaban del tope de 500 todos
 * los pasos locales. Ahora el `mergeKey` viaja en la entrada del log y el tope
 * expulsa antes lo remoto.
 */

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createChannel,
  createEmptyProject,
  parseProject,
  ProjectStore,
  serializeProject,
  type Command,
} from '@orbit/core';
import { CommandLogBinding, type LogEntry } from '../src/command-log';

function room() {
  const s0 = new ProjectStore(createEmptyProject('X'));
  const ch = createChannel('sampler', 0);
  s0.dispatch({ type: 'addChannel', channel: ch });
  const json = serializeProject(s0.project);
  const sA = new ProjectStore(parseProject(json));
  const sB = new ProjectStore(parseProject(json));
  const dA = new Y.Doc();
  const dB = new Y.Doc();
  dA.on('update', (u: Uint8Array, o: unknown) => {
    if (o !== 'n') Y.applyUpdate(dB, u, 'n');
  });
  dB.on('update', (u: Uint8Array, o: unknown) => {
    if (o !== 'n') Y.applyUpdate(dA, u, 'n');
  });
  // `coalesceMs: 0`: el peor caso, una entrada por tick (como un cliente anterior).
  new CommandLogBinding(sA, dA, { name: 'A', color: '#000' }, { isHost: () => true, coalesceMs: 0 }).start();
  new CommandLogBinding(sB, dB, { name: 'B', color: '#000' }, { isHost: () => false }).start();
  return { sA, sB, dA, ch };
}

describe('01-H2: el historial local sobrevive a la perilla de otro', () => {
  it('600 ticks con mergeKey de A: B conserva sus 10 Ctrl+Z', () => {
    const { sA, sB, dA, ch } = room();
    for (let i = 0; i < 10; i++) sB.dispatch({ type: 'setTempo', tempo: 100 + i });
    for (let i = 0; i < 600; i++) {
      sA.dispatch(
        { type: 'setChannelParam', channelId: ch.id, key: 'volume', value: (i % 100) / 100 } as Command,
        { mergeKey: 'knob' },
      );
    }
    // La ráfaga llega fundida (los ticks del test caen dentro de la ventana).
    const remotas = sB.history.filter((e) => e.origin.startsWith('remote:'));
    expect(remotas.length).toBeLessThan(5);
    expect(sB.history.filter((e) => e.origin === 'local').length).toBe(10);
    let n = 0;
    while (sB.undo('local')) n++;
    expect(n).toBe(10);
    // Y el mergeKey viaja en la entrada del log.
    const entries = dA.getArray<LogEntry>('commands').toArray();
    expect(entries.some((e) => e.mergeKey === 'knob')).toBe(true);
    expect(serializeProject(sA.project)).toBe(serializeProject(sB.project));
  });

  it('un mergeKey raro de la red no rompe nada: se ignora', () => {
    const { sB, dA } = room();
    const log = dA.getArray<LogEntry>('commands');
    dA.transact(() => {
      log.push([
        { cmd: { type: 'setTempo', tempo: 90 }, origin: 'local', user: 'Z', client: 999, seq: 0, mergeKey: 42 as unknown as string },
        { cmd: { type: 'setTempo', tempo: 91 }, origin: 'local', user: 'Z', client: 999, seq: 1, mergeKey: 'x'.repeat(5000) },
      ]);
    }, 'otro');
    expect(sB.project.tempo).toBe(91);
    expect(sB.history.filter((e) => e.origin === 'remote:Z').length).toBe(2);
  });
});
