/**
 * Actualizar desde la app (INS-02 y 04): qué se acepta y cómo se baja.
 *
 * Cada versión publica `latest.yml` —versión, archivo, tamaño y SHA-512— y
 * `latest.yml.sig`, su firma ECDSA P-256. La app lleva la clave pública. Sin firma
 * buena no se baja nada, y sin el SHA-512 que dice ese archivo firmado no se
 * instala nada: quien controle la cuenta de GitHub no puede colar un instalador.
 *
 * Se baja solo lo que cambia. NSIS deja una copia del último instalador en la caché
 * de actualizaciones; con el `.blockmap` de la versión instalada y el de la nueva se
 * sabe qué trozos ya se tienen (de la 3.23 a la 3.24, 13,5 de 201,8 MB). Los
 * `.blockmap` no van firmados y no hace falta: si algo no cuadra, el SHA-512 final
 * lo dice y se baja entero.
 *
 * Aquí no hay Electron: el main pone las rutas y la red, y las pruebas ponen un
 * servidor suyo.
 */

import { createHash, createPublicKey, verify } from 'node:crypto';
import { closeSync, createReadStream, fstatSync, openSync, readSync } from 'node:fs';
import { mkdir, open, readdir, rename, stat, statfs, unlink, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export interface UpdateManifest {
  version: string;
  file: string;
  size: number;
  /** Base64, como lo escribe electron-builder. */
  sha512: string;
}

/** Va delante de lo firmado: la misma clave no puede servir para otra cosa. */
export const SIGNATURE_CONTEXT = 'orbit-studio-update-v1\n';
const MAX_INSTALLER = 1_000_000_000;
const FILE_RE = /^Orbit-Studio-Setup-\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?\.exe$/;

/** Lee solo el `latest.yml` que escribimos nosotros. Cualquier otra forma, null. */
export function parseManifest(text: string): UpdateManifest | null {
  const one = (re: RegExp): string | null => {
    const all = [...text.replace(/\r\n/g, '\n').matchAll(re)];
    return all.length === 1 ? all[0]![1]! : null;
  };
  const version = one(/^version: (\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/gm);
  const file = one(/^ {2}- url: (\S+)$/gm);
  const sha512 = one(/^ {4}sha512: ([A-Za-z0-9+/]{86}==)$/gm);
  const size = Number(one(/^ {4}size: (\d{1,12})$/gm) ?? NaN);
  if (!version || !file || !sha512 || !(size > 0 && size <= MAX_INSTALLER)) return null;
  if (!FILE_RE.test(file) || file !== `Orbit-Studio-Setup-${version}.exe`) return null;
  return { version, file, size, sha512 };
}

/** ¿Firmó esto la dueña de la clave? Falso ante cualquier cosa rara. */
export function verifyManifest(text: string, signature: string, publicKey: string): boolean {
  if (publicKey === '') return false;
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return false;
    const sig = Buffer.from(signature.trim(), 'base64');
    return sig.length === 64 && verify('sha256', Buffer.from(SIGNATURE_CONTEXT + text, 'utf8'), { key, dsaEncoding: 'ieee-p1363' }, sig);
  } catch {
    return false;
  }
}

/** ¿Es `a` más nueva que `b`? Una beta va antes que su versión final. Nunca se vuelve atrás. */
export function isNewer(a: string, b: string): boolean {
  const parts = (v: string): number[] => v.split('-')[0]!.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  const [pa, pb] = [a.split('-')[1], b.split('-')[1]];
  if (pa === undefined || pb === undefined) return pa === undefined && pb !== undefined;
  return pa.localeCompare(pb, 'en', { numeric: true }) > 0;
}

// ── Solo lo que cambia ───────────────────────────────────────────────────────

interface BlockMap {
  checksums: string[];
  sizes: number[];
}

export function parseBlockMap(gz: Uint8Array, fileSize: number): BlockMap | null {
  try {
    const raw = JSON.parse(gunzipSync(gz, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8')) as { files?: { offset?: number; checksums?: unknown; sizes?: unknown }[] };
    const f = raw.files?.length === 1 ? raw.files[0] : undefined;
    if (!f || (f.offset ?? 0) !== 0 || !Array.isArray(f.checksums) || !Array.isArray(f.sizes) || f.checksums.length !== f.sizes.length) return null;
    if (!f.sizes.every((n): n is number => Number.isInteger(n) && n > 0) || !f.checksums.every((c): c is string => typeof c === 'string')) return null;
    return f.sizes.reduce((s, n) => s + n, 0) === fileSize ? { checksums: f.checksums, sizes: f.sizes } : null;
  } catch {
    return null;
  }
}

export interface Piece {
  /** De la copia que ya se tiene, o de la red. */
  from: 'old' | 'new';
  /** Dónde empieza en su archivo de origen. */
  start: number;
  length: number;
}

/** Un hueco más corto que esto entre dos trozos nuevos se baja también: otra petición cuesta más. */
const MERGE_GAP = 128 * 1024;

/** Los trozos del instalador nuevo, en orden, y de dónde sale cada uno. */
export function planPieces(old: BlockMap, next: BlockMap, gap = MERGE_GAP): Piece[] {
  const have = new Map<string, number>();
  let at = 0;
  old.checksums.forEach((c, i) => {
    have.set(`${c}:${old.sizes[i]}`, at);
    at += old.sizes[i]!;
  });
  const pieces: (Piece & { to: number })[] = [];
  const add = (from: Piece['from'], start: number, length: number, to: number): void => {
    const last = pieces.at(-1);
    if (last && last.from === from && last.start + last.length === start) last.length += length;
    else pieces.push({ from, start, length, to });
  };
  let to = 0;
  next.checksums.forEach((c, i) => {
    const length = next.sizes[i]!;
    const found = have.get(`${c}:${length}`);
    if (found === undefined) add('new', to, length, to);
    else add('old', found, length, to);
    to += length;
  });
  const merged: (Piece & { to: number })[] = [];
  pieces.forEach((p, i) => {
    const small = p.from === 'old' && p.length < gap && i > 0 && i < pieces.length - 1;
    const piece = small ? { ...p, from: 'new' as const, start: p.to } : { ...p };
    const last = merged.at(-1);
    if (last && last.from === piece.from && last.start + last.length === piece.start) last.length += piece.length;
    else merged.push(piece);
  });
  return merged.map(({ from, start, length }) => ({ from, start, length }));
}

// ── Bajar ────────────────────────────────────────────────────────────────────

export type UpdateFailure = 'signature' | 'network' | 'damaged' | 'space' | 'not-newer' | 'cancelled';
export class UpdateError extends Error {
  constructor(readonly reason: UpdateFailure, detail = '') {
    super(detail ? `${reason}: ${detail}` : reason);
  }
}

export interface UpdateSource {
  /** Dónde están los archivos de una versión, acabado en «/». */
  baseUrl: (version: string) => string;
  publicKey: string;
  current: string;
  /** Carpeta de la caché de actualizaciones (`%LOCALAPPDATA%\@orbitdesktop-updater`). */
  cacheDir: string;
  fetch?: typeof fetch;
  /** Sin recibir nada en este tiempo, se da por cortada. */
  idleMs?: number;
}

export interface ReadyUpdate {
  version: string;
  path: string;
  sha512: string;
  size: number;
}

const SMALL = 64 * 1024;
const MAX_BLOCKMAP = 8 * 1024 * 1024;

export class Updater {
  private readonly fetch: typeof fetch;
  private readonly idleMs: number;

  constructor(private readonly src: UpdateSource) {
    this.fetch = src.fetch ?? fetch;
    this.idleMs = src.idleMs ?? 30_000;
  }

  /** Lee el cuerpo por trozos. Corta si se pasa de `max`, si se para o si se cancela. */
  private async body(url: string, max: number, signal: AbortSignal, onChunk: (c: Uint8Array) => Promise<void> | void, range?: string): Promise<number> {
    const idle = new AbortController();
    const arm = (): NodeJS.Timeout => setTimeout(() => idle.abort(), this.idleMs);
    let timer = arm();
    try {
      const res = await this.fetch(url, { signal: AbortSignal.any([signal, idle.signal]), headers: { 'User-Agent': 'orbit-studio-update', ...(range ? { Range: range } : {}) } });
      if (res.status !== (range ? 206 : 200) || !res.body) {
        await res.body?.cancel().catch(() => undefined);
        throw new UpdateError('network', `respondió ${res.status}`);
      }
      let total = 0;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = arm();
        total += chunk.byteLength;
        if (total > max) throw new UpdateError('damaged', 'llegó más de lo que tocaba');
        await onChunk(chunk);
      }
      return total;
    } catch (e) {
      if (signal.aborted) throw new UpdateError('cancelled');
      if (e instanceof UpdateError) throw e;
      throw isDiskFull(e) ? new UpdateError('space') : new UpdateError('network', e instanceof Error ? e.name : '');
    } finally {
      clearTimeout(timer);
    }
  }

  private async bytes(url: string, max: number, signal: AbortSignal): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    await this.body(url, max, signal, (c) => void chunks.push(c));
    return Buffer.concat(chunks);
  }

  /** El `latest.yml` de esa versión, ya comprobado. */
  async manifest(version: string, signal: AbortSignal): Promise<UpdateManifest> {
    const base = this.src.baseUrl(version);
    const [text, sig] = await Promise.all([this.bytes(`${base}latest.yml`, SMALL, signal), this.bytes(`${base}latest.yml.sig`, SMALL, signal)]);
    if (!verifyManifest(text.toString('utf8'), sig.toString('utf8'), this.src.publicKey)) throw new UpdateError('signature');
    const m = parseManifest(text.toString('utf8'));
    // Firmado y aun así raro, o firmado para otra versión: no se sigue.
    if (!m || m.version !== version) throw new UpdateError('signature', 'no es de esta versión');
    if (!isNewer(m.version, this.src.current)) throw new UpdateError('not-newer');
    return m;
  }

  /** Baja la versión y no la da por buena hasta que su SHA-512 es el firmado. */
  async download(version: string, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<ReadyUpdate> {
    const m = await this.manifest(version, signal);
    const dir = join(this.src.cacheDir, 'pending');
    await mkdir(dir, { recursive: true });
    const path = join(dir, m.file);
    const ready: ReadyUpdate = { version: m.version, path, sha512: m.sha512, size: m.size };
    if (await isIntact(ready)) return ready; // ya se bajó antes
    await cleanPending(this.src.cacheDir);
    const { bavail, bsize } = await statfs(dir);
    if (bavail * bsize < m.size * 1.1) throw new UpdateError('space');

    const part = `${path}.part`;
    const url = this.src.baseUrl(version) + m.file;
    try {
      const small = await this.differential(m, url, part, signal, onProgress).catch((e: unknown) => {
        if (e instanceof UpdateError && (e.reason === 'cancelled' || e.reason === 'space')) throw e;
        return false;
      });
      if (!small) await this.whole(m, url, part, signal, onProgress);
      if (!(await isIntact({ ...ready, path: part }))) throw new UpdateError('damaged');
      await rename(part, path);
      return ready;
    } catch (e) {
      await unlink(part).catch(() => undefined);
      throw e instanceof UpdateError ? e : new UpdateError(isDiskFull(e) ? 'space' : 'network', e instanceof Error ? e.name : '');
    }
  }

  private async whole(m: UpdateManifest, url: string, part: string, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<void> {
    const out = await open(part, 'w');
    try {
      let done = 0;
      await this.body(url, m.size, signal, async (c) => {
        await out.write(c);
        done += c.byteLength;
        onProgress(done, m.size);
      });
    } finally {
      await out.close();
    }
  }

  /** Falso si no se puede: no hay copia de antes, o no cuadra con lo publicado. */
  private async differential(m: UpdateManifest, url: string, part: string, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<boolean> {
    const oldPath = join(this.src.cacheDir, 'installer.exe');
    const oldSize = (await stat(oldPath).catch(() => null))?.size;
    if (!oldSize) return false;
    const { current } = this.src;
    const [a, b] = await Promise.all([
      this.bytes(`${this.src.baseUrl(current)}Orbit-Studio-Setup-${current}.exe.blockmap`, MAX_BLOCKMAP, signal),
      this.bytes(`${url}.blockmap`, MAX_BLOCKMAP, signal),
    ]);
    const old = parseBlockMap(a, oldSize);
    const next = parseBlockMap(b, m.size);
    if (!old || !next) return false;
    const pieces = planPieces(old, next);
    const fresh = pieces.filter((p) => p.from === 'new');
    const total = fresh.reduce((s, p) => s + p.length, 0);
    if (fresh.length > 300 || total > m.size * 0.8) return false; // para eso, entero y de una vez

    let input: FileHandle | null = null;
    const out = await open(part, 'w');
    try {
      input = await open(oldPath, 'r');
      const buffer = Buffer.alloc(1 << 20);
      let done = 0;
      onProgress(0, total);
      for (const p of pieces) {
        if (signal.aborted) throw new UpdateError('cancelled');
        if (p.from === 'old') {
          for (let left = p.length, at = p.start; left > 0; ) {
            const { bytesRead } = await input.read(buffer, 0, Math.min(left, buffer.length), at);
            if (bytesRead === 0) return false;
            await out.write(buffer, 0, bytesRead);
            left -= bytesRead;
            at += bytesRead;
          }
        } else {
          const got = await this.body(url, p.length, signal, async (c) => {
            await out.write(c);
            done += c.byteLength;
            onProgress(done, total);
          }, `bytes=${p.start}-${p.start + p.length - 1}`);
          if (got !== p.length) return false;
        }
      }
    } finally {
      await input?.close();
      await out.close();
    }
    return isIntact({ path: part, sha512: m.sha512, size: m.size });
  }
}

const isDiskFull = (e: unknown): boolean => (e as NodeJS.ErrnoException | null)?.code === 'ENOSPC';

/** Lo mismo que `isIntact`, sin soltar el hilo: para mirarlo y abrirlo sin nada en medio. */
export function isIntactSync(u: Pick<ReadyUpdate, 'path' | 'sha512' | 'size'>): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(u.path, 'r');
    if (fstatSync(fd).size !== u.size) return false;
    const hash = createHash('sha512');
    const chunk = Buffer.allocUnsafe(1 << 20);
    for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) hash.update(chunk.subarray(0, n));
    return hash.digest('base64') === u.sha512;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** ¿Es ese archivo, byte a byte, el que dice el `latest.yml` firmado? */
export async function isIntact(u: Pick<ReadyUpdate, 'path' | 'sha512' | 'size'>): Promise<boolean> {
  try {
    if ((await stat(u.path)).size !== u.size) return false;
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(u.path, { highWaterMark: 1 << 20 })) hash.update(chunk as Buffer);
    return hash.digest('base64') === u.sha512;
  } catch {
    return false;
  }
}

/** Quita los instaladores bajados de antes: solo los nuestros, por su nombre, y solo archivos. */
export async function cleanPending(cacheDir: string): Promise<void> {
  const dir = join(cacheDir, 'pending');
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isFile() && FILE_RE.test(e.name.replace(/\.part$/, ''))) await unlink(join(dir, e.name)).catch(() => undefined);
  }
}
