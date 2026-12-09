/**
 * PCM decodificado de los samples que toca el Editor de audio.
 *
 * Vivía dentro de `AudioEditor.tsx`; sale a su módulo porque ya no lo lee solo
 * el editor: «Afinar al tema» desde el menú o desde Claude (`state/flow-tune.ts`)
 * necesita el original de la voz y el audio del beat sin montar el panel.
 *
 * Es la única de las tres cachés de audio del hilo de UI que lleva tope de
 * entradas, y es la única que lo necesita: sirve a UN sample —el abierto en el
 * editor— mientras las otras dos sirven al proyecto entero a la vez. Sin tope,
 * el barrido por proyecto no la acota en absoluto, porque cada Normalizar /
 * Invertir / Entrada suave / Afinar hace `registerSample` con un id nuevo y el
 * sample viejo SIGUE registrado: cinco Normalizar sobre un pad estéreo de 30 s
 * dejaban cinco buffers completos (~69 MB) que no volvían nunca. Con el tope
 * quedan dos, que son el que se está viendo y aquel del que se viene (ver
 * `AUDIO_EDITOR_PCM_ENTRIES` y la política común en `state/sample-gc.ts`).
 */

import type { SampleRef } from '@orbit/core';
import { readSampleBytes } from '../../browser/sound-actions';
import { AUDIO_EDITOR_PCM_ENTRIES, createUiAudioCache, sampleCacheKey } from '../../state/sample-gc';
import type { AudioChannels } from './audio-edit-actions';

const pcmCache = createUiAudioCache<AudioChannels>({
  name: 'editor-pcm',
  capacity: AUDIO_EDITOR_PCM_ENTRIES,
  bytesOf: (ch) => (ch.left.length + ch.right.length) * 4,
});

/**
 * Decodifica (o devuelve de la caché) el PCM estéreo de un sample. `null` si no
 * se puede leer. `cache: false` para lecturas de un solo uso (el beat que se lee
 * para la armonía): con tope de dos entradas, guardarlo echaría de la caché
 * justo el par que el editor está usando.
 */
export async function loadSampleChannels(
  sample: SampleRef,
  opts: { cache?: boolean } = {},
): Promise<AudioChannels | null> {
  const key = sampleCacheKey(sample.id, sample.hash);
  const hit = pcmCache.get(key);
  if (hit) return hit;
  const bytes = await readSampleBytes(sample.path);
  if (!bytes) return null;
  const ctx = new OfflineAudioContext(2, 1, 48000);
  const decoded = await ctx.decodeAudioData(bytes);
  const data: AudioChannels = {
    left: decoded.getChannelData(0).slice(),
    right: (decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : decoded.getChannelData(0)).slice(),
    rate: decoded.sampleRate,
    duration: decoded.duration,
  };
  if (opts.cache !== false) pcmCache.set(key, data);
  return data;
}

/** Vacía la caché (el editor se cerró: su consumidor de verdad se fue). */
export function clearEditorPcm(): void {
  pcmCache.clear();
}
