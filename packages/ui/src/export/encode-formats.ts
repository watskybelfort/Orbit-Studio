/**
 * Codificar la mezcla a MP3, FLAC, OGG (Ogg FLAC) u Opus, igual en el worker de
 * render que en el hilo principal (Node/tests, sin Worker).
 *
 * 04-H3: los códecs corrían en el hilo de la UI sobre la canción entera: la
 * interfaz se congelaba y «Cancelar» no respondía hasta acabar. Ahora el
 * export pide cada formato al worker (`render-worker.ts`, petición `encode`),
 * y cancelar tira ese worker en el acto como ya hacía con el render.
 *
 * El MP3 entra por parámetro (`mp3`) y no por import: así lamejs (156 KB de
 * fuente) viaja con el worker y, en el hilo principal, solo con un `import()`
 * perezoso cuando de verdad se pide un MP3 (05-H5); este módulo no lo arrastra
 * al chunk principal.
 *
 * Opus entrelaza en `Float32Array` y no en `Float64Array`: las muestras vienen
 * de una mezcla en float32, así que el encoder recibe exactamente los mismos
 * valores y el `.opus` sale idéntico, con la mitad de memoria (una canción de
 * 3 min a 48 kHz eran ~138 MB extra; ahora ~69 MB, y en el worker).
 */

import { encodeFlac, encodeFlacStream, encodeOggFlac, encodeOpusFile, type FlacDepth } from '@orbit/engine';

export type EncodeFormat = 'mp3' | 'flac' | 'ogg' | 'opus';

export interface EncodeRequest {
  format: EncodeFormat;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** FLAC y OGG: 16 o 24 bits. */
  depth?: FlacDepth;
  /** Opus: bits por segundo. */
  opusBitrate?: number;
  /** Opus: etiquetas del archivo (TITLE, ARTIST, ENCODER…). */
  tags?: Record<string, string>;
}

/**
 * Dither TPDF del entregable (E1, 365dabf): SOLO a 16 bits, donde el error de
 * redondeo se oye como distorsión en colas y fundidos. A 24/32 bits no hace
 * falta; y nunca en los WAV de trabajo ni en los packs (no pasan por aquí).
 * Semilla fija: el mismo audio da el mismo archivo.
 */
export function deliveryQuantize(depth: number): { dither: boolean } {
  return { dither: depth === 16 };
}

export type Mp3Encoder = (left: Float32Array, right: Float32Array, sampleRate: number) => Uint8Array;

/** Entrelaza L/R para el encoder de Opus, en float32 (ver la cabecera). */
export function interleaveStereo(left: Float32Array, right: Float32Array): Float32Array {
  const frames = left.length;
  const pcm = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    pcm[i * 2] = left[i]!;
    pcm[i * 2 + 1] = right[i]!;
  }
  return pcm;
}

/** Codifica un formato. Síncrono: se llama dentro del worker o del fallback. */
export function encodeFormat(req: EncodeRequest, mp3: Mp3Encoder): Uint8Array {
  switch (req.format) {
    case 'mp3':
      return mp3(req.left, req.right, req.sampleRate);
    case 'flac':
      return encodeFlac(req.left, req.right, req.sampleRate, req.depth ?? 24, deliveryQuantize(req.depth ?? 24));
    case 'ogg':
      return encodeOggFlac(
        encodeFlacStream(req.left, req.right, req.sampleRate, req.depth ?? 24, deliveryQuantize(req.depth ?? 24)),
      );
    case 'opus':
      return encodeOpusFile(interleaveStereo(req.left, req.right), {
        channels: 2,
        bitrate: req.opusBitrate ?? 128000,
        tags: req.tags ?? {},
      });
  }
}
