/**
 * Carpeta local de modelos de IA: qué hay instalado, descargarlo y borrarlo.
 *
 * Vive en el main (el renderer no sale a la red: lo prohíbe la CSP) y sin
 * Electron, para poder probarlo y usarlo desde los scripts de QA. La carpeta
 * tiene la forma que espera transformers.js con `env.localModelPath`:
 * `<root>/<repo>/<archivo>`, así el pipeline de Whisper carga de aquí sin
 * saber que existe una red.
 *
 * Las tres guardas de la descarga:
 * 1. **Solo hosts de Hugging Face y por https**, revalidados en CADA redirect
 *    (se siguen a mano): un redirect a otro sitio corta la descarga.
 * 2. **Tamaño y sha256 fijados** en el catálogo: se cuenta y se hashea mientras
 *    se escribe, y un byte de más corta en el acto (no se confía en el
 *    content-length). Un archivo que no cuadra no llega a su nombre final.
 * 3. **Escritura atómica**: se baja a `.part` y se renombra solo al cuadrar,
 *    así un corte a medias nunca deja un modelo que parezca instalado.
 */

import { tr } from '@orbit/core';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import {
  AI_MODELS,
  isAllowedModelHost,
  modelBytes,
  modelFileUrl,
  type AiModelFile,
  type AiModelId,
  type AiModelSpec,
} from './model-catalog';

const MAX_REDIRECTS = 5;
/** Sin bytes durante este tiempo = la descarga se da por muerta. */
const STALL_MS = 60_000;
const MARKER = '.orbit-model.json';

export interface ModelStatus {
  id: AiModelId;
  installed: boolean;
  /** Bytes ya presentes y completos en disco. */
  bytesPresent: number;
  bytesTotal: number;
}

export interface DownloadProgress {
  id: AiModelId;
  bytesDone: number;
  bytesTotal: number;
  file: string;
}

export interface ModelStore {
  root: string;
  dirOf(id: AiModelId): string;
  status(id: AiModelId): Promise<ModelStatus>;
  download(id: AiModelId, onProgress: (p: DownloadProgress) => void, signal?: AbortSignal): Promise<ModelStatus>;
  remove(id: AiModelId): Promise<ModelStatus>;
}

/** Ruta local de un archivo del catálogo, comprobando que no se sale de su carpeta. */
function localPath(dir: string, file: AiModelFile): string {
  const full = resolve(dir, ...file.path.split('/'));
  if (!full.startsWith(resolve(dir) + sep)) throw new Error(`Ruta de modelo no válida: ${file.path}`);
  return full;
}

async function sizeOf(path: string): Promise<number | null> {
  try {
    const s = await stat(path);
    return s.isFile() ? s.size : null;
  } catch {
    return null;
  }
}

/** El marcador dice qué revisión se instaló; otra revisión = reinstalar. */
async function markerMatches(dir: string, spec: AiModelSpec): Promise<boolean> {
  try {
    const raw = JSON.parse(await readFile(join(dir, MARKER), 'utf8')) as { revision?: unknown };
    return raw.revision === spec.revision;
  } catch {
    return false;
  }
}

/** Abre la respuesta siguiendo los redirects a mano y revalidando el host de cada salto. */
async function openVerified(url: string, signal: AbortSignal): Promise<Response> {
  let current = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedModelHost(current)) throw new Error(`Destino de descarga no permitido: ${current.host}`);
    const res = await fetch(current, { redirect: 'manual', signal, headers: { accept: '*/*' } });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel();
      if (!location) throw new Error(`Redirección sin destino (${res.status})`);
      current = new URL(location, current);
      continue;
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new Error(tr(`Hugging Face respondió ${res.status}`, `Hugging Face responded ${res.status}`));
    }
    return res;
  }
  throw new Error(`Demasiadas redirecciones (>${MAX_REDIRECTS})`);
}

