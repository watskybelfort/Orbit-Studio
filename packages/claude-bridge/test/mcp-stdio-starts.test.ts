/**
 * El relé MCP arranca de verdad, en un proceso aparte y como lo lanza el
 * `.mcp.json` del repo. Las demás pruebas leen su texto o importan `TOOLS`
 * dentro de Vitest, y Vite resuelve cosas que Node no: el índice del motor
 * entraba por la biblioteca, pedía el worklet y el proceso moría al empezar.
 * Claude Code solo decía «Connection closed».
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { TOOLS } from '../src/tools';

const root = fileURLToPath(new URL('../../..', import.meta.url));

// Arranca un proceso y compila lo que importa: con el PC cargado pasa de los 5 s de fábrica.
it('contesta al saludo y anuncia todas las herramientas', { timeout: 60_000 }, async () => {
  const { mcpServers } = JSON.parse(readFileSync(new URL('../../../.mcp.json', import.meta.url), 'utf8')) as {
    mcpServers: Record<string, { command: string; args: string[] }>;
  };
  const [runner, ...args] = mcpServers['orbit-studio']!.args;
  expect(runner).toBe('tsx');
  const client = new Client({ name: 'prueba', version: '1.0.0' });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [createRequire(import.meta.url).resolve('tsx/cli'), ...args],
        cwd: root,
        // Sin sesión a la que conectarse: aquí no se toca una app que esté abierta.
        env: { ...getDefaultEnvironment(), ORBIT_BRIDGE_INFO: fileURLToPath(new URL('./no-hay-sesion.json', import.meta.url)) },
        stderr: 'ignore',
      }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
  } finally {
    await client.close();
  }
});
