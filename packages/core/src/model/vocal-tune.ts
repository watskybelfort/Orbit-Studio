/**
 * Tonalidad del tema y afinación de voz: las reglas del MODELO.
 *
 * Los tipos viven en `model/types.ts` (como los de las transcripciones) y el DSP
 * en el motor (`engine/src/analysis/harmony.ts`, `engine/src/render/vocal-notes.ts`).
 * Aquí está lo que comparten todos los que leen el proyecto sin hacer sonido:
 *
 * - qué notas permite la tonalidad del tema (`projectKeyPitchClasses`), que es lo
 *   que el piano roll y el afinador usan por defecto;
 * - cómo se nombra (`projectKeyLabel`: «La menor natural»);
 * - cómo se pasa de lo que detecta el motor (mayor/menor) a una escala de `SCALES`
 *   (`projectKeyFromDetection`);
 * - qué tonalidad manda cuando hay varias (`resolveTuneKey`: la elegida a mano >
 *   la del tema > la detectada);
 * - y el saneo de las dos al abrir un `.orbit` (`normalizeProjectVocalTune`).
 *
 * Módulo puro: sin DOM, sin motor, sin mutar lo que recibe (salvo el saneo, que
 * es su trabajo).
 */

import { entityProblem } from './entity-schema';
import { nullPool } from './entity-id';
import { KEY_ROOT_NAMES, SCALES, scaleLabel } from './notes';
import { printedTakeOf } from './printed-take';
import { AUTOTUNE_SCALES, type Clip, type EffectSlot, type Id, type PrintedTake, type Project, type ProjectKey, type ProjectKeySource, type VocalTune } from './types';


/**
 * Tónica y escala del Autotune (perillas `root` y `scale` del efecto
 * `autotune`) para una tonalidad del tema. Sin tonalidad, La menor natural: la
 * más común del flujo y la de fábrica del efecto (`EFFECT_PARAMS.autotune`).
 * Una escala del modelo que el Autotune no tiene cae a la más parecida: menor
 * natural para las de color menor, mayor para el resto.
 */
export function autotuneKeyParams(key: ProjectKey | null | undefined): { root: number; scale: number } {
  if (!key) return { root: 9, scale: 2 };
  const index = (AUTOTUNE_SCALES as readonly string[]).indexOf(key.scale);
  const scale = index >= 0 ? index : /menor|frigio|d[oó]rico|blues|pent\. menor/i.test(key.scale) ? 2 : 1;
  return { root: ((key.root % 12) + 12) % 12, scale };
}

/**
 * ¿Este Autotune sigue la tonalidad `key` del tema? Sí cuando su tónica y su
 * escala son las que `autotuneKeyParams(key)` le daría. Si el usuario le forzó
 * otra a mano (o lo dejó en Cromática), tiene tonalidad propia y `setProjectKey`
 * no se la toca. Una perilla ausente cuenta con su valor de fábrica.
 */
export function autotuneFollowsKey(slot: EffectSlot, key: ProjectKey | null | undefined): boolean {
  if (slot.kind !== 'autotune') return false;
  const want = autotuneKeyParams(key);
  return (slot.params['root'] ?? 9) === want.root && (slot.params['scale'] ?? 2) === want.scale;
}

/** Clases de altura (0..11, absolutas) que permite una tonalidad. */
export function projectKeyPitchClasses(key: ProjectKey): number[] {
  const steps = Object.hasOwn(SCALES, key.scale) ? SCALES[key.scale]! : SCALES['Mayor']!;
  return steps.map((s) => (((key.root + s) % 12) + 12) % 12);
}

/** «La menor natural», «Do mayor», «Re dórico». */
export function projectKeyLabel(key: ProjectKey): string {
  const root = KEY_ROOT_NAMES[((key.root % 12) + 12) % 12]!;
  return `${root} ${scaleLabel(key.scale).toLowerCase()}`;
}

/**
 * Lo que da el analizador (tónica + mayor/menor) como tonalidad del modelo. La
 * menor se guarda como «Menor natural»: es la que usan trap, reggaetón y drill,
 * y la que el piano roll ya ofrecía por defecto.
 */
export function projectKeyFromDetection(
  root: number,
  mode: 'major' | 'minor',
  source: Exclude<ProjectKeySource, 'manual'>,
  confidence?: number,
): ProjectKey {
  const key: ProjectKey = {
    root: ((Math.round(root) % 12) + 12) % 12,
    scale: mode === 'major' ? 'Mayor' : 'Menor natural',
    source,
  };
  if (confidence !== undefined && Number.isFinite(confidence)) {
    key.confidence = Math.min(1, Math.max(0, confidence));
  }
  return key;
}

