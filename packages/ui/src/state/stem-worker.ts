/**
 * Worker de la separación de stems, la parte que corre en el renderer: partir
 * la batería en kick / caja / hats (`splitDrums`) y codificar cada stem a WAV.
 *
 * Sobre un tema de 3 minutos son segundos de FFT y ~200 MB de PCM a WAV; en el
 * hilo de UI congelarían la ventana con la barra de progreso parada. Un worker
 * por trabajo: al terminar se libera su copia del audio.
 */

import { encodeWav, splitDrums } from '@orbit/engine';
import type { StemKind } from './stem-plan';
import type { EncodedStem, StemWorkerRequest, StemWorkerResponse } from './stem-worker-protocol';

interface WorkerScope {
  onmessage: ((e: MessageEvent<StemWorkerRequest>) => void) | null;
  postMessage(message: StemWorkerResponse, transfer?: Transferable[]): void;
  close(): void;
}

const ctx = self as unknown as WorkerScope;

function levels(l: Float32Array, r: Float32Array): { peak: number; rms: number } {
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < l.length; i++) {
    const a = Math.abs(l[i]!);
    const b = Math.abs(r[i]!);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
    sum += l[i]! * l[i]! + r[i]! * r[i]!;
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, 2 * l.length)) };
}

ctx.onmessage = (e) => {
  try {
    const { stems, sampleRate, kinds } = e.data;
    const wantsSplit = kinds.some((k) => k === 'kick' || k === 'snare' || k === 'hats');
    // El split se lleva la mitad del tiempo: su progreso es 0..0.5 y la
    // codificación el resto.
    const split = wantsSplit
      ? splitDrums(stems.drums, { sampleRate, onProgress: (f) => ctx.postMessage({ kind: 'progress', fraction: f * 0.5 }) })
      : null;
    const source = (kind: StemKind): [Float32Array, Float32Array] => {
      switch (kind) {
        case 'vocals': return stems.vocals;
        case 'melody': return stems.other;
        case 'bass': return stems.bass;
        case 'drums': return stems.drums;
        case 'kick': return [split!.kick[0]!, split!.kick[1] ?? split!.kick[0]!];
        case 'snare': return [split!.snare[0]!, split!.snare[1] ?? split!.snare[0]!];
        case 'hats': return [split!.hats[0]!, split!.hats[1] ?? split!.hats[0]!];
      }
    };
    const out: EncodedStem[] = [];
    kinds.forEach((kind, i) => {
      const [l, r] = source(kind);
      const { peak, rms } = levels(l, r);
      out.push({ kind, wav: encodeWav(l, r, sampleRate, 24), peak, rms, frames: l.length });
      ctx.postMessage({ kind: 'progress', fraction: (wantsSplit ? 0.5 : 0) + ((i + 1) / kinds.length) * (wantsSplit ? 0.5 : 1) });
    });
    ctx.postMessage({ kind: 'done', stems: out }, out.map((s) => s.wav.buffer as ArrayBuffer));
  } catch (error) {
    ctx.postMessage({ kind: 'failed', error: error instanceof Error ? error.message : 'No se pudieron preparar los stems.' });
  }
  ctx.close();
};
