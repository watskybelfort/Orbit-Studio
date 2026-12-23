/**
 * Los audios que viajan con el proyecto.
 *
 * Un `.orbit` no lleva audio: nombra las tomas como `recording:<archivo>`, los
 * sonidos de una carpeta propia como `user:<ruta>` y los de un pack generado
 * como `pack:<pack>/<archivo>`. En otro PC (o en otro perfil) nada de eso está,
 * y la voz faltaba. Aquí viven las tres piezas de disco que lo arreglan, sin
 * Electron para poder probarlas contra carpetas temporales:
 *
 * - `writeProjectFolder`: «Guardar con sus audios». Una carpeta NUEVA con el
 *   `.orbit` y, al lado, `Audios/`. En esa copia todo lo que no es de fábrica
 *   queda como `recording:<nombre con su sha1>`: el formato es el de siempre
 *   (una versión anterior la abre), y no viaja ninguna ruta de este PC.
 * - `bringProjectAudios`: al abrir un `.orbit` con `Audios/` al lado, copia al
 *   almacén de grabaciones lo que falte. Desde ahí el proyecto es uno normal.
 * - `findMissingAudios`: «Buscar carpeta…», para cuando los archivos están en
 *   algún sitio pero no al lado.
 *
 * Un `.orbit` puede venir de cualquiera, así que nada de lo que dice se cree:
 * los nombres se validan enteros (no se «arreglan»), nada se lee ni se escribe
 * fuera de la carpeta elegida ni a través de un enlace, los tamaños tienen
 * tope, y si el archivo no da el sha1 que el proyecto anota, no entra. Nunca se
 * pisa ni se borra un archivo que no haya escrito esta misma operación.
 */

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { tr } from '@orbit/core';
import { writeFileAtomic } from './atomic-write';
import { isRealPathWithin } from './path-guard';
import { sanitizeRecordingName } from './recording-store';

/** La carpeta de los audios, al lado del `.orbit`. */
export const AUDIOS_DIR = 'Audios';
/** Lo mismo que se puede soltar o registrar como sonido propio. */
export const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set(['.wav', '.mp3', '.ogg', '.flac']);
/** Una hora de WAV estéreo flotante a 48 kHz son 1,3 GB; más que eso no es una toma. */
export const MAX_AUDIO_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_AUDIO_FILES = 2000;
/** Topes de «Buscar carpeta…»: elegir `C:\` no puede dejar la app buscando una hora. */
export const SEARCH_LIMITS = { depth: 8, entries: 50_000, hashBytes: 8 * 1024 * 1024 * 1024 };

const RECORDING = 'recording:';
const FACTORY = 'factory:';
const SHA1 = /^[0-9a-f]{40}$/;

export interface AudioRef {
  id: string;
  path: string;
  hash: string;
}

/**
 * ¿Es un nombre de archivo de audio y nada más? Sin carpetas, sin `..`, sin
 * flujos alternativos (`a.wav:b`), sin caracteres de control y con extensión de
 * audio. Tiene que ser ya el nombre que el almacén usaría, letra por letra.
 */
export function isAudioFileName(name: string): boolean {
  if (name.length === 0 || name.length > 255 || name.startsWith('.')) return false;
  if ([...name].some((c) => c.charCodeAt(0) < 32)) return false;
  return sanitizeRecordingName(name) === name && AUDIO_EXTENSIONS.has(extname(name).toLowerCase());
}

/** El sha1 que un nombre por contenido lleva al final («Voz <sha1>.wav»), o null. */
export function hashInName(name: string): string | null {
  return /(?:^|[^0-9a-f])([0-9a-f]{40})\.[a-z0-9]+$/i.exec(name)?.[1]?.toLowerCase() ?? null;
}

/** Los sha1 con los que el contenido tiene que casar. Vacío = el proyecto no lo anotó (muy antiguo). */
function expectedHashes(ref: AudioRef, name: string | null): string[] {
  const inName = name === null ? null : hashInName(name);
  return [...new Set([...(SHA1.test(ref.hash) ? [ref.hash] : []), ...(inName ? [inName] : [])])];
}

