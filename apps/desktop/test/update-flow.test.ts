/** INS-02: el orden. Nada se lanza mientras quede una ventana o una pregunta abierta. */
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createUpdateFlow, type UpdateFlowDeps } from '../src/main/update-flow';
import { SIGNATURE_CONTEXT } from '../src/main/self-update';

const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const exe = Buffer.from('no es un instalador: son letras');
const sha512 = createHash('sha512').update(exe).digest('base64');
const yml = `version: 4.1.0\nfiles:\n  - url: Orbit-Studio-Setup-4.1.0.exe\n    sha512: ${sha512}\n    size: ${exe.length}\n`;
const sig = sign('sha256', Buffer.from(SIGNATURE_CONTEXT + yml), { key: pair.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
const fakeFetch = (async (url: string) =>
  url.endsWith('.sig') ? new Response(sig) : url.endsWith('latest.yml') ? new Response(yml) : url.endsWith('.exe') ? new Response(new Uint8Array(exe)) : new Response('', { status: 404 })) as unknown as typeof fetch;

let log: string[];
let reopen: unknown;
let deps: UpdateFlowDeps;
beforeEach(() => {
  log = [];
  reopen = undefined;
  deps = {
    enabled: true,
    source: { baseUrl: () => 'https://prueba/', publicKey: pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), current: '4.0.0', cacheDir: mkdtempSync(join(tmpdir(), 'orbit-flujo-')), fetch: fakeFetch },
    send: (c) => void (c === 'update:stayed' && log.push('se queda')),
    closeMain: () => void log.push('cerrar'),
    launch: (p, args) => void log.push(`abrir ${p.split(/[\\/]/).pop()} ${args.join(' ')}`),
    relaunch: () => void log.push('vuelve la de siempre'),
    recents: () => ['C:\\beats\\uno.orbit', 'C:\\beats\\dos.orbit'],
    saveReopen: (v) => void (reopen = v),
    readReopen: () => reopen,
    log: () => undefined,
  };
});

describe('el orden de una actualización', () => {
  it('primero se cierra; el instalador, cuando ya no queda nada', async () => {
    const f = createUpdateFlow(deps);
    f.quitting(); // salir sin haberlo pedido no instala nada
    expect(await f.install(null)).toBe(false); // sin haber bajado nada
    expect(await f.download('4.1.0')).toEqual({ ok: true });
    f.quitting();
    expect(log).toEqual([]);
    expect(await f.install('C:\\beats\\uno.orbit')).toBe(true);
    expect(log).toEqual(['cerrar']);
    f.quitting();
    f.quitting();
    expect(log).toEqual(['cerrar', 'abrir Orbit-Studio-Setup-4.1.0.exe --updated']);
    expect(reopen).toEqual({ path: 'C:\\beats\\uno.orbit', from: '4.0.0' });
  });

  it('si se cancela el cierre, ni ahora ni al salir más tarde', async () => {
    const f = createUpdateFlow(deps);
    await f.download('4.1.0');
    await f.install(null);
    f.stayed();
    f.quitting();
    expect(log).toEqual(['cerrar', 'se queda']);
  });

  it('si lo bajado cambia en el disco, no se abre', async () => {
    const f = createUpdateFlow(deps);
    await f.download('4.1.0');
    writeFileSync(join(deps.source.cacheDir, 'pending', 'Orbit-Studio-Setup-4.1.0.exe'), 'otra cosa');
    expect(await f.install(null)).toBe(false);
    f.quitting();
    expect(log).toEqual([]);
  });

  it('si cambia mientras se contesta a «¿Guardar?», tampoco: vuelve Orbit con el proyecto', async () => {
    const file = join(deps.source.cacheDir, 'pending', 'Orbit-Studio-Setup-4.1.0.exe');
    for (const tamper of [() => writeFileSync(file, Buffer.from(exe).fill('x')), () => writeFileSync(file, 'corto'), () => unlinkSync(file)]) {
      log = [];
      const f = createUpdateFlow(deps);
      await f.download('4.1.0');
      expect(await f.install('C:\\beats\\uno.orbit')).toBe(true);
      tamper();
      f.quitting();
      expect(log).toEqual(['cerrar', 'vuelve la de siempre']);
      const again = createUpdateFlow(deps);
      expect(await again.started()).toBe('C:\\beats\\uno.orbit');
      expect(again.justUpdated()).toBe(false);
    }
  });

  it('apagada, ni baja ni instala; y una versión rara no llega a la red', async () => {
    const off = createUpdateFlow({ ...deps, enabled: false });
    expect(off.mode()).toBe('link');
    expect((await off.download('4.1.0')).ok).toBe(false);
    for (const v of ['../4.1.0', '4.1.0/../../otro', '', 7, null]) expect(await createUpdateFlow(deps).download(v)).toEqual({ ok: false, reason: 'signature' });
  });
});

describe('al volver', () => {
  it('reabre el proyecto, saluda una vez y no lo repite', async () => {
    reopen = { path: 'c:\\BEATS\\dos.orbit', from: '4.0.0' };
    const f = createUpdateFlow({ ...deps, source: { ...deps.source, current: '4.1.0' } });
    expect(await f.started()).toBe('c:\\BEATS\\dos.orbit');
    expect([f.justUpdated(), f.justUpdated()]).toEqual([true, false]);
    expect(await f.started()).toBeNull();
  });

  it('solo un proyecto que la persona ya había abierto; y si no se instaló, no saluda', async () => {
    reopen = { path: 'C:\\otra\\cosa.orbit', from: '4.0.0' };
    const f = createUpdateFlow(deps);
    expect(await f.started()).toBeNull();
    expect(f.justUpdated()).toBe(false);
  });

  it('«Guardar y salir» con otro nombre vuelve a ese', async () => {
    const f = createUpdateFlow(deps);
    f.saved('C:\\beats\\antes.orbit');
    await f.download('4.1.0');
    await f.install(null);
    f.saved('C:\\beats\\dos.orbit');
    f.quitting();
    expect(reopen).toMatchObject({ path: 'C:\\beats\\dos.orbit' });
  });
});

it('el main cancela la actualización en los dos sitios donde se cancela un cierre, y la lanza al final', () => {
  const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  expect(main.match(/quitOrder\.stayed\(\);\s*updateFlow\.stayed\(\);/g)).toHaveLength(2);
  expect(main.match(/quitOrder\.stayed\(\)/g)).toHaveLength(2);
  const quit = main.slice(main.indexOf("app.on('will-quit'"));
  expect(quit.slice(0, quit.indexOf('\n});'))).toMatch(/updateFlow\.quitting\(\);$/);
});
