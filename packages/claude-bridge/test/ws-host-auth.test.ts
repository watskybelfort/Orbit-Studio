/**
 * Autenticación del host WS del puente (127.0.0.1:7855).
 *
 * Sin token, cualquier proceso local podía ejecutar las 20 tools o leerse el
 * proyecto entero. Aquí se comprueba el handshake sobre un socket real: solo
 * quien presenta el token de la sesión llega a `dispatch`.
 */

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { BRIDGE_MAX_PAYLOAD, startBridgeHost, type BridgeHost } from '../src/node/ws-host';
import { clearBridgeInfo } from '../src/node/bridge-auth';

const PORT = 17855;
const URL = `ws://127.0.0.1:${PORT}`;
const TOKEN = 'token-de-sesion';

// No pisar un ~/.orbit/bridge.json real si la app está viva mientras corren tests.
beforeAll(() => {
  process.env['ORBIT_BRIDGE_INFO'] = join(tmpdir(), `orbit-bridge-test-${process.pid}.json`);
});

let host: BridgeHost | null = null;
afterEach(() => {
  host?.close();
  host = null;
  clearBridgeInfo();
});

function open(opts?: WebSocket.ClientOptions): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL, opts);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function nextMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    ws.once('message', (d) => resolve(JSON.parse(String(d)) as Record<string, unknown>));
  });
}

function closeCode(ws: WebSocket): Promise<number> {
  return new Promise((resolve) => ws.once('close', (code) => resolve(code)));
}

describe('startBridgeHost: autenticación', () => {
  it('ejecuta la tool tras presentar el token correcto', async () => {
    const calls: string[] = [];
    host = startBridgeHost({
      port: PORT,
      token: TOKEN,
      dispatch: ({ tool }) => {
        calls.push(tool);
        return Promise.resolve({ text: `ok:${tool}` });
      },
    });
    const ws = await open();
    ws.send(JSON.stringify({ type: 'auth', token: TOKEN }));
    ws.send(JSON.stringify({ id: '1', tool: 'get_project', args: {} }));
    const reply = await nextMessage(ws);
    expect(reply).toEqual({ id: '1', result: { text: 'ok:get_project' } });
    expect(calls).toEqual(['get_project']);
    ws.close();
  });

  it('cierra la conexión (1008) si el primer mensaje no trae el token', async () => {
    const calls: string[] = [];
    host = startBridgeHost({
      port: PORT,
      token: TOKEN,
      dispatch: ({ tool }) => {
        calls.push(tool);
        return Promise.resolve({ text: 'x' });
      },
    });
    const ws = await open();
    const code = closeCode(ws);
    ws.send(JSON.stringify({ id: '1', tool: 'get_project', args: {} }));
    expect(await code).toBe(1008);
    expect(calls).toEqual([]); // la tool NUNCA se ejecutó
  });

  it('rechaza (1008) un token equivocado', async () => {
    host = startBridgeHost({ port: PORT, token: TOKEN, dispatch: () => Promise.resolve({ text: 'x' }) });
    const ws = await open();
    const code = closeCode(ws);
    ws.send(JSON.stringify({ type: 'auth', token: 'incorrecto' }));
    expect(await code).toBe(1008);
  });

  it('rechaza (1008) conexiones con cabecera Origin (clientes navegador)', async () => {
    host = startBridgeHost({ port: PORT, token: TOKEN, dispatch: () => Promise.resolve({ text: 'x' }) });
    const ws = new WebSocket(URL, { headers: { origin: 'https://evil.example' } });
    expect(await closeCode(ws)).toBe(1008);
  });
});

describe('startBridgeHost: sin token (uso embebido)', () => {
  it('el cliente queda registrado y notificado, y close() lo cierra', async () => {
    // Bug real (auditoría v3.10): sin token la conexión se aceptaba pero nunca
    // entraba en `clients`, así que `onStatus` jamás decía "conectado" y
    // `close()` no cerraba nada.
    const estados: boolean[] = [];
    let avisar: () => void = () => {};
    const vioConectar = new Promise<void>((resolve) => { avisar = resolve; });
    host = startBridgeHost({
      port: PORT,
      dispatch: () => Promise.resolve({ text: 'x' }),
      onStatus: (s) => {
        estados.push(s.connected);
        if (s.connected) avisar();
      },
    });

    const ws = await open();
    await vioConectar;
    expect(estados[0]).toBe(true);

    const cerrado = closeCode(ws);
    host.close();
    await cerrado;
    expect(ws.readyState).toBe(WebSocket.CLOSED);
    expect(estados[estados.length - 1]).toBe(false);
  });
});

describe('startBridgeHost: una tool a la vez en todo el host', () => {
  it('dos clientes MCP no ejecutan en paralelo (auditoría 2026-12-17, hallazgo 3)', async () => {
    let running = 0;
    let maxRunning = 0;
    host = startBridgeHost({
      port: PORT,
      token: TOKEN,
      dispatch: async ({ tool }) => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 30));
        running--;
        return { text: `ok:${tool}` };
      },
    });
    const a = await open();
    const b = await open();
    for (const ws of [a, b]) ws.send(JSON.stringify({ type: 'auth', token: TOKEN }));
    const replies = Promise.all([nextMessage(a), nextMessage(b)]);
    a.send(JSON.stringify({ id: '1', tool: 'generate_pack', args: {} }));
    b.send(JSON.stringify({ id: '2', tool: 'generate_pack', args: {} }));
    expect(await replies).toEqual([
      { id: '1', result: { text: 'ok:generate_pack' } },
      { id: '2', result: { text: 'ok:generate_pack' } },
    ]);
    expect(maxRunning).toBe(1);
    a.close();
    b.close();
  });
});

describe('startBridgeHost: endurecido (auditoría 2026-12-17, hallazgo 16)', () => {
  it('cierra un socket que no presenta el token a tiempo', async () => {
    host = startBridgeHost({ port: PORT, token: TOKEN, authTimeoutMs: 50, dispatch: () => Promise.resolve({ text: 'x' }) });
    const ws = await open();
    expect(await closeCode(ws)).toBe(1008);
  });

  it('close() cierra también los sockets que aún no se autenticaron', async () => {
    host = startBridgeHost({ port: PORT, token: TOKEN, dispatch: () => Promise.resolve({ text: 'x' }) });
    const ws = await open();
    const closed = closeCode(ws);
    host.close();
    await closed;
    expect(ws.readyState).toBe(WebSocket.CLOSED);
  });

  it('rechaza mensajes más grandes que el tope sin llegar a parsearlos', async () => {
    const calls: string[] = [];
    host = startBridgeHost({ port: PORT, token: TOKEN, dispatch: ({ tool }) => { calls.push(tool); return Promise.resolve({ text: 'x' }); } });
    const ws = await open();
    const code = closeCode(ws);
    ws.send('x'.repeat(BRIDGE_MAX_PAYLOAD + 1));
    expect(await code).toBe(1009); // Message Too Big
    expect(calls).toEqual([]);
  });

  it('un token de otra longitud no revienta la comparación en tiempo constante', async () => {
    host = startBridgeHost({ port: PORT, token: TOKEN, dispatch: () => Promise.resolve({ text: 'x' }) });
    const ws = await open();
    const code = closeCode(ws);
    ws.send(JSON.stringify({ type: 'auth', token: 'corto' }));
    expect(await code).toBe(1008);
  });
});
