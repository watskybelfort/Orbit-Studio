import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { escribirInventario } from '../instalador/inventario.mjs';

const roots: string[] = [];
const prefix = resolve(tmpdir(), 'orbit-package-smoke-');
const script = readFileSync(new URL('./package-smoke.mjs', import.meta.url));
const inventario = readFileSync(new URL('../instalador/inventario.mjs', import.meta.url));
const nsisDirecto = readFileSync(new URL('../instalador/nsis-directo.mjs', import.meta.url));
const reglas = readFileSync(new URL('../../apps/desktop/instalador/ventana/Inventario.cs', import.meta.url));
const manifest = { version: '1.0.0', entries: [{ id: 'kick', file: 'drums/kick.wav', name: 'Kick' }] };

function put(path: string, data: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

// Ejecutable de mentira con el cable de fusibles de Electron: centinela, versión
// 1, longitud y un byte por fusible ('0'/'1'), en el orden de @electron/fuses.
const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
// RunAsNode, Cookie, NodeOptions, Inspect, AsarIntegrity, OnlyAsar, V8Snapshot, FileProtocol
const HARDENED = '01000101';
const DEFAULTS = '10110001';
function fakeExe(wire: string): Buffer {
  return Buffer.concat([Buffer.from('MZ relleno '), Buffer.from(SENTINEL), Buffer.from([1, wire.length]), Buffer.from(wire), Buffer.from(' cola')]);
}

function fixture() {
  const root = mkdtempSync(prefix);
  roots.push(root);
  const source = join(root, 'packages/sound-library/factory');
  const dist = join(root, 'apps/desktop/dist');
  const unpacked = join(dist, 'win-unpacked');
  const pack = join(unpacked, 'resources/sound-library');
  const executable = join(root, 'tools/qa/package-smoke.mjs');
  put(executable, script);
  put(join(root, 'tools/instalador/inventario.mjs'), inventario);
  put(join(root, 'tools/instalador/nsis-directo.mjs'), nsisDirecto);
  put(join(root, 'apps/desktop/instalador/ventana/Inventario.cs'), reglas);
  for (const dir of [source, pack]) {
    put(join(dir, 'manifest.json'), JSON.stringify(manifest));
    put(join(dir, 'drums/kick.wav'), Buffer.from([1, 2, 3, 4]));
  }
  put(join(unpacked, 'Orbit Studio.exe'), fakeExe(HARDENED));
  const only = (...args: string[]) => spawnSync(process.execPath, [executable, ...args], { encoding: 'utf8', windowsHide: true });
  // Como electron-builder: la lista se escribe con lo que haya al empaquetar.
  const run = (...args: string[]) => {
    escribirInventario(unpacked);
    return only(...args);
  };
  return { root, source, dist, unpacked, pack, run, only };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    // Solo los directorios concretos creados por mkdtemp en este test.
    if (!resolve(root).startsWith(prefix) || dirname(root) !== dirname(prefix)) throw new Error('Directorio temporal fuera del ámbito');
    rmSync(root, { recursive: true, force: true });
  }
});

describe('029: smoke comprueba el pack real, además de contar entradas', () => {
  it('acepta manifest y audio idénticos, aunque cambie el formato del JSON', () => {
    const f = fixture();
    put(join(f.pack, 'manifest.json'), JSON.stringify(manifest, null, 2));
    const result = f.run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('PASÓ');
  });

  it('para si la app trae un archivo que el desinstalador no conoce', () => {
    const f = fixture();
    put(join(f.unpacked, 'resources.pak'), 'x');
    expect(f.run().status).toBe(0);
    put(join(f.unpacked, 'nuevo_de_electron.dll'), 'x');
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('nuevo_de_electron.dll');
  });

  it.each(['id', 'file', 'name', 'version'] as const)('rechaza pack viejo con igual cantidad y distinto %s', (field) => {
    const f = fixture();
    const old = structuredClone(manifest);
    if (field === 'version') old.version = '0.1.0';
    else old.entries[0]![field] = field === 'file' ? 'drums/old.wav' : 'old';
    put(join(f.pack, 'drums/old.wav'), Buffer.from([1, 2, 3, 4]));
    put(join(f.pack, 'manifest.json'), JSON.stringify(old));
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('no coincide');
  });

  it('rechaza bytes antiguos con los mismos nombres, manifest y longitud', () => {
    const f = fixture();
    put(join(f.pack, 'drums/kick.wav'), Buffer.from([4, 3, 2, 1]));
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('drums/kick.wav');
    expect(result.stderr).toContain('contenido');
  });

  it('sigue rechazando un audio ausente en el paquete', () => {
    const f = fixture();
    rmSync(join(f.pack, 'drums/kick.wav'));
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('drums/kick.wav');
  });
});

