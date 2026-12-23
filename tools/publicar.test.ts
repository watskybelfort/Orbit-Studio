/**
 * INS-03: publicar, sin publicar. `git`, `gh`, `npm` y `npx` son de mentira y apuntan
 * lo que se les pide; el instalador son bytes al azar en una carpeta temporal.
 */
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseManifest, verifyManifest } from '../apps/desktop/src/main/self-update';
import { ENTRADAS, entornoDeOtros, fallosDeFicha, leerClave, leerOpciones, losQueSobran, publicar } from './publicar.mjs';

const pareja = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publica = pareja.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const privada = pareja.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
const buena = { textos: { CompanyName: 'Orbit Studio', FileVersion: '4.1.0' }, nsis: '3.12', dpi: true };

let dir: string;
let clave: string;
let notas: string;
let hechas: string[];
let dichas: string[];
let pedidas: string[];
let estado: { commit: string; main: string; sucio: string; sobra: string; alCompilar: Partial<typeof estado> | null; release: { isDraft: boolean; assets: unknown[] } | null; estropea: boolean; falla: string | null };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orbit-publicar-'));
  clave = join(dir, 'clave.json');
  notas = join(dir, 'notas.md');
  writeFileSync(clave, JSON.stringify({ publicKey: publica, privateKey: privada }));
  writeFileSync(notas, 'Lo nuevo');
  const exe = randomBytes(5000);
  writeFileSync(join(dir, 'Orbit-Studio-Setup-4.1.0.exe'), exe);
  writeFileSync(join(dir, 'Orbit-Studio-Setup-4.1.0.exe.blockmap'), gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums: [createHash('sha256').update(exe).digest('base64').slice(0, 24)], sizes: [5000] }] })));
  hechas = [];
  dichas = [];
  pedidas = [];
  estado = { commit: 'abc', main: 'abc', sucio: '', sobra: '', alCompilar: null, release: null, estropea: false, falla: null };
});

const ordenes = {
  leer(que: string, args: string[]): string {
    pedidas.push(`${que} ${args.join(' ')}`);
    if (que === 'gh') {
      if (!estado.release) throw Object.assign(new Error('gh'), { stderr: 'release not found' });
      return JSON.stringify(estado.release);
    }
    if (args.includes('--ignored')) return estado.sobra;
    if (args[0] === 'status') return estado.sucio;
    if (args[0] === 'rev-parse') return args[1] === 'HEAD' ? estado.commit : estado.main;
    return '';
  },
  hacer(que: string, args: string[]): void {
    const orden = `${basename(que).replace(/\.exe$/, '')} ${args.map((a) => basename(a)).join(' ')}`;
    hechas.push(orden);
    if (orden.startsWith('npm run dist')) Object.assign(estado, estado.alCompilar);
    if (estado.falla && orden.startsWith(estado.falla)) throw new Error('falló');
    if (que === 'gh' && (args[1] === 'create' || args[1] === 'upload')) {
      estado.release = {
        isDraft: true,
        assets: args.filter((a) => a.startsWith(dir) && a !== notas).map((a) => {
          const b = readFileSync(a);
          return { name: basename(a), size: b.length, state: 'uploaded', digest: `sha256:${estado.estropea ? '0' : createHash('sha256').update(b).digest('hex')}` };
        }),
      };
    }
  },
};
const lanza = (args: string[], over: { publica?: string; version?: string } = {}, entorno: Record<string, string> = {}) =>
  publicar(leerOpciones(args, entorno), ordenes, { version: '4.1.0', dist: dir, publica, ficha: () => buena, decir: (l) => void dichas.push(l), ...over });
const verdad = () => ['--de-verdad', '--notas', notas, '--clave', clave];
const web = { ORBIT_WEB_ORIGEN: 'https://orbit.example' };

describe('por defecto, un ensayo', () => {
  it('prepara y firma, y no llama a nada que publique', async () => {
    await lanza(['--clave', clave], {}, web);
    expect(hechas).toEqual(['npm run dist -w desktop', expect.stringMatching(/^node package-smoke\.mjs/)]);
    const texto = readFileSync(join(dir, 'latest.yml'), 'utf8');
    expect(parseManifest(texto)).toMatchObject({ version: '4.1.0', size: 5000 });
    expect(verifyManifest(texto, readFileSync(join(dir, 'latest.yml.sig'), 'utf8').trim(), publica)).toBe(true);
    expect(dichas.join('\n')).not.toContain(privada);
  });

  it('una opción mal escrita no se adivina', () => {
    for (const mal of [['--deverdad'], ['--clave'], ['--notas', '--de-verdad'], ['--de-verdad'], ['--de-verdad', '--sin-empaquetar', '--notas', 'x']]) expect(() => leerOpciones(mal)).toThrow();
    expect(() => leerOpciones([], { ORBIT_WEB_ORIGEN: 'http://x' })).toThrow();
    expect(leerOpciones([]).deVerdad).toBe(false);
  });
});

