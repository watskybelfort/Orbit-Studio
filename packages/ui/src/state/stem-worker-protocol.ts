/** Mensajes entre `stem-separation.ts` y `stem-worker.ts`. */

import type { StemKind } from './stem-plan';

export type DemucsStems = Record<'drums' | 'bass' | 'other' | 'vocals', [Float32Array, Float32Array]>;

export interface StemWorkerRequest {
  stems: DemucsStems;
  sampleRate: number;
  /** Stems que hay que codificar (los de `stemsToProduce`). */
  kinds: StemKind[];
}

export interface EncodedStem {
  kind: StemKind;
  /** WAV 24 bits estéreo, listo para `recording.save`. */
  wav: Uint8Array;
  peak: number;
  rms: number;
  frames: number;
}

export type StemWorkerResponse =
  | { kind: 'progress'; fraction: number }
  | { kind: 'done'; stems: EncodedStem[] }
  | { kind: 'failed'; error: string };
