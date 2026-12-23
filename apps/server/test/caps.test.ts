/**
 * Auditoría 2026-12-17 · 01-H4: el servidor guardaba y repartía chat y entradas
 * del log de cualquier tamaño, y dejaba firmar el chat como otro. Peers WebSocket
 * reales contra el servidor en un puerto efímero y una carpeta temporal.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { MAX_CHAT_MESSAGES, MESSAGE_CONTROL, readControlBody, type ControlMessage } from '@orbit/collab';
import { startServer, type ServerHandle } from '../src/index';
import { entrySizeProblem, MAX_ENTRY_BYTES } from '../src/room-roles';

const ROOM = 'K4P7ZQ';
const SYNC = 0;
const AWARENESS = 1;

let handle: ServerHandle | null = null;
let dir: string | null = null;
const peers: Peer[] = [];

afterEach(async () => {
  for (const peer of peers.splice(0)) peer.close();
  if (handle) await handle.close();
  handle = null;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Peer {
  readonly doc = new Y.Doc();
  private readonly ws: WebSocket;
  private readonly awareness: awarenessProtocol.Awareness;
  readonly control: ControlMessage[] = [];

  constructor(port: number, readonly name: string) {
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/${ROOM}`);
    this.ws.binaryType = 'arraybuffer';
    this.ws.on('message', (data: Buffer) => this.onMessage(new Uint8Array(data)));
    this.ws.on('error', () => undefined);
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this.send(encoding.toUint8Array(encoder));
    });
    peers.push(this);
  }

  async open(): Promise<void> {
    if (this.ws.readyState !== WebSocket.OPEN) {
      await new Promise<void>((resolve, reject) => {
        this.ws.once('open', () => resolve());
        this.ws.once('error', reject);
      });
    }
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, SYNC);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    this.send(encoding.toUint8Array(encoder));
    this.awareness.setLocalStateField('user', { name: this.name, color: '#fff' });
    const aEncoder = encoding.createEncoder();
    encoding.writeVarUint(aEncoder, AWARENESS);
    encoding.writeVarUint8Array(
      aEncoder,
      awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
    );
    this.send(encoding.toUint8Array(aEncoder));
    await sleep(250);
  }

  /** Mete basura en el array del chat SIN pasar por el binding, como haría un peer. */
  pushCrudo(valor: unknown): void {
    this.doc.transact(() => {
      this.doc.getArray<unknown>('chat').push([valor]);
    });
  }

  get crudos(): unknown[] {
    return this.doc.getArray<unknown>('chat').toArray();
  }

  close(): void {
    this.ws.close();
    this.awareness.destroy();
    this.doc.destroy();
  }

  private send(bytes: Uint8Array): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(bytes);
  }

  private onMessage(data: Uint8Array): void {
    const decoder = decoding.createDecoder(data);
    const type = decoding.readVarUint(decoder);
    if (type === SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, SYNC);
      syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
      if (encoding.length(encoder) > 1) this.send(encoding.toUint8Array(encoder));
    } else if (type === MESSAGE_CONTROL) {
      const msg = readControlBody(decoder);
      if (msg) this.control.push(msg);
    } else if (type === AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(
        this.awareness,
        decoding.readVarUint8Array(decoder),
        this,
      );
    }
  }
}

async function serve(): Promise<ServerHandle> {
  dir = mkdtempSync(join(tmpdir(), 'orbit-caps-'));
  handle = await startServer({ port: 0, host: '127.0.0.1', roomsDir: dir });
  return handle;
}

function mensaje(client: number, text: string, extra: Record<string, unknown> = {}) {
  return { id: Math.random().toString(36).slice(2), user: 'U', color: '#fff', text, at: Date.now(), client, ...extra };
}

