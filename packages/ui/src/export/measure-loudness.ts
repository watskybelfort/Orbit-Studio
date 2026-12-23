/**
 * Mide el volumen del tema SIN darle play: render offline (el mismo del export)
 * y `analyzeMix`, al abrir Exportar.
 *
 * El aviso de loudness de Exportar dependía del medidor en vivo: si nadie había
 * reproducido la canción con el Mixer o Exportar abiertos, no había número; y
 * con la canción parada, el medidor daba el suelo del silencio (≈ −120,7 LUFS)
 * como si fuera una medida. Esto da el número de lo que de verdad va a salir
 * del render, sin pedirle nada al usuario.
 *
 * Va en su propio worker (el carril `default`, que no usan ni el export ni el
 * bounce), así que no bloquea la interfaz ni pisa un export en curso; y se
 * cancela tirando ese worker (`cancelLoudnessMeasure`) al cerrar el panel o si
 * el proyecto cambia antes de que termine.
 */

import { parseProject, serializeProject, type Project } from '@orbit/core';
import { analyzeMix, compileProject, renderProject, secondsAtBeat, type PlayMode } from '@orbit/engine';
import { isMeasuredLoudness } from '../state/loudness-gate';
import { collectPluginSources, collectSamples } from './render-inputs';
import { canUseRenderWorker, cancelActiveRenderWorker, renderProjectInWorker } from './render-in-worker';

/** Lo medido: LUFS integrado y pico (dBFS de muestra, el mismo que usa la normalización). */
export interface OfflineLoudness {
  integrated: number;
  truePeak: number;
}

/** El carril del worker de esta medida: ni el del export ni el del bounce. */
const LANE = 'default' as const;
/** Medir no necesita alta resolución: el LUFS no cambia con la frecuencia. */
const MEASURE_RATE = 44100;
/** Cola corta: la reverb final apenas mueve el integrado. */
const MEASURE_TAIL_SECONDS = 1;

/**
 * Renderiza `source` del proyecto (la canción, su región marcada o un patrón) y lo mide. `null`
 * si no suena nada medible (proyecto vacío, todo en silencio, muestras que no
 * se pudieron leer y dejan la mezcla muda).
 */
export async function measureProjectLoudness(
  project: Project,
  source: { mode: 'song'; region?: { start: number; end: number } } | { mode: 'pattern'; patternId: string },
): Promise<OfflineLoudness | null> {
  // Copia: el render no puede ver ediciones que lleguen mientras mide.
  const proj = parseProject(serializeProject(project));
  const play: PlayMode =
    source.mode === 'pattern' && proj.patterns[source.patternId]
      ? { mode: 'pattern', patternId: source.patternId }
      : { mode: 'song' };
  const compiled = compileProject(proj, play);
  if (compiled.events.length === 0 && compiled.audioClips.length === 0) return null;
  const { samples, missing } = await collectSamples(proj, compiled);
  // Con muestras que no se pudieron leer, el render sale más bajo de lo que
  // suena: mejor ninguna medida (queda la del medidor en vivo) que una falsa.
  if (missing.length > 0) return null;
  const { plugins } = collectPluginSources(proj);
  const opts = { samples, plugins, sampleRate: MEASURE_RATE, tailSeconds: MEASURE_TAIL_SECONDS };
  const mix = canUseRenderWorker()
    ? await renderProjectInWorker(compiled, opts, LANE)
    : renderProject(compiled, opts);
  // La región se recorta como en el export: canción entera y luego el trozo.
  const region = source.mode === 'song' ? source.region : undefined;
  const at = (beat: number) => Math.round(secondsAtBeat(compiled.tempoMap, beat, proj.tempo) * mix.sampleRate);
  const [from, to] = region ? [Math.max(0, at(region.start)), Math.min(mix.left.length, at(region.end))] : [0, mix.left.length];
  if (to <= from) return null;
  const analysis = analyzeMix(mix.left.subarray(from, to), mix.right.subarray(from, to), mix.sampleRate);
  if (!isMeasuredLoudness(analysis.lufsIntegrated)) return null;
  return { integrated: analysis.lufsIntegrated, truePeak: analysis.peakDb };
}

/** Corta la medida en curso (si la hay). */
export function cancelLoudnessMeasure(): void {
  cancelActiveRenderWorker(LANE);
}
