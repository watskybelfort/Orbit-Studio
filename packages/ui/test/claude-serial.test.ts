/**
 * El renderer ejecuta las tools de Claude de una en una, hasta que terminan de
 * verdad (auditoría 2026-12-17, puente, hallazgo 3): el main da por perdida una
 * llamada a los 60 s y avanza su cola, pero la tool sigue viva aquí. La cola
 * vive en el cuerpo de `initClaudeBridge`: se afirma sobre la fuente (sin jsdom)
 * y la cola en sí se prueba en `claude-bridge/test/tool-queue.test.ts`.
 */
import { expect, it } from 'vitest';
import { readSource } from './read-source';

it('cada tool call pasa por la cola serie antes del executor', () => {
  const src = readSource('state/claude.ts');
  const body = src.slice(src.indexOf('export function initClaudeBridge'));
  const queue = body.indexOf('const serial = createSerialQueue();');
  const listener = body.indexOf('api.claude.onToolCall(');
  expect(queue).toBeGreaterThan(0);
  expect(listener).toBeGreaterThan(queue);
  expect(body).toContain('serial(() => executor.execute(req.tool, req.args))');
  expect(body).not.toMatch(/void executor\s*\.execute\(/);
});