async function downloadFile(
  spec: AiModelSpec,
  file: AiModelFile,
  target: string,
  onBytes: (n: number) => void,
  outer: AbortSignal | undefined,
): Promise<void> {
  const ctrl = new AbortController();
  const abortOuter = () => ctrl.abort(outer?.reason);
  outer?.addEventListener('abort', abortOuter, { once: true });
  let stall: ReturnType<typeof setTimeout> | null = null;
  const armStall = () => {
    if (stall) clearTimeout(stall);
    stall = setTimeout(() => ctrl.abort(new Error(tr('La descarga se quedó parada', 'The download stalled'))), STALL_MS);
  };
  const part = `${target}.part`;
  await mkdir(dirname(target), { recursive: true });
  try {
    armStall();
    const res = await openVerified(modelFileUrl(spec, file), ctrl.signal);
    const hash = createHash('sha256');
    const out = createWriteStream(part);
    let total = 0;
    try {
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        armStall();
        total += value.byteLength;
        if (total > file.size) {
          await reader.cancel();
          throw new Error(`${file.path}: más grande de lo esperado`);
        }
        hash.update(value);
        if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
        onBytes(value.byteLength);
      }
    } finally {
      await new Promise<void>((r, j) => out.end((err?: Error | null) => (err ? j(err) : r())));
    }
    if (total !== file.size) throw new Error(tr(`${file.path}: descarga incompleta (${total} de ${file.size} bytes)`, `${file.path}: incomplete download (${total} of ${file.size} bytes)`));
    const digest = hash.digest('hex');
    if (digest !== file.sha256) throw new Error(tr(`${file.path}: el contenido no coincide con el fijado (sha256)`, `${file.path}: the content doesn't match the pinned one (sha256)`));
    await rename(part, target);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  } finally {
    if (stall) clearTimeout(stall);
    outer?.removeEventListener('abort', abortOuter);
  }
}

export function createModelStore(root: string): ModelStore {
  const dirOf = (id: AiModelId) => join(root, ...AI_MODELS[id].repo.split('/'));

  async function status(id: AiModelId): Promise<ModelStatus> {
    const spec = AI_MODELS[id];
    const dir = dirOf(id);
    const marker = await markerMatches(dir, spec);
    let present = 0;
    let complete = marker;
    for (const file of spec.files) {
      const size = await sizeOf(localPath(dir, file));
      if (size === file.size) present += file.size;
      else complete = false;
    }
    return { id, installed: complete, bytesPresent: present, bytesTotal: modelBytes(spec) };
  }

  /** Descargas en curso por modelo: pedir dos veces la misma devuelve la misma. */
  const inFlight = new Map<AiModelId, Promise<ModelStatus>>();

  function download(
    id: AiModelId,
    onProgress: (p: DownloadProgress) => void,
    signal?: AbortSignal,
  ): Promise<ModelStatus> {
    const running = inFlight.get(id);
    if (running) return running;
    const job = (async () => {
      const spec = AI_MODELS[id];
      const dir = dirOf(id);
      const bytesTotal = modelBytes(spec);
      const sameRevision = await markerMatches(dir, spec);
      if (!sameRevision) await rm(join(dir, MARKER), { force: true });
      let bytesDone = 0;
      for (const file of spec.files) {
        const target = localPath(dir, file);
        // Un archivo de la MISMA revisión con su tamaño exacto ya se verificó
        // al bajarlo (solo llega a su nombre final si cuadra el sha256).
        if (sameRevision && (await sizeOf(target)) === file.size) {
          bytesDone += file.size;
          onProgress({ id, bytesDone, bytesTotal, file: file.path });
          continue;
        }
        await rm(target, { force: true });
        await downloadFile(spec, file, target, (n) => {
          bytesDone += n;
          onProgress({ id, bytesDone, bytesTotal, file: file.path });
        }, signal);
      }
      await writeFile(join(dir, MARKER), JSON.stringify({ revision: spec.revision, repo: spec.repo }), 'utf8');
      return status(id);
    })().finally(() => inFlight.delete(id));
    inFlight.set(id, job);
    return job;
  }

  async function remove(id: AiModelId): Promise<ModelStatus> {
    if (inFlight.has(id)) throw new Error(tr('Ese modelo se está descargando', 'That model is already downloading'));
    await rm(dirOf(id), { recursive: true, force: true });
    return status(id);
  }

  return { root, dirOf, status, download, remove };
}
