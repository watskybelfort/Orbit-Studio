/**
 * Mensajes del relay MCP (auditoría 2026-12-17, puente, hallazgo 15).
 *
 * `mcp-stdio.ts` arranca el servidor al importarse (es un ejecutable), así que
 * se comprueba su texto: el aviso de token caducado no puede mandar a
 * reiniciar el servidor MCP, porque el relay relee bridge.json en cada
 * conexión y basta con repetir la llamada.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const src = readFileSync(fileURLToPath(new URL('../src/node/mcp-stdio.ts', import.meta.url)), 'utf8').replace(/\r\n?/g, '\n');

it('el aviso de token caducado dice que basta con repetir la llamada', () => {
  const msg = src.slice(src.indexOf('const BAD_TOKEN_MSG'), src.indexOf(';', src.indexOf('const BAD_TOKEN_MSG')));
  expect(msg).toMatch(/Repite la llamada/);
  expect(msg).not.toMatch(/Reinicia el servidor MCP/);
  // Y lo que lo hace cierto: el token se relee en cada intento de conexión.
  expect(src.slice(src.indexOf('function connectOnce'))).toContain('bridgeNow()');
});

it('anuncia la versión de la app, no un 0.1.0 fijo (hallazgo 23)', () => {
  expect(src).not.toMatch(/version: '0\.1\.0'/);
  expect(src).toContain('version: appVersion()');
  // La ruta relativa llega de verdad al package.json raíz.
  const root = JSON.parse(readFileSync(fileURLToPath(new URL('../../../package.json', import.meta.url)), 'utf8')) as { name: string; version: string };
  expect(root.version).toMatch(/^\d+\.\d+\.\d+/);
  expect(src).toContain("new URL('../../../../package.json', import.meta.url)");
});
