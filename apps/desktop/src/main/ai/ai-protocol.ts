/**
 * Mensajes entre el main y el worker de IA (`ai-worker.ts`). Tipados en un
 * solo sitio para que los dos lados no se desincronicen.
 */

import type { AiModelId } from './model-catalog';
import type { DemucsSource, WordStamp } from './inference';

export type AiJobRequest =
  | {
      kind: 'transcribe';
      jobId: string;
      modelRoot: string;
      model: AiModelId;
      language: string | null;
      pcm: Float32Array;
    }
  | {
      kind: 'separate';
      jobId: string;
      modelRoot: string;
      left: Float32Array;
      right: Float32Array;
    };

export type AiWorkerInbound = AiJobRequest | { kind: 'cancel'; jobId: string };

export type AiWorkerOutbound =
  | { kind: 'progress'; jobId: string; fraction: number }
  | {
      kind: 'transcribed';
      jobId: string;
      language: string | null;
      model: AiModelId;
      words: WordStamp[];
    }
  | { kind: 'separated'; jobId: string; stems: Record<DemucsSource, [Float32Array, Float32Array]> }
  | { kind: 'failed'; jobId: string; error: string };
