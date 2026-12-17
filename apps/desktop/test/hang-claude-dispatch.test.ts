/**
 * El puente de Claude ya no se queda 60 s colgado cuando la ventana se recarga
 * o el renderer se va (`main/claude-dispatch.ts`).
 *
 * Medido en la app real antes del arreglo: `Page.reload` justo antes o justo
 * después de un `compose_beat` → «El editor no respondió en 60 s», y la
 * llamada siguiente esperaba detrás. Con el renderer matado, lo mismo contra
 * cualquier llamada. Lo que se fija aquí:
 *
 *  1. Una llamada que llega antes de que la página escuche espera en cola y se
 *     entrega al avisar `ready` (no se pierde).
 *  2. Si nunca llega a estar lista, falla a los `readyWaitMs` diciendo que no se
 *     ejecutó, no a los 60 s.
 *  3. Una recarga con la llamada en vuelo la falla en el acto, avisando de que
 *     pudo quedar aplicada; la que estaba en cola sigue esperando al documento
 *     nuevo y se entrega a él.
 *  4. Renderer caído y ventana cerrada fallan lo pendiente al momento.
 *  5. El tope de 60 s distingue «lo recibió y no terminó».
 *  6. Respuestas tardías (de un documento que ya no está) se ignoran.
 *  7. El cableado: el preload avisa al registrar el listener y el main conecta
 *     `did-navigate`, `render-process-gone` y `closed` al despachador.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createClaudeDispatcher,
  type ClaudeDispatcher,
  type ToolCallMessage,
  type ToolResult,
} from '../src/main/claude-dispatch';

const TIMEOUT = 60_000;
const READY_WAIT = 30_000;

let sent: ToolCallMessage[];
let d: ClaudeDispatcher;
let ids: number;

function settled(p: Promise<ToolResult>): { value: ToolResult | undefined } {
  const box: { value: ToolResult | undefined } = { value: undefined };
  void p.then((v) => (box.value = v));
  return box;
}

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  ids = 0;
  d = createClaudeDispatcher({
    send: (m) => sent.push(m),
    newId: () => `id${++ids}`,
    timeoutMs: TIMEOUT,
    readyWaitMs: READY_WAIT,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('claude-dispatch: llamadas que llegan con la página sin escuchar', () => {
  it('espera en cola y se entrega al avisar ready', async () => {
    const r = settled(d.dispatch({ tool: 'compose_beat', args: { genre: 'trap' } }));
    expect(sent).toHaveLength(0);
    expect(d.queued).toBe(1);
    await vi.advanceTimersByTimeAsync(5_000);
    d.markReady();
    expect(sent).toEqual([{ id: 'id1', tool: 'compose_beat', args: { genre: 'trap' } }]);
    d.deliver('id1', { text: 'ok' });
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toEqual({ text: 'ok' });
  });

  it('si nunca está lista, falla a los readyWaitMs diciendo que no se ejecutó', async () => {
    const r = settled(d.dispatch({ tool: 'get_project', args: {} }));
    await vi.advanceTimersByTimeAsync(READY_WAIT - 1);
    expect(r.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(r.value && 'error' in r.value && r.value.error).toMatch(/no está lista.*no se ejecutó/);
    expect(sent).toHaveLength(0);
  });
});

describe('claude-dispatch: el documento cambia con llamadas pendientes', () => {
  it('una recarga falla en el acto la que estaba en vuelo y no la que esperaba', async () => {
    d.markReady();
    const inFlight = settled(d.dispatch({ tool: 'compose_beat', args: {} }));
    expect(sent.map((m) => m.id)).toEqual(['id1']);

    d.markGone('reload');
    const queued = settled(d.dispatch({ tool: 'get_project', args: {} }));
    await vi.advanceTimersByTimeAsync(0);
    expect(inFlight.value && 'error' in inFlight.value && inFlight.value.error).toMatch(/se recargó.*get_project/);
    expect(d.ready).toBe(false);
    expect(queued.value).toBeUndefined();

    // El documento nuevo monta su App y avisa: la de la cola le llega a él.
    d.markReady();
    expect(sent.map((m) => m.id)).toEqual(['id1', 'id2']);
    // El documento viejo contestando tarde no pisa nada.
    d.deliver('id1', { text: 'tarde' });
    d.deliver('id2', { text: 'proyecto' });
    await vi.advanceTimersByTimeAsync(0);
    expect(queued.value).toEqual({ text: 'proyecto' });
  });

  it('una recarga ANTES de la llamada no deja nada perdido (el caso «Page.reload y en seguida compose_beat»)', async () => {
    d.markReady();
    d.markGone('reload');
    const r = settled(d.dispatch({ tool: 'compose_beat', args: {} }));
    expect(sent).toHaveLength(0);
    d.markReady();
    d.deliver('id1', { text: 'compuesto' });
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value).toEqual({ text: 'compuesto' });
  });

  it('renderer caído: falla lo que tenía en vuelo al momento', async () => {
    d.markReady();
    const r = settled(d.dispatch({ tool: 'get_project', args: {} }));
    d.markGone('crash');
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value && 'error' in r.value && r.value.error).toMatch(/se cayó/);
  });

  it('ventana cerrada: falla también lo que esperaba en cola', async () => {
    const r = settled(d.dispatch({ tool: 'get_project', args: {} }));
    d.markGone('closed');
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value && 'error' in r.value && r.value.error).toMatch(/se cerró/);
    expect(d.queued).toBe(0);
  });
});

describe('claude-dispatch: tope total y respuestas', () => {
  it('a los 60 s dice que el editor la recibió y no terminó', async () => {
    d.markReady();
    const r = settled(d.dispatch({ tool: 'render', args: {} }));
    await vi.advanceTimersByTimeAsync(TIMEOUT);
    expect(r.value && 'error' in r.value && r.value.error).toMatch(/recibió "render" pero no terminó en 60 s/);
    expect(d.inFlight).toBe(0);
  });

  it('normaliza la respuesta y rechaza la mal formada', async () => {
    d.markReady();
    const a = settled(d.dispatch({ tool: 'x', args: {} }));
    const b = settled(d.dispatch({ tool: 'y', args: {} }));
    d.deliver('id1', { error: 'mal' });
    d.deliver('id2', 42);
    await vi.advanceTimersByTimeAsync(0);
    expect(a.value).toEqual({ error: 'mal' });
    expect(b.value && 'error' in b.value && b.value.error).toMatch(/Respuesta inválida/);
  });

  it('si mandar falla (ventana destruida entre medias) responde con error, no se queda esperando', async () => {
    const broken = createClaudeDispatcher({
      send: () => {
        throw new Error('Object has been destroyed');
      },
      newId: () => 'z',
      timeoutMs: TIMEOUT,
      readyWaitMs: READY_WAIT,
    });
    broken.markReady();
    const r = settled(broken.dispatch({ tool: 'get_project', args: {} }));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.value && 'error' in r.value && r.value.error).toMatch(/No se pudo mandar.*destroyed/);
  });
});

describe('claude-dispatch: cableado en el main y el preload', () => {
  const root = join(__dirname, '..', 'src');
  const main = readFileSync(join(root, 'main', 'index.ts'), 'utf8');
  const preload = readFileSync(join(root, 'preload', 'index.ts'), 'utf8');

  it('el preload avisa ready al registrar el listener y unready al quitarlo', () => {
    const block = preload.slice(preload.indexOf('onToolCall: (cb)'), preload.indexOf('sendToolResult:'));
    const on = block.indexOf("ipcRenderer.on('claude:tool-call'");
    const ready = block.indexOf("ipcRenderer.send('claude:ready')");
    expect(on).toBeGreaterThan(-1);
    // Primero escucha, luego avisa: al revés, lo que el main suelte de la cola
    // llegaría antes que el listener y se perdería igual que antes.
    expect(ready).toBeGreaterThan(on);
    expect(block).toContain("ipcRenderer.send('claude:unready')");
  });

  it('el main pasa los eventos de la ventana y las respuestas al despachador', () => {
    expect(main).toMatch(/webContents\.on\('did-navigate',[\s\S]{0,120}markGone\('reload'\)/);
    expect(main).toMatch(/webContents\.on\('render-process-gone',[\s\S]{0,120}markGone\('crash'\)/);
    expect(main).toMatch(/markGone\('closed'\)/);
    expect(main).toMatch(/ipcMain\.on\('claude:ready'[\s\S]{0,200}markReady\(\)/);
    expect(main).toMatch(/ipcMain\.on\('claude:tool-result'[\s\S]{0,200}claudeDispatch\.deliver\(/);
    // Nada de volver al envío a ciegas con un listener por id.
    expect(main).not.toMatch(/claude:tool-result:\$\{/);
  });
});
