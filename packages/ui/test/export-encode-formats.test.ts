/**
 * 04-H3 y 05-H5: los códecs del export en el worker, lamejs fuera del chunk
 * principal y Opus sin la copia en Float64Array.
 */

import { describe, expect, it } from 'vitest';
import { encodeOpusFile } from '@orbit/engine';
import { encodeFormat, interleaveStereo } from '../src/export/encode-formats';
import { readSource } from './read-source';

function tone(n: number, sr: number): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / sr);
    right[i] = 0.3 * Math.sin((2 * Math.PI * 330 * i) / sr);
  }
  return { left, right };
}

describe('codificar formatos', () => {
  it('Opus entrelazado en float32 sale idéntico al de antes en float64', () => {
    const { left, right } = tone(48000 / 2, 48000);
    const pcm64 = new Float64Array(left.length * 2);
    for (let i = 0; i < left.length; i++) {
      pcm64[i * 2] = left[i]!;
      pcm64[i * 2 + 1] = right[i]!;
    }
    const before = encodeOpusFile(pcm64, { channels: 2, bitrate: 128000, tags: { ENCODER: 'Orbit Studio' } });
    const now = encodeFormat(
      { format: 'opus', left, right, sampleRate: 48000, opusBitrate: 128000, tags: { ENCODER: 'Orbit Studio' } },
      () => new Uint8Array(),
    );
    expect(Buffer.from(now).equals(Buffer.from(before))).toBe(true);
    expect(interleaveStereo(left, right)).toBeInstanceOf(Float32Array);
  });

  it('el MP3 sale del encoder que se le pasa (en el worker, lamejs; nunca importado aquí)', () => {
    const { left, right } = tone(1024, 44100);
    const out = encodeFormat({ format: 'mp3', left, right, sampleRate: 44100 }, () => new Uint8Array([1, 2, 3]));
    expect([...out]).toEqual([1, 2, 3]);
    expect(readSource('export/encode-formats.ts')).not.toMatch(/from '\.\/mp3'/);
  });

  it('FLAC y OGG empiezan con sus marcas', () => {
    const { left, right } = tone(4096, 44100);
    const flac = encodeFormat({ format: 'flac', left, right, sampleRate: 44100, depth: 16 }, () => new Uint8Array());
    expect(String.fromCharCode(...flac.slice(0, 4))).toBe('fLaC');
    const ogg = encodeFormat({ format: 'ogg', left, right, sampleRate: 44100, depth: 16 }, () => new Uint8Array());
    expect(String.fromCharCode(...ogg.slice(0, 4))).toBe('OggS');
  });
});

describe('cableado', () => {
  it('el export codifica en el worker y solo carga lamejs perezoso en el fallback', () => {
    const run = readSource('export/run-export.ts');
    expect(run).toContain("if (canUseRenderWorker()) return await encodeInWorker(req, 'export');");
    expect(run).toContain("(await import('./mp3')).encodeMp3");
    expect(run).not.toMatch(/^import .*from '\.\/mp3';/m);
    expect(run).not.toContain('new Float64Array');
    const worker = readSource('export/render-worker.ts');
    expect(worker).toContain("if (msg.kind === 'encode') {");
    expect(worker).toContain("import { encodeMp3 } from './mp3';");
  });
});