/**
 * Qué tonalidad usa una herramienta: la que se eligió en ella (local) > la del
 * tema > la detectada. Una tonalidad del tema MANUAL gana a la detección aunque
 * la detección tenga más confianza: la eligió alguien que oye el tema.
 */
export function resolveTuneKey(
  local: ProjectKey | null | undefined,
  project: Pick<Project, 'key'>,
  detected: ProjectKey | null | undefined,
): ProjectKey | null {
  return local ?? project.key ?? detected ?? null;
}

/**
 * ¿Puede una detección nueva escribirse como tonalidad del tema? Solo si no hay
 * ninguna, o si la que hay también la dedujo una herramienta con menos confianza.
 * Una manual no se pisa nunca sola.
 */
export function detectionMayReplaceKey(current: ProjectKey | undefined, detected: ProjectKey): boolean {
  if (!current) return true;
  if (current.source === 'manual') return false;
  return (detected.confidence ?? 0) > (current.confidence ?? 0);
}

/** La afinación de un clip, si la tiene. Lectura PROPIA del pool. */
export function vocalTuneOf(project: Pick<Project, 'vocalTunes'>, clipId: Id): VocalTune | undefined {
  const pool = project.vocalTunes;
  if (!pool || !Object.prototype.hasOwnProperty.call(pool, clipId)) return undefined;
  return pool[clipId];
}

/**
 * El sample que hay que ANALIZAR para afinar un clip: el original de su afinación
 * si ya la tiene y lo que suena es su resultado (afinar lo afinado acumula
 * artefactos), o el que suena si nunca se afinó o se editó después. Y si ese
 * sample es la toma IMPRESA de una grabación con autotune de entrada (v3.20), su
 * cruda: la impresa ya pasó por un afinador, y afinarla otra vez acumula sus
 * artefactos igual que afinar lo afinado.
 */
export function tuneSourceSampleId(
  project: Pick<Project, 'vocalTunes' | 'printedTakes'>,
  clip: Pick<Clip, 'id' | 'sampleId'>,
): Id | undefined {
  return tuneSourceOf(vocalTuneOf(project, clip.id), clip, printedTakeOf(project, clip.id));
}

/**
 * La misma regla con la afinación en la mano. Una afinación solo vale como
 * fuente si su resultado es lo que suena: si después se procesó el clip
 * (normalizar, invertir, otro sample) su `resultSampleId` ya no es el del clip,
 * y volver al original tiraría esa edición en silencio. Entonces se analiza lo
 * que suena, y la afinación vieja solo aporta sus notas editadas a mano.
 */
export function tuneSourceOf(
  tune: Pick<VocalTune, 'sourceSampleId' | 'resultSampleId'> | null | undefined,
  clip: Pick<Clip, 'sampleId'>,
  take?: Pick<PrintedTake, 'rawSampleId' | 'printedSampleId'> | null,
): Id | undefined {
  const source =
    tune && tune.resultSampleId !== undefined && tune.resultSampleId === clip.sampleId
      ? tune.sourceSampleId
      : clip.sampleId;
  // Lo que se iba a analizar es la impresa (suena ella, o una afinación vieja
  // partió de ella): se analiza la cruda de esa misma toma.
  if (take && source !== undefined && source === take.printedSampleId) return take.rawSampleId;
  return source;
}

/**
 * Saneo al abrir un `.orbit` (lo llama `parseProject`):
 *
 * - Una `key` que no cumple la tabla (tónica 12, escala inventada) se QUITA: es
 *   dato del usuario y el tema abre «sin tonalidad», no deja de abrir.
 * - Una afinación mal formada se cae ella sola; una cuyo clip ya no existe se poda
 *   (nada la pinta ni la re-sintetiza); la clave del pool manda sobre `clipId`.
 * - Un pool que se queda vacío se quita: ausente = nunca se afinó nada.
 *
 * Va DESPUÉS de adoptar los pools y de rellenar `clips`/`samples`.
 */
export function normalizeProjectVocalTune(project: Partial<Project>): void {
  if (project.key !== undefined && entityProblem(project.key, 'projectKey', 'key') !== null) {
    delete project.key;
  }
  const raw = project.vocalTunes as Record<string, unknown> | undefined;
  if (raw === undefined) return;
  const clean = nullPool<VocalTune>();
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    for (const [clipId, value] of Object.entries(raw)) {
      if (entityProblem(value, 'vocalTune', `vocalTunes.${clipId}`) !== null) continue;
      if (project.clips?.[clipId] === undefined) continue;
      const tune = value as VocalTune;
      if (project.samples?.[tune.sourceSampleId] === undefined) continue;
      if (tune.clipId !== clipId) tune.clipId = clipId;
      clean[clipId] = tune;
    }
  }
  if (Object.keys(clean).length > 0) project.vocalTunes = clean;
  else delete project.vocalTunes;
}
