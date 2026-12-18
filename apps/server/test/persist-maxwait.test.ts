/**
 * Auditoría 2026-12-17 · 01-H5: cada update reiniciaba el debounce del guardado,
 * así que una sala con actividad constante no guardaba hasta que hubiera calma.
 * Ahora hay una espera máxima, y la escritura periódica es asíncrona.
 * Peer WebSocket real contra el servidor en un puerto efímero y carpeta temporal.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import { startServer, type ServerHandle } from '../src/index';

const ROOM = 'P5RSV7';
let handle: ServerHandle | null = null;
let dir: string | null = null;
let ws: WebSocket | null = null;

afterEach(async () => {
  ws?.close();
  ws = null;
  if (handle) await handle.close();
  handle = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('01-H5: el guardado de una sala con actividad constante', () => {
  it('se guarda como tarde a la espera máxima aunque siga llegando tráfico', async () => {
    dir = mkdtempSync(join(tmpdir(), 'orbit-h5-'));
    handle = await startServer({ port: 0, host: '127.0.0.1', roomsDir: dir, persistDebounceMs: 300, persistMaxWaitMs: 600 });
    ws = new WebSocket(`ws://127.0.0.1:${handle.port}/${ROOM}`);
    await new Promise<void>((res, rej) => {
      ws!.once('open', () => res());
      ws!.once('error', rej);
    });
    const doc = new Y.Doc();
    doc.on('update', (u: Uint8Array) => {
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, 0);
      syncProtocol.writeUpdate(e, u);
      ws!.send(encoding.toUint8Array(e));
    });
    const chat = doc.getArray<unknown>('chat');
    const file = join(dir, `${ROOM}.bin`);
    // Un mensaje cada 100 ms durante 1,5 s: el debounce de 300 ms nunca vence.
    let guardadoDuranteActividad = false;
    for (let i = 0; i < 15; i++) {
      chat.push([{ id: `m${i}`, user: 'U', color: '#fff', text: `t${i}`, at: i, client: doc.clientID }]);
      await sleep(100);
      if (existsSync(file)) {
        const saved = new Y.Doc();
        Y.applyUpdate(saved, new Uint8Array(readFileSync(file)));
        if (saved.getArray('chat').length > 0) guardadoDuranteActividad = true;
      }
    }
    expect(guardadoDuranteActividad).toBe(true);
    // Tras la calma, el .bin tiene todo y no quedan temporales.
    await sleep(700);
    const saved = new Y.Doc();
    Y.applyUpdate(saved, new Uint8Array(readFileSync(file)));
    expect(saved.getArray('chat').length).toBe(15);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    doc.destroy();
  });
});