describe('de verdad', () => {
  it('borrador, comprobar, hacer visible y, al final, la web', async () => {
    await lanza(verdad(), {}, web);
    expect(hechas.map((h) => h.split(' ').slice(0, 3).join(' '))).toEqual(['npm run dist', expect.stringContaining('package-smoke'), 'gh release create', 'gh release edit', 'npm run web:release', 'npm run web:build', expect.stringMatching(/^npx --yes wrangler@\d+\.\d+\.\d+$/)]);
    expect(hechas[2]).toContain('--draft');
    expect(hechas[2]).toContain('latest.yml.sig');
    expect(hechas[3]).toContain('--draft=false');
  });

  it('cada orden de gh dice en qué repositorio, el mismo donde la app busca', async () => {
    await lanza(verdad());
    const app = /UPDATE_REPO = '([^']+)'/.exec(readFileSync(new URL('../apps/desktop/src/main/update-check.ts', import.meta.url), 'utf8'))?.[1];
    const gh = readFileSync(new URL('./publicar.mjs', import.meta.url), 'utf8').match(/\('gh', \[[^\n]*/g) ?? [];
    expect(gh.length).toBeGreaterThan(4);
    for (const orden of gh) expect(orden).toContain('...EN_REPO');
    expect(pedidas.filter((p) => p.startsWith('gh')).every((p) => p.includes(`--repo ${app}`))).toBe(true);
  });

  it('si GitHub no tiene lo mismo, se queda en borrador y no toca la web', async () => {
    estado.estropea = true;
    await expect(lanza(verdad(), {}, web)).rejects.toThrow('sigue en borrador');
    expect(hechas.some((h) => h.includes('--draft=false') || h.includes('web'))).toBe(false);
    // La segunda vez se sigue con ese borrador.
    estado.estropea = false;
    hechas = [];
    await lanza(verdad());
    expect(hechas.filter((h) => h.startsWith('gh')).map((h) => h.split(' ')[2])).toEqual(['upload', 'edit', 'edit']);
  });

  it('si algo no cuadra, se para antes de compilar', async () => {
    for (const [cambio, dice] of [[{ sucio: ' M x' }, 'sin commit'], [{ sobra: '?? packages/sound-library/factory/mio.wav' }, 'git no sigue packages/sound-library/factory/mio.wav'], [{ main: 'otro' }, 'lo último de main'], [{ release: { isDraft: false, assets: [] } }, 'ya está publicada']] as const) {
      estado = { ...estado, sucio: '', sobra: '', main: 'abc', release: null, ...(cambio as object) };
      await expect(lanza(verdad())).rejects.toThrow(dice);
    }
    expect(hechas).toEqual([]);
  });

  it('si algo cambia mientras compila, no se sube', async () => {
    for (const [alCompilar, dice] of [[{ commit: 'otro' }, 'el commit ha cambiado'], [{ sucio: ' M packages/ui/src/App.tsx' }, 'sin commit'], [{ sobra: '!! apps/desktop/resources/x.wav' }, 'git no sigue']] as const) {
      estado = { ...estado, commit: 'abc', sucio: '', sobra: '', alCompilar };
      await expect(lanza(verdad())).rejects.toThrow(dice);
    }
    expect(hechas.some((h) => h.startsWith('gh'))).toBe(false);
  });

  it('de lo que git no sigue, solo se perdona lo que se rehace, y en su sitio', () => {
    const texto = ['!! apps/desktop/dist/latest.yml', '!! apps/desktop/out/main/index.js', '!! apps/desktop/node_modules/x/y.js', '!! packages/ui/node_modules/.vite/z', '!! packages/ui/tsconfig.tsbuildinfo', ' M README.md',
      '?? apps/desktop/resources/nuevo.ico', '!! apps/desktop/.env.local', '!! packages/sound-library/factory/dist/colado.wav', '?? "packages/ui/src/con espacio.ts"', '!! apps/desktop/resources/node_modules/a.js'].join('\r\n');
    expect(losQueSobran(texto)).toEqual(['apps/desktop/resources/nuevo.ico', 'apps/desktop/.env.local', 'packages/sound-library/factory/dist/colado.wav', 'packages/ui/src/con espacio.ts', 'apps/desktop/resources/node_modules/a.js']);
    // Lo suelto en `out` y en `build` también iría dentro: compilar no lo quita.
    const sueltos = ['apps/desktop/out/notas.txt', 'apps/desktop/out/otra/x.js', 'apps/desktop/build/installer.nsh', 'apps/desktop/resources/x.tsbuildinfo'];
    expect(losQueSobran([...sueltos, 'apps/desktop/out/preload/index.cjs', 'apps/desktop/out/renderer/assets/a.js', 'apps/desktop/build/OrbitSetup.exe', 'apps/desktop/tsconfig.tsbuildinfo'].map((r) => `!! ${r}`).join('\n'))).toEqual(sueltos);
    // Las tres carpetas perdonadas se vacían al compilar, y no hay una cuarta.
    const vite = readFileSync(new URL('../apps/desktop/electron.vite.config.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    expect([...vite.matchAll(/outDir: 'out\/(\w+)',\n\s*emptyOutDir: true/g)].map((m) => m[1])).toEqual(['main', 'preload', 'renderer']);
    // Cada carpeta de fuera que nombra electron-builder.yml está vigilada.
    const yml = readFileSync(new URL('../apps/desktop/electron-builder.yml', import.meta.url), 'utf8');
    for (const [, de = ''] of yml.matchAll(/from: \.\.\/\.\.\/(\S+)/g)) expect(ENTRADAS.some((e) => de.startsWith(`${e}/`)), de).toBe(true);
  });

  it('si la web falla, dice que la versión sí salió y cómo repetir solo eso', async () => {
    estado.falla = 'npx';
    await expect(lanza(verdad(), {}, web)).rejects.toThrow('--solo-web');
    estado.falla = null;
    hechas = [];
    await lanza(['--de-verdad', '--solo-web'], {}, web);
    expect(hechas.every((h) => /web|wrangler/.test(h))).toBe(true);
  });

  it('solo la web pasa los mismos controles de git, y perdona el release.json que ella escribe', async () => {
    for (const [cambio, dice] of [[{ sucio: ' M apps/web/src/x.ts' }, 'sin commit'], [{ main: 'otro' }, 'lo último de main'], [{ sobra: '?? apps/web/public/x.html' }, 'git no sigue']] as const) {
      estado = { ...estado, sucio: '', sobra: '', main: 'abc', ...(cambio as object) };
      await expect(lanza(['--de-verdad', '--solo-web'], {}, web)).rejects.toThrow(dice);
    }
    expect(hechas).toEqual([]);
    expect(pedidas.some((p) => p.includes(':(exclude)apps/web/src/datos/release.json') && p.includes('--untracked-files=no'))).toBe(true);
    expect(losQueSobran('!! apps/web/dist/index.html\n!! apps/web/.env.local')).toEqual(['apps/web/.env.local']);
  });

  it('sin clave en la app publica igual, sin firma, y lo dice', async () => {
    await lanza(['--de-verdad', '--notas', notas], { publica: '' });
    expect(hechas.find((h) => h.includes('create'))).not.toContain('.sig');
    expect(dichas.join('\n')).toContain('Sin clave');
    expect(dichas.at(-1)).toContain('ORBIT_WEB_ORIGEN');
  });
});

it('empaquetar nunca publica por su cuenta: con una etiqueta y un token, electron-builder lo haría', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../apps/desktop/package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
  expect(scripts['dist']).toMatch(/electron-builder .*--publish never$/);
});

describe('la clave', () => {
  it('no vale dentro de un repositorio, ni una que no es la pareja, ni a medias', () => {
    expect(leerClave(clave, publica)).not.toBeNull();
    expect(leerClave(null, '')).toBeNull();
    // Como la deja el `>` de PowerShell.
    const json = readFileSync(clave, 'utf8');
    for (const como of [Buffer.from(`\uFEFF${json}`, 'utf16le'), Buffer.from(`\uFEFF${json}`)]) {
      writeFileSync(clave, como);
      expect(leerClave(clave, publica)).not.toBeNull();
    }
    expect(() => leerClave(null, publica)).toThrow('falta la privada');
    expect(() => leerClave(clave, '')).toThrow('falta pegar la pública');
    const otra = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    expect(() => leerClave(clave, otra)).toThrow('no es la pareja');
    const repo = join(dir, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(join(repo, 'a', 'b'), { recursive: true });
    const dentro = join(repo, 'a', 'b', 'clave.json');
    writeFileSync(dentro, readFileSync(clave));
    expect(() => leerClave(dentro, publica)).toThrow('dentro de un repositorio');
  });

  it('lo que se lanza no se entera de dónde está', () => {
    expect(entornoDeOtros({ PATH: 'x', ORBIT_CLAVE_ACTUALIZACIONES: clave, Orbit_Clave_Actualizaciones: clave }, { ORBIT_WEB_ORIGEN: 'y' })).toEqual({ PATH: 'x', ORBIT_WEB_ORIGEN: 'y' });
    const guion = readFileSync(new URL('./publicar.mjs', import.meta.url), 'utf8');
    expect(guion.match(/execFileSync\(/g)).toHaveLength(2);
    expect(guion.match(/env: entornoDeOtros\(process\.env/g)).toHaveLength(2);
  });

  it('ningún error enseña lo que había en el archivo', () => {
    for (const roto of [privada, `{"privateKey": "${privada}"`, JSON.stringify({ privateKey: privada.slice(0, 60) })]) {
      writeFileSync(clave, roto);
      let e: unknown;
      try {
        leerClave(clave, publica);
      } catch (x) {
        e = x;
      }
      const texto = `${(e as Error).message}${(e as Error).stack}${String((e as Error).cause)}`;
      expect(texto).toContain('no es una clave');
      expect(texto).not.toContain(privada.slice(0, 12));
    }
  });
});

it('la ficha del instalador: editor, versión, NSIS y escala', () => {
  expect(fallosDeFicha(buena, '4.1.0')).toEqual([]);
  expect(fallosDeFicha({ textos: { CompanyName: 'GitHub, Inc.', FileVersion: '4.0.0' }, nsis: '3.0.4', dpi: false }, '4.1.0')).toHaveLength(4);
});
