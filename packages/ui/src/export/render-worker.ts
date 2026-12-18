/**
 * Worker de render offline: corre `renderProject`/`renderStems` FUERA del hilo
 * de la UI y sin `window`. Aquí es donde se compilan y ejecutan los plugins JS
 * del usuario (el kernel usa `new Function`), así que aislarlos aquí les quita el
 * acceso a `window.orbit`, al DOM y a la API del puente; la CSP del documento
 * (que el worker hereda) además corta la exfiltración por red. De paso, el export
 * deja de bloquear la UI.
 *
 * El renderer recoge las entradas privilegiadas (bytes de samples por IPC,
 * fuentes de plugins) y las manda ya listas; aquí solo se hace el cómputo puro.
 */

import { renderChannelStems, renderProject, renderStems } from '@orbit/engine';
import type { CompiledProject, RenderResult } from '@orbit/engine';
import type { SampleData } from '@orbit/engine';
import { trackStemProgress } from './stem-progress';
import { encodeFormat, type EncodeRequest } from './encode-formats';
// lamejs viaja con el worker, no con el chunk principal (05-H5).
import { encodeMp3 } from './mp3';

interface RenderOpts {
  samples?: Map<string, SampleData>;
  plugins?: Map<string, string>;
  sampleRate?: number;
  tailSeconds?: number;
  startBeat?: number;
  endBeat?: number;
  onProgress?: (fraction: number) => void;
}

type Req =
  | { id: number; kind: 'project'; compiled: CompiledProject; opts: RenderOpts }
  | {
      id: number;
      kind: 'stems';
      compiled: CompiledProject;
      trackIndices: number[];
      opts: RenderOpts;
      /** Por pista de mixer (de siempre) o por canal del rack (C-03). */
      by?: 'track' | 'channel';
    }
  | { id: number; kind: 'encode'; req: EncodeRequest };

// El tsconfig usa la lib DOM, así que `self` sale tipado como Window (cuyo
// postMessage no acepta una lista de transferibles). Se castea al scope real del
// worker con lo justo que se usa aquí, sin tocar las libs globales.
interface WorkerScope {
  onmessage: ((e: MessageEvent<Req>) => void) | null;
  addEventListener(type: 'message', listener: (e: MessageEvent<Req>) => void): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
const ctx = self as unknown as WorkerScope;

/**
 * El único canal de vuelta, capturado antes de desarmar el global.
 *
 * Este worker ejecuta el código de los plugins del usuario (el kernel lo compila
 * con `new Function`), así que tiene que valer por sí mismo: el documento puede
 * tener CSP, pero en desarrollo no se instala y la CSP empaquetada permite
 * `connect-src ws:` por la colaboración. Un plugin que abriera un `WebSocket`
 * aquí tendría una salida de red. Se desarman los mismos globales que en
 * `plugin-view-worker.ts`, y se captura `postMessage` para que el host siga
 * recibiendo los renders.
 */
const post = ctx.postMessage.bind(ctx);
const BLOCKED = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'WebTransport',
  'RTCPeerConnection',
  'navigator',
  'importScripts',
  'indexedDB',
  'caches',
  'localStorage',
  'sessionStorage',
  'Worker',
  'SharedWorker',
  'BroadcastChannel',
  'MessageChannel',
  'postMessage',
  'close',
  'location',
];
for (const key of BLOCKED) {
  try {
    Object.defineProperty(self, key, {
      value: undefined,
      writable: false,
      configurable: false,
      enumerable: false,
    });
  } catch {
    // Este motor no deja redefinirla: quedan las demás capas.
  }
}
ctx.onmessage = null;

function transferOf(r: RenderResult): Transferable[] {
  return [r.left.buffer, r.right.buffer];
}

ctx.addEventListener('message', (e: MessageEvent<Req>) => {
  const msg = e.data;
  try {
    if (msg.kind === 'encode') {
      // 04-H3: el códec fuera del hilo de la UI. Los bytes vuelven transferidos.
      const bytes = encodeFormat(msg.req, encodeMp3);
      post({ id: msg.id, ok: true, bytes }, [bytes.buffer]);
      return;
    }
    if (msg.kind === 'project') {
      const result = renderProject(msg.compiled, msg.opts);
      post({ id: msg.id, ok: true, result }, transferOf(result));
      return;
    }
    // stems: un RenderResult por pista; se transfieren todos los buffers.
    // Varias pistas pueden llegar en una sola petición (el llamante decide
    // cuántas por lote — nada de un postMessage, y un structured clone de
    // `samples`, por stem), así que el progreso viaja por mensajes
    // intermedios casados por el mismo `id`: uno al empezar cada pista,
    // derivado del onProgress de `renderStems` (ver stem-progress.ts).
    //
    // `renderStems` aísla el fallo por pista (packages/engine/src/render/offline.ts):
    // una que revienta no tira las demás del mismo lote. Esta petición sigue
    // resolviendo `ok: true` con lo que salió bien en `stems` y lo que falló
    // en `failed` — un lote a medias no es lo mismo que la petición entera
    // fallando (eso sí sería `ok: false`, para un error que no es de una
    // pista sino del propio worker).
    const total = msg.trackIndices.length;
    const onProgress = trackStemProgress(total, (index) => {
      post({ id: msg.id, progress: { index, total } });
    });
    const render = msg.by === 'channel' ? renderChannelStems : renderStems;
    const { results, errors } = render(msg.compiled, msg.trackIndices, { ...msg.opts, onProgress });
    const stems = [...results.entries()].map(([idx, result]) => ({ idx, result }));
    const failed = [...errors.entries()].map(([idx, error]) => ({ idx, error }));
    const transfer = stems.flatMap((s) => transferOf(s.result));
    post({ id: msg.id, ok: true, stems, failed }, transfer);
  } catch (err) {
    post({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