/** Los audios que nombra un `.orbit`, sin fiarse de su forma. Los de fábrica viajan con la app. */
export function audioRefsOf(project: unknown): AudioRef[] {
  const samples = (project as { samples?: unknown } | null)?.samples;
  if (typeof samples !== 'object' || samples === null) return [];
  const out: AudioRef[] = [];
  for (const [id, raw] of Object.entries(samples)) {
    const ref = raw as { path?: unknown; hash?: unknown } | null;
    if (typeof ref?.path !== 'string' || ref.path.startsWith(FACTORY)) continue;
    out.push({ id, path: ref.path, hash: typeof ref.hash === 'string' ? ref.hash : '' });
    if (out.length >= MAX_AUDIO_FILES) break;
  }
  return out;
}

export async function sha1OfFile(path: string): Promise<string> {
  const hash = createHash('sha1');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Tamaño de un archivo de verdad (ni enlace ni carpeta) dentro del tope, o null. */
async function audioSize(path: string): Promise<number | null> {
  try {
    const info = await lstat(path);
    return info.isFile() && info.size > 0 && info.size <= MAX_AUDIO_BYTES ? info.size : null;
  } catch {
    return null;
  }
}

/**
 * Copia un audio a `dir` y devuelve su nombre, o null si el contenido no es el
 * esperado. Se comprueba la COPIA, no el original: lo que se midió es lo que
 * queda. El destino aparece entero o no aparece (temporal + `rename`).
 */
async function copyChecked(
  source: string,
  dir: string,
  nameFor: (sha1: string) => string,
  expected: readonly string[],
): Promise<string | null> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.orbit-${randomUUID()}.tmp`);
  try {
    await copyFile(source, tmp);
    const sha1 = await sha1OfFile(tmp);
    const name = nameFor(sha1);
    const target = resolve(dir, name);
    if (expected.some((h) => h !== sha1) || !isAudioFileName(name) || !(await isRealPathWithin(target, dir))) {
      await rm(tmp, { force: true });
      return null;
    }
    await rename(tmp, target);
    return name;
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

const contentName = (sha1: string, from: string) => `importado-${sha1}${extname(from).toLowerCase()}`;

// ── Guardar con sus audios ───────────────────────────────────────────────────

/** Nombre de carpeta a partir del título: válido en Windows y sin sorpresas. */
export function projectFolderName(title: string): string {
  const clean = [...title.replace(/[<>:"/\\|?*]/g, '-')]
    .filter((c) => c.charCodeAt(0) >= 32)
    .slice(0, 80)
    .join('')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  if (clean === '') return tr('Proyecto', 'Project');
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean;
}

/** Crea la carpeta con ese nombre o el siguiente libre. Nunca entra en una que ya estaba. */
async function newFolder(parent: string, name: string): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const dir = join(parent, n === 1 ? name : `${name} (${n})`);
    try {
      await mkdir(dir);
      return dir;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  throw new Error(tr('Ya hay demasiadas copias de ese proyecto en la carpeta.', 'There are too many copies of that project in the folder.'));
}

export interface ProjectFolder {
  /** El `.orbit` escrito. */
  path: string;
  audios: number;
  /** Ids de los que no se encontraron aquí: la copia va sin ellos. */
  missing: string[];
}

/**
 * Escribe `<parent>/<título>/<título>.orbit` y `<título>/Audios/`.
 *
 * `resolveAudio` da la ruta REAL de un `SampleRef.path` ya pasada por la guarda
 * de su almacén, o null. El `.orbit` va el último: si algo falla a medias no
 * queda un proyecto que parezca bueno, y se retira lo escrito, archivo a archivo.
 */
export async function writeProjectFolder(opts: {
  parent: string;
  title: string;
  json: string;
  resolveAudio: (path: string) => Promise<string | null>;
}): Promise<ProjectFolder> {
  const project = JSON.parse(opts.json) as { samples?: Record<string, { path: string }> };
  const refs = audioRefsOf(project);
  const name = projectFolderName(opts.title);
  const dir = await newFolder(opts.parent, name);
  const audios = join(dir, AUDIOS_DIR);
  const written = new Set<string>();
  const missing: string[] = [];
  const done = new Map<string, string>();
  try {
    for (const ref of refs) {
      let file = done.get(ref.path) ?? null;
      if (file === null) {
        const source = await opts.resolveAudio(ref.path);
        if (source !== null && (await audioSize(source)) !== null) {
          const own = ref.path.startsWith(RECORDING) ? ref.path.slice(RECORDING.length) : null;
          // Se queda con su nombre si ese nombre ya dice su contenido; si no,
          // uno que lo diga: en el otro PC puede haber otra «Toma 1.wav».
          file = await copyChecked(
            source,
            audios,
            (sha1) => (own !== null && isAudioFileName(own) && hashInName(own) === sha1 ? own : contentName(sha1, source)),
            [],
          );
        }
      }
      if (file === null) {
        missing.push(ref.id);
        // Aunque falte, la ruta de una carpeta de este PC no sale de aquí.
        if (!ref.path.startsWith(RECORDING)) project.samples![ref.id]!.path = `${RECORDING}${lostName(ref)}`;
        continue;
      }
      done.set(ref.path, file);
      written.add(join(audios, file));
      project.samples![ref.id]!.path = `${RECORDING}${file}`;
    }
    const path = join(dir, `${name}.orbit`);
    await writeFileAtomic(path, JSON.stringify(project, null, 1), 'utf8');
    return { path, audios: written.size, missing };
  } catch (err) {
    for (const file of written) await rm(file, { force: true }).catch(() => undefined);
    // `rmdir` solo quita carpetas vacías: si hay algo que no es nuestro, se quedan.
    await rmdir(audios).catch(() => undefined);
    await rmdir(dir).catch(() => undefined);
    throw err;
  }
}

/** El nombre de archivo de un `SampleRef.path`, venga del sistema que venga. */
function fileNameOf(path: string): string {
  return path.slice(path.indexOf(':') + 1).split(/[\\/]/).pop() ?? '';
}

/** Nombre con el que buscarlo después: el de su contenido, o el de su archivo. */
function lostName(ref: AudioRef): string {
  const file = fileNameOf(ref.path);
  const ext = AUDIO_EXTENSIONS.has(extname(file).toLowerCase()) ? file : 'audio.wav';
  return SHA1.test(ref.hash) ? contentName(ref.hash, ext) : sanitizeRecordingName(ext);
}

// ── Al abrir ─────────────────────────────────────────────────────────────────

/**
 * Trae al almacén lo que el `.orbit` pide, no está y sí viene en su `Audios/`.
 * Devuelve cuántos trajo. Un archivo que no pasa las comprobaciones se queda
 * donde está y el proyecto lo dirá como audio que falta.
 */
export async function bringProjectAudios(opts: {
  orbitPath: string;
  json: string;
  recordingsDir: string;
  /** ¿Está ya en el almacén? */
  has: (file: string) => Promise<boolean>;
}): Promise<number> {
  const home = dirname(opts.orbitPath);
  const audios = join(home, AUDIOS_DIR);
  try {
    if (!(await lstat(audios)).isDirectory()) return 0; // ni enlace ni archivo
  } catch {
    return 0; // un `.orbit` normal
  }
  if (!(await isRealPathWithin(audios, home))) return 0;
  let project: unknown;
  try {
    project = JSON.parse(opts.json);
  } catch {
    return 0; // de decir que no es un proyecto se encarga quien lo abre
  }
  let brought = 0;
  for (const ref of audioRefsOf(project)) {
    if (!ref.path.startsWith(RECORDING)) continue;
    const name = ref.path.slice(RECORDING.length);
    if (!isAudioFileName(name)) continue;
    const source = join(audios, name);
    if ((await audioSize(source)) === null || !(await isRealPathWithin(source, audios))) continue;
    if (await opts.has(name)) continue;
    if ((await copyChecked(source, opts.recordingsDir, () => name, expectedHashes(ref, name))) !== null) brought++;
  }
  return brought;
}

// ── Buscar carpeta… ──────────────────────────────────────────────────────────

export interface FoundAudios {
  /** Con el `path` que debe llevar ahora el sample (el mismo, si era una grabación). */
  found: { id: string; path: string }[];
  /** Ids con un archivo del mismo nombre pero de otro audio: no se usan. */
  different: string[];
}

/** Los archivos de audio de una carpeta, sin seguir enlaces y con tope. */
async function listAudio(dir: string, limits: typeof SEARCH_LIMITS): Promise<string[]> {
  const files: string[] = [];
  let seen = 0;
  // A lo ancho: con el tope a la vista, lo cercano a la carpeta elegida va primero.
  let level = [dir];
  for (let depth = 0; depth <= limits.depth && level.length > 0; depth++) {
    const next: string[] = [];
    for (const d of level) {
      const items = await readdir(d, { withFileTypes: true }).catch(() => []);
      for (const item of items) {
        if (++seen > limits.entries) return files;
        if (item.isSymbolicLink()) continue;
        const full = join(d, item.name);
        if (item.isDirectory()) next.push(full);
        else if (item.isFile() && AUDIO_EXTENSIONS.has(extname(item.name).toLowerCase())) files.push(full);
      }
    }
    level = next;
  }
  return files;
}

/**
 * Busca los audios que faltan en una carpeta y los copia al almacén.
 *
 * Primero por nombre; los que sigan faltando, por contenido (un WAV renombrado
 * sigue siendo esa toma). Con sha1 anotado, el nombre no basta: otra «Voz.wav»
 * en el sitio de la voz es peor que ninguna.
 */
export async function findMissingAudios(opts: {
  dir: string;
  refs: readonly AudioRef[];
  recordingsDir: string;
  limits?: typeof SEARCH_LIMITS;
}): Promise<FoundAudios> {
  const limits = opts.limits ?? SEARCH_LIMITS;
  const files = await listAudio(opts.dir, limits);
  const byName = new Map<string, string[]>();
  for (const f of files) {
    const key = fileNameOf(`:${f}`).toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), f]);
  }
  const hashes = new Map<string, string | null>();
  let budget = limits.hashBytes;
  const hashOf = async (file: string): Promise<string | null> => {
    const known = hashes.get(file);
    if (known !== undefined) return known;
    const size = await audioSize(file);
    let sha1: string | null = null;
    if (size !== null && size <= budget) {
      budget -= size;
      sha1 = await sha1OfFile(file).catch(() => null);
    }
    hashes.set(file, sha1);
    return sha1;
  };

  const result: FoundAudios = { found: [], different: [] };
  const take = async (ref: AudioRef, source: string): Promise<boolean> => {
    const own = ref.path.startsWith(RECORDING) ? ref.path.slice(RECORDING.length) : null;
    const keep = own !== null && isAudioFileName(own);
    // Con su nombre de siempre el proyecto no cambia; lo de una carpeta propia
    // pasa al almacén, y así la próxima vez ya no depende de esa carpeta.
    const name = await copyChecked(source, opts.recordingsDir, (sha1) => (keep ? own : contentName(sha1, source)), expectedHashes(ref, own));
    if (name === null) return false;
    result.found.push({ id: ref.id, path: `${RECORDING}${name}` });
    return true;
  };

  const pending: AudioRef[] = [];
  for (const ref of opts.refs.slice(0, MAX_AUDIO_FILES)) {
    const own = fileNameOf(ref.path);
    const expected = expectedHashes(ref, own);
    const candidates = byName.get(own.toLowerCase()) ?? [];
    let done = false;
    for (const file of candidates) {
      const sha1 = await hashOf(file);
      if (sha1 === null || expected.some((h) => h !== sha1)) continue;
      if ((done = await take(ref, file))) break;
    }
    if (done) continue;
    if (candidates.length > 0) result.different.push(ref.id);
    if (expected.length === 1) pending.push(ref);
  }
  for (const file of pending.length > 0 ? files : []) {
    const sha1 = await hashOf(file);
    if (sha1 === null) continue;
    for (const ref of pending.filter((r) => expectedHashes(r, fileNameOf(r.path))[0] === sha1)) {
      if (!(await take(ref, file))) continue;
      pending.splice(pending.indexOf(ref), 1);
      result.different = result.different.filter((id) => id !== ref.id);
    }
    if (pending.length === 0) break;
  }
  return result;
}