describe('I5: el paquete no lleva nada de más', () => {
  it.each(['resources/sound-library/drums/mio.wav', 'resources/notas.txt', 'locales/fr.pak', 'resources/app.asar.unpacked/node_modules/otro/x.node'])('para si sobra %s', (path) => {
    const f = fixture();
    put(join(f.unpacked, path), 'x');
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`sobra ${path}`);
  });

  it('acepta los sonidos de dentro de un instrumento y lo nativo de la IA', () => {
    const f = fixture();
    const conNotas = { version: '1.0.0', entries: [{ ...manifest.entries[0], samples: [{ file: 'inst/a-24.wav' }] }] };
    for (const dir of [f.source, f.pack]) {
      put(join(dir, 'manifest.json'), JSON.stringify(conNotas));
      put(join(dir, 'inst/a-24.wav'), 'a');
    }
    put(join(f.unpacked, 'resources/app.asar.unpacked/node_modules/onnxruntime-node/bin/x.node'), 'x');
    const result = f.run();
    expect(result.status, result.stderr).toBe(0);
    rmSync(join(f.pack, 'inst/a-24.wav'));
    expect(f.run().stderr).toContain('faltan sonidos');
  });

  it('para si la carpeta ya no es la de su lista, o no la lleva', () => {
    const f = fixture();
    expect(f.only().stderr).toContain('orbit-archivos.txt');
    expect(f.run().status).toBe(0);
    const lista = join(f.unpacked, 'resources/orbit-archivos.txt');
    const entera = readFileSync(lista, 'utf8');
    put(lista, entera.slice(0, entera.lastIndexOf('total')));
    expect(f.only().stderr).toContain('está cortada');
    put(lista, entera);
    put(join(f.unpacked, 'locales/es.pak'), 'puesto después');
    expect(f.only().stderr).toContain('no es la de su lista');
  });
});

describe('030: detección de artefactos sin elegir una versión antigua por orden', () => {
  it('con dos instaladores falla y pide ruta explícita', () => {
    const f = fixture();
    put(join(f.dist, 'Orbit Studio Setup 3.0.0.exe'), 'viejo');
    put(join(f.dist, 'Orbit Studio Setup 4.0.0.exe'), 'nuevo');
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('varios instaladores');
    expect(result.stderr).toContain('explícita');
  });

  it('ruta explícita identifica el instalador aunque haya otros anteriores', () => {
    const f = fixture();
    put(join(f.dist, 'Orbit Studio Setup 3.0.0.exe'), 'viejo');
    const current = join(f.dist, 'Orbit Studio Setup 4.0.0.exe');
    put(current, 'nuevo');
    const result = f.run(f.unpacked, current);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`instalador: ${current}`);
    expect(result.stdout).not.toContain('3.0.0.exe');
  });

  it('una ruta explícita ausente es error, no un smoke exitoso', () => {
    const f = fixture();
    const result = f.run(f.unpacked, join(f.dist, 'missing.exe'));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('instalador');
  });

  it('un solo instalador se identifica, ignorando carpetas con sufijo exe', () => {
    const f = fixture();
    mkdirSync(join(f.dist, '0-carpeta.exe'));
    const current = join(f.dist, 'Orbit Studio Setup.exe');
    put(current, 'instalador');
    const result = f.run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`instalador: ${current}`);
  });

  it('dos unpacked también requieren destino explícito', () => {
    const f = fixture();
    mkdirSync(join(f.dist, 'old-unpacked'));
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('varias carpetas');
    expect(f.run(f.unpacked).status).toBe(0);
  });
});

describe('05-H12: el smoke lee los fusibles del ejecutable', () => {
  it('fusibles por defecto (RunAsNode, NODE_OPTIONS, --inspect vivos) → falla', () => {
    const f = fixture();
    put(join(f.unpacked, 'Orbit Studio.exe'), fakeExe(DEFAULTS));
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('RunAsNode=true');
    expect(result.stderr).toContain('EnableNodeCliInspectArguments=true');
  });

  it('sin cable de fusibles → falla', () => {
    const f = fixture();
    put(join(f.unpacked, 'Orbit Studio.exe'), 'no es electron');
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('fusibles');
  });

  it('endurecido → pasa y lo dice', () => {
    const f = fixture();
    const result = f.run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('RunAsNode=false');
  });

  it('electron-builder.yml declara los mismos fusibles que exige el smoke', () => {
    const yml = readFileSync(new URL('../../apps/desktop/electron-builder.yml', import.meta.url), 'utf8');
    const block = yml.slice(yml.indexOf('electronFuses:'));
    for (const line of ['runAsNode: false', 'enableNodeOptionsEnvironmentVariable: false', 'enableNodeCliInspectArguments: false', 'onlyLoadAppFromAsar: true', 'enableCookieEncryption: true']) {
      expect(block).toContain(line);
    }
  });
});

describe('05-H17: con varios instaladores toma el de la versión actual', () => {
  it('elige Orbit-Studio-Setup-<version>.exe de apps/desktop/package.json', () => {
    const f = fixture();
    put(join(f.root, 'apps/desktop/package.json'), JSON.stringify({ version: '4.0.0' }));
    put(join(f.dist, 'Orbit-Studio-Setup-3.0.0.exe'), 'viejo');
    const current = join(f.dist, 'Orbit-Studio-Setup-4.0.0.exe');
    put(current, 'nuevo');
    const result = f.run();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`instalador: ${current}`);
  });

  it('si ninguno es el de la versión actual, sigue pidiendo ruta explícita', () => {
    const f = fixture();
    put(join(f.root, 'apps/desktop/package.json'), JSON.stringify({ version: '5.0.0' }));
    put(join(f.dist, 'Orbit-Studio-Setup-3.0.0.exe'), 'viejo');
    put(join(f.dist, 'Orbit-Studio-Setup-4.0.0.exe'), 'nuevo');
    const result = f.run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('explícita');
  });
});
