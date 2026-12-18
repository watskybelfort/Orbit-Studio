/**
 * El descubrimiento en la red no se abre en el primer arranque (05-H20).
 *
 * Abrir el UDP 47900 al arrancar sacaba el diálogo del Firewall de Windows
 * antes de que el usuario supiera qué era la colaboración. Ahora se abre al
 * montar el panel de colaboración (que pide `net:state`) y queda apuntado en
 * `discoveryEnabled` para escuchar desde el arranque en adelante.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8');
const ipc = src.slice(src.indexOf('function registerIpc'));

describe('descubrimiento bajo demanda', () => {
  it('startDiscovery solo se llama dentro de ensureDiscovery', () => {
    const calls = [...ipc.matchAll(/startDiscovery\(/g)].map((m) => m.index!);
    expect(calls).toHaveLength(1);
    const fn = ipc.indexOf('function ensureDiscovery');
    expect(calls[0]).toBeGreaterThan(fn);
    expect(calls[0]).toBeLessThan(ipc.indexOf("if (readSettings()['discoveryEnabled'] === true)"));
  });

  it('al arrancar solo escucha si ya se habilitó antes', () => {
    expect(ipc).toContain("if (readSettings()['discoveryEnabled'] === true) ensureDiscovery();");
  });

  it('net:state y net:announce la abren y la dejan apuntada', () => {
    for (const ch of ['net:state', 'net:announce']) {
      const h = ipc.slice(ipc.indexOf(`ipcMain.handle('${ch}'`));
      expect(h.slice(0, 200)).toContain('ensureDiscovery();');
    }
    expect(ipc).toContain('discoveryEnabled: true');
  });

  it('el panel de colaboración pide net:state al montarse', () => {
    const panel = readFileSync(join(__dirname, '..', '..', '..', 'packages', 'ui', 'src', 'collab', 'CollabPanel.tsx'), 'utf8');
    expect(panel).toContain('initNetwork();');
    const net = readFileSync(join(__dirname, '..', '..', '..', 'packages', 'ui', 'src', 'collab', 'network-state.ts'), 'utf8');
    expect(net).toContain('api.net.state()');
  });
});
