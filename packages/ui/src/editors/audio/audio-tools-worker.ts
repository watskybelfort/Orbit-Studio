/**
 * Worker de las herramientas del Editor de audio: armonía del tema, curva de
 * tono para la vista de notas y la «Corrección simple». Contrato y razones en
 * `audio-tools-protocol.ts`. Un worker por trabajo.
 */

import { beatsInBar, type Project } from '@orbit/core';
import { correctPitch, detectPitchTrack, harmonyFromAudio, harmonyFromNotes } from '@orbit/engine';
import type { AudioToolRequest, AudioToolResponse } from './audio-tools-protocol';
import { curveFromTrack } from './vocal-notes-model';

interface WorkerScope {
  onmessage: ((e: MessageEvent<AudioToolRequest>) => void) | null;
  postMessage(message: AudioToolResponse, transfer?: Transferable[]): void;
  close(): void;
}

const ctx = self as unknown as WorkerScope;
const post = ctx.postMessage.bind(ctx);

function harmonyOf(project: Project, beat?: { mono: Float32Array; sampleRate: number; firstBeatSec: number }) {
  // El MIDI manda (son las notas exactas); el audio del beat, solo sin MIDI.
  // Es el mismo orden que sigue `tuneToSong`, así lo que se enseña es lo que
  // luego se usa.
  const fromNotes = harmonyFromNotes(project);
  if (fromNotes || !beat) return fromNotes;
  return harmonyFromAudio(beat.mono, beat.sampleRate, {
    bpm: project.tempo,
    firstBeatSec: beat.firstBeatSec,
    beatsPerBar: beatsInBar(project.timeSig),
  });
}

function monoOf(left: Float32Array, right: Float32Array): Float32Array {
  if (left === right) return left;
  const out = new Float32Array(left.length);
  for (let i = 0; i < out.length; i++) out[i] = (left[i]! + right[i]!) * 0.5;
  return out;
}

ctx.onmessage = (e) => {
  const req = e.data;
  try {
    if (req.kind === 'harmony') {
      post({ kind: 'harmony', harmony: harmonyOf(req.project, req.beat) });
    } else if (req.kind === 'curve') {
      const curve = curveFromTrack(detectPitchTrack(monoOf(req.left, req.right), req.sampleRate));
      post({ kind: 'curve', curve }, [curve.cents.buffer]);
    } else {
      const out = correctPitch(req.left, req.right, req.sampleRate, {
        strength: req.options.strength,
        transpose: req.options.transpose,
        ...(req.options.scale ? { scale: req.options.scale } : {}),
      });
      const transfer: Transferable[] = [out.left.buffer];
      if (out.right.buffer !== out.left.buffer) transfer.push(out.right.buffer);
      post({ kind: 'corrected', left: out.left, right: out.right }, transfer);
    }
  } catch (error) {
    post({ kind: 'failed', error: error instanceof Error ? error.message : 'El análisis no pudo con este audio.' });
  }
  ctx.close();
};