describe('01-H4: topes del chat y del log en el servidor', () => {
  it('un mensaje de chat de 8 MB no se queda en la sala', async () => {
    const server = await serve();
    const host = new Peer(server.port, 'host');
    await host.open();
    const invitado = new Peer(server.port, 'invitado');
    await invitado.open();
    invitado.pushCrudo(mensaje(invitado.doc.clientID, 'x'.repeat(8 * 1024 * 1024)));
    invitado.pushCrudo(mensaje(invitado.doc.clientID, 'hola'));
    // Van por orden: con «hola» delante, el de 8 MB ya se procesó. Mover 8 MB tarda lo que tarda.
    await vi.waitFor(() => expect((host.crudos as { text: string }[]).map((m) => m.text.length)).toEqual([4]), { timeout: 15_000 });
  }, 20_000);

  it('el chat firmado con el clientID de otro socket se retira; el propio se queda', async () => {
    const server = await serve();
    const prod = new Peer(server.port, 'prod');
    await prod.open();
    const invitado = new Peer(server.port, 'invitado');
    await invitado.open();
    invitado.pushCrudo(mensaje(prod.doc.clientID, 'soy el productor', { user: 'prod' }));
    invitado.pushCrudo(mensaje(invitado.doc.clientID, 'soy yo'));
    await sleep(400);
    expect((prod.crudos as { text: string }[]).map((m) => m.text)).toEqual(['soy yo']);
  });

  it(`el servidor recorta el chat a ${MAX_CHAT_MESSAGES} mensajes aunque el cliente no lo haga`, async () => {
    const server = await serve();
    const invitado = new Peer(server.port, 'invitado');
    await invitado.open();
    const observador = new Peer(server.port, 'observador');
    await observador.open();
    invitado.doc.transact(() => {
      const chat = invitado.doc.getArray<unknown>('chat');
      for (let i = 0; i < MAX_CHAT_MESSAGES + 50; i++) chat.push([mensaje(invitado.doc.clientID, `m${i}`)]);
    });
    await sleep(500);
    const crudos = observador.crudos as { text: string }[];
    expect(crudos.length).toBe(MAX_CHAT_MESSAGES);
    expect(crudos[0]!.text).toBe('m50');
  });

  it('una entrada del log con un título de 8 MB se retira del log', async () => {
    const server = await serve();
    const host = new Peer(server.port, 'host');
    await host.open();
    const log = host.doc.getArray<unknown>('commands');
    host.doc.transact(() => {
      log.push([
        { cmd: { type: 'setMeta', patch: { title: 'x'.repeat(8 * 1024 * 1024) } }, origin: 'local', user: 'host', client: host.doc.clientID, seq: 0 },
        { cmd: { type: 'setMeta', patch: { title: 'Bien' } }, origin: 'local', user: 'host', client: host.doc.clientID, seq: 1 },
      ]);
    });
    await vi.waitFor(() => expect(log.length).toBe(1), { timeout: 15_000 });
    const otro = new Peer(server.port, 'tarde');
    await otro.open();
    const entradas = otro.doc.getArray<{ seq: number }>('commands').toArray();
    expect(entradas.map((e) => e.seq)).toEqual([1]);
  }, 20_000);
});

describe('entrySizeProblem', () => {
  it('deja pasar un addNotes grande pero legítimo y corta lo que pasa del tope', () => {
    const note = (i: number) => ({ id: `n${i}`, start: i, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false });
    const legit = { cmd: { type: 'addNotes', patternId: 'p', notes: Array.from({ length: 20_000 }, (_, i) => note(i)) }, user: 'u', client: 1, seq: 0 };
    expect(entrySizeProblem(legit)).toBeNull();
    const enorme = { cmd: { type: 'addNotes', patternId: 'p', notes: Array.from({ length: 60_000 }, (_, i) => note(i)) }, user: 'u', client: 1, seq: 0 };
    expect(Buffer.byteLength(JSON.stringify(enorme))).toBeGreaterThan(MAX_ENTRY_BYTES);
    expect(entrySizeProblem(enorme)).toMatch(/demasiado grande/);
    expect(entrySizeProblem({ cmd: { type: 'setMeta', patch: { author: 'a'.repeat(501) } } })).toMatch(/author/);
    expect(entrySizeProblem({ cmd: { type: 'setMeta', patch: { genre: 'g'.repeat(41) } } })).toMatch(/genre/);
    expect(entrySizeProblem({ cmd: { type: 'setTempo', tempo: 90 }, user: 'u'.repeat(201) })).toMatch(/user/);
  });
});

describe('01-H10: los motivos del servidor llegan en los dos idiomas', () => {
  it('una entrada retirada trae reason y reasonEn', async () => {
    const server = await serve();
    const host = new Peer(server.port, 'host');
    await host.open();
    const log = host.doc.getArray<unknown>('commands');
    host.doc.transact(() => {
      log.push([{ cmd: { type: 'noExiste' }, origin: 'local', user: 'host', client: host.doc.clientID, seq: 0 }]);
    });
    await sleep(300);
    const denied = host.control.filter((m) => m.type === 'denied');
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({ type: 'denied', command: 'noExiste' });
    const d = denied[0] as { reason: string; reasonEn?: string };
    expect(d.reason).toMatch(/^Comando inválido/);
    expect(d.reasonEn).toMatch(/^Invalid command/);
  });
});

