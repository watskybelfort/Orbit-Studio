/**
 * INS-02 y 04: la actualización, contra un servidor de verdad en esta máquina y con
 * claves hechas para la prueba. Ningún instalador se ejecuta: son bytes al azar.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Updater, UpdateError, cleanPending, isIntact, isNewer, parseBlockMap, parseManifest, planPieces, verifyManifest, SIGNATURE_CONTEXT } from '../src/main/self-update';
import { UPDATE_PUBLIC_KEY } from '../src/main/update-key';

const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pub = (k: KeyObject) => k.export({ format: 'der', type: 'spki' }).toString('base64');
const signed = (text: string, key = pair.privateKey, context = SIGNATURE_CONTEXT) =>
  sign('sha256', Buffer.from(context + text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');

const BLOCK = 64 * 1024;
const sha = (b: Buffer) => createHash('sha512').update(b).digest('base64');
const yml = (version: string, b: Buffer, file = `Orbit-Studio-Setup-${version}.exe`) =>
  `version: ${version}\nfiles:\n  - url: ${file}\n    sha512: ${sha(b)}\n    size: ${b.length}\npath: ${file}\nsha512: ${sha(b)}\nreleaseDate: '2027-01-01T00:00:00.000Z'\n`;
const blockmap = (b: Buffer) => {
  const checksums: string[] = [];
  const sizes: number[] = [];
  for (let i = 0; i < b.length; i += BLOCK) {
    const c = b.subarray(i, i + BLOCK);
    checksums.push(createHash('sha256').update(c).digest('base64').slice(0, 24));
    sizes.push(c.length);
  }
  return gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums, sizes }] }));
};

// La nueva es la vieja con dos trozos cambiados y algo más al final.
const oldExe = randomBytes(BLOCK * 60);
const newExe = Buffer.concat([oldExe.subarray(0, BLOCK * 10), randomBytes(BLOCK * 2), oldExe.subarray(BLOCK * 12, BLOCK * 40), randomBytes(BLOCK), oldExe.subarray(BLOCK * 41), randomBytes(5000)]);

let files: Record<string, Buffer | string>;
let asked: { path: string; range?: string; bytes: number }[];
let server: Server;
let base: string;
let tweak: ((req: IncomingMessage, res: ServerResponse) => boolean) | null;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (tweak?.(req, res)) return;
    const body = files[req.url ?? ''];
    if (body === undefined) return void res.writeHead(404).end();
    const all = Buffer.from(body);
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    const out = m ? all.subarray(Number(m[1]), Number(m[2]) + 1) : all;
    asked.push({ path: req.url!, range: req.headers.range, bytes: out.length });
    res.writeHead(m ? 206 : 200, { 'content-length': out.length }).end(out);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

let cacheDir: string;
beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), 'orbit-actualizar-'));
  asked = [];
  tweak = null;
  const text = yml('4.1.0', newExe);
  files = {
    '/v4.1.0/latest.yml': text,
    '/v4.1.0/latest.yml.sig': `${signed(text)}\n`,
    '/v4.1.0/Orbit-Studio-Setup-4.1.0.exe': newExe,
    '/v4.1.0/Orbit-Studio-Setup-4.1.0.exe.blockmap': blockmap(newExe),
    '/v4.0.0/Orbit-Studio-Setup-4.0.0.exe.blockmap': blockmap(oldExe),
  };
});

const updater = (over: Partial<ConstructorParameters<typeof Updater>[0]> = {}) =>
  new Updater({ baseUrl: (v) => `${base}/v${v}/`, publicKey: pub(pair.publicKey), current: '4.0.0', cacheDir, idleMs: 1500, ...over });
const get = (u = updater(), version = '4.1.0', signal = new AbortController().signal, seen: [number, number][] = []) => u.download(version, signal, (d, t) => seen.push([d, t]));
const reason = (p: Promise<unknown>) => p.then(() => 'bien', (e: unknown) => (e instanceof UpdateError ? e.reason : String(e)));
const exeAsked = () => asked.filter((a) => a.path.endsWith('.exe'));

describe('qué se acepta', () => {
  it('sin firma buena no se baja ni un byte del instalador', async () => {
    const text = files['/v4.1.0/latest.yml'] as string;
    for (const bad of [signed(text, other.privateKey), signed(text, pair.privateKey, ''), signed(`${text} `), '', 'x'.repeat(88)]) {
      files['/v4.1.0/latest.yml.sig'] = bad;
      expect(await reason(get())).toBe('signature');
    }
    expect(exeAsked()).toEqual([]);
    expect(existsSync(join(cacheDir, 'pending'))).toBe(false);
  });

  it('sin clave pública, nada vale: la función está apagada', async () => {
    expect(await reason(get(updater({ publicKey: '' })))).toBe('signature');
    // La que va en el repo: vacía, o una P-256 de verdad.
    if (UPDATE_PUBLIC_KEY !== '') expect(Buffer.from(UPDATE_PUBLIC_KEY, 'base64')).toHaveLength(91);
  });

  it('un latest.yml de otra versión, aunque esté bien firmado, no pasa', async () => {
    const old = yml('4.0.5', oldExe);
    files['/v4.1.0/latest.yml'] = old;
    files['/v4.1.0/latest.yml.sig'] = signed(old);
    expect(await reason(get())).toBe('signature');
  });

  it('nunca vuelve atrás ni reinstala la misma', async () => {
    expect(await reason(get(updater({ current: '4.1.0' })))).toBe('not-newer');
    expect(await reason(get(updater({ current: '4.2.0' })))).toBe('not-newer');
    expect([isNewer('4.10.0', '4.9.9'), isNewer('4.1.0', '4.1.0-beta.2'), isNewer('4.1.0-beta.10', '4.1.0-beta.2')]).toEqual([true, true, true]);
    expect([isNewer('4.1.0-beta.1', '4.1.0'), isNewer('4.0.0', '4.0.0')]).toEqual([false, false]);
  });

  it('solo entiende el archivo que escribimos nosotros', () => {
    const good = yml('4.1.0', newExe);
    expect(parseManifest(good)).toMatchObject({ version: '4.1.0', size: newExe.length });
    expect(parseManifest(good.replaceAll('\n', '\r\n'))?.version).toBe('4.1.0');
    for (const bad of ['', 'version: 4.1.0', `${good}version: 9.9.9\n`, yml('4.1.0', newExe, '../../x.exe'), yml('4.1.0', newExe, 'https://otra.web/x.exe'), yml('4.1.0', newExe, 'Orbit-Studio-Setup-4.2.0.exe'), good.replace(/size: \d+/, 'size: 0')]) {
      expect(parseManifest(bad)).toBeNull();
    }
    expect(verifyManifest(good, signed(good), 'no es una clave')).toBe(false);
  });
});

describe('cómo se baja', () => {
  it('con la copia de antes, solo lo que cambia, y queda idéntico', async () => {
    writeFileSync(join(cacheDir, 'installer.exe'), oldExe);
    const seen: [number, number][] = [];
    const ready = await get(updater(), '4.1.0', new AbortController().signal, seen);
    expect(readFileSync(ready.path).equals(newExe)).toBe(true);
    const bytes = exeAsked().reduce((s, a) => s + a.bytes, 0);
    expect(exeAsked().every((a) => a.range)).toBe(true);
    expect(bytes).toBe(BLOCK * 3 + 5000);
    expect(seen.at(-1)).toEqual([bytes, bytes]);
    expect(seen.every(([d], i) => i === 0 || d >= seen[i - 1]![0])).toBe(true);
    // Otra vez: ya está, no se baja nada.
    asked = [];
    expect((await get()).path).toBe(ready.path);
    expect(exeAsked()).toEqual([]);
  });

  it('sin copia, o si no es la que se publicó, entero', async () => {
    expect(readFileSync((await get()).path).equals(newExe)).toBe(true);
    expect(exeAsked().map((a) => a.range)).toEqual([undefined]);
    // Mismo tamaño, otros bytes: el trozo cambia, el SHA-512 no cuadra, y se baja entero.
    await cleanPending(cacheDir);
    asked = [];
    const spoiled = Buffer.from(oldExe);
    spoiled[5]! ^= 1;
    writeFileSync(join(cacheDir, 'installer.exe'), spoiled);
    expect(readFileSync((await get()).path).equals(newExe)).toBe(true);
    expect(exeAsked().at(-1)?.range).toBeUndefined();
  });

  it('un servidor que no sabe mandar trozos tampoco lo rompe', async () => {
    writeFileSync(join(cacheDir, 'installer.exe'), oldExe);
    tweak = (req) => void delete req.headers.range as unknown as boolean;
    expect(readFileSync((await get()).path).equals(newExe)).toBe(true);
  });

  it('un instalador cambiado no se queda en el disco', async () => {
    const evil = Buffer.from(newExe);
    evil[100]! ^= 1;
    files['/v4.1.0/Orbit-Studio-Setup-4.1.0.exe'] = evil;
    expect(await reason(get())).toBe('damaged');
    files['/v4.1.0/Orbit-Studio-Setup-4.1.0.exe'] = Buffer.concat([newExe, Buffer.from('de más')]);
    expect(await reason(get())).toBe('damaged');
    expect(readdirSync(join(cacheDir, 'pending'))).toEqual([]);
  });

  it('si se corta, se para o se cancela, lo dice y no deja nada a medias', async () => {
    tweak = (req, res) => {
      if (!req.url!.endsWith('.exe')) return false;
      res.writeHead(200, { 'content-length': newExe.length });
      res.write(newExe.subarray(0, 1000)); // y calla
      return true;
    };
    expect(await reason(get(updater({ idleMs: 150 })))).toBe('network');
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    expect(await reason(get(updater(), '4.1.0', stop.signal))).toBe('cancelled');
    tweak = null;
    delete files['/v4.1.0/latest.yml.sig'];
    expect(await reason(get())).toBe('network');
    expect(readdirSync(join(cacheDir, 'pending'))).toEqual([]);
  });

  it('se comprueba otra vez antes de abrirlo', async () => {
    const ready = await get();
    expect(await isIntact(ready)).toBe(true);
    const b = readFileSync(ready.path);
    b[0]! ^= 1;
    writeFileSync(ready.path, b);
    expect(await isIntact(ready)).toBe(false);
  });
});

describe('las piezas', () => {
  it('los huecos cortos se bajan con lo de al lado, y todo suma el archivo entero', () => {
    const old = parseBlockMap(blockmap(oldExe), oldExe.length)!;
    const next = parseBlockMap(blockmap(newExe), newExe.length)!;
    const pieces = planPieces(old, next);
    expect(pieces.reduce((s, p) => s + p.length, 0)).toBe(newExe.length);
    expect(Buffer.concat(pieces.map((p) => (p.from === 'old' ? oldExe : newExe).subarray(p.start, p.start + p.length))).equals(newExe)).toBe(true);
    expect(planPieces({ checksums: ['a', 'b', 'c'], sizes: [9, 9, 9] }, { checksums: ['x', 'b', 'y'], sizes: [9, 9, 9] })).toEqual([{ from: 'new', start: 0, length: 27 }]);
    expect(parseBlockMap(blockmap(oldExe), oldExe.length + 1)).toBeNull();
    expect(parseBlockMap(Buffer.from('no es gzip'), 10)).toBeNull();
  });

  it('limpiar solo quita instaladores nuestros', async () => {
    const dir = join(cacheDir, 'pending');
    mkdirSync(join(dir, 'Orbit-Studio-Setup-1.0.0.exe'), { recursive: true });
    for (const n of ['Orbit-Studio-Setup-4.0.1.exe', 'Orbit-Studio-Setup-4.0.2.exe.part', 'cancion.wav', 'otro.exe']) writeFileSync(join(dir, n), 'x');
    writeFileSync(join(cacheDir, 'installer.exe'), 'x');
    await cleanPending(cacheDir);
    expect(readdirSync(dir).sort()).toEqual(['Orbit-Studio-Setup-1.0.0.exe', 'cancion.wav', 'otro.exe']);
    expect(existsSync(join(cacheDir, 'installer.exe'))).toBe(true);
  });
});
