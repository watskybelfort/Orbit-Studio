/**
 * Ajustes → IA local, sin dibujo: en qué estado está cada modelo (y cómo se
 * dice), el porcentaje de descarga y los textos de los selectores.
 *
 * Lo usan la sección de Ajustes y la ventana de stems para que las dos digan
 * lo mismo de un mismo modelo. Puro, para probarlo en Vitest sin DOM.
 */

import { formatPercent, tr } from '@orbit/core';
import { formatBytes, type AiDownload, type AiModelId, type WhisperModelId } from '../state/ai-local';

/** Orden en que se listan los modelos: los dos de transcripción y el de stems. */
export const AI_MODEL_ORDER: readonly AiModelId[] = ['whisper-small', 'whisper-base', 'htdemucs'];

/** Las dos opciones de transcripción, con su compromiso dicho en dos palabras. */
export const WHISPER_OPTIONS: readonly { value: WhisperModelId; label: string }[] = [
  { value: 'whisper-small', label: tr('Small · más preciso', 'Small · more accurate') },
  { value: 'whisper-base', label: tr('Base · más rápido', 'Base · faster') },
];

/** Porcentaje entero 0..100 de una descarga. Sin total conocido: 0. */
export function downloadPercent(download: AiDownload | undefined): number {
  if (!download || !(download.bytesTotal > 0)) return 0;
  const f = download.bytesDone / download.bytesTotal;
  return Math.round(Math.min(1, Math.max(0, f)) * 100);
}

export type AiModelStatusKind = 'installed' | 'downloading' | 'partial' | 'missing';

export interface AiModelStatusView {
  kind: AiModelStatusKind;
  /** Lo que se lee en la chapa de estado. */
  label: string;
  /** Texto del botón que lo baja (o null si no se ofrece bajarlo). */
  downloadLabel: string | null;
  canCancel: boolean;
  canRemove: boolean;
}

const percent = (d: Parameters<typeof downloadPercent>[0]): string => formatPercent(downloadPercent(d) / 100);

/**
 * Estado de un modelo. «Descargando» manda sobre todo (el progreso llega
 * antes de que el catálogo se refresque); una descarga cortada a medias se
 * dice como tal y el botón la continúa, porque el main retoma lo que ya hay.
 */
export function aiModelStatus(model: OrbitAiModel | undefined, download: AiDownload | undefined): AiModelStatusView {
  if (download || model?.downloading) {
    const pct = percent(download ?? (model ? { bytesDone: model.bytesPresent, bytesTotal: model.bytesTotal } : undefined));
    return { kind: 'downloading', label: tr(`Descargando ${pct}`, `Downloading ${pct}`), downloadLabel: null, canCancel: true, canRemove: false };
  }
  if (model?.installed) {
    return { kind: 'installed', label: tr('Instalado', 'Installed'), downloadLabel: null, canCancel: false, canRemove: true };
  }
  if (model && model.bytesPresent > 0 && model.bytesTotal > 0) {
    const pct = percent({ bytesDone: model.bytesPresent, bytesTotal: model.bytesTotal });
    return { kind: 'partial', label: tr(`A medias (${pct})`, `Partial (${pct})`), downloadLabel: tr('Continuar descarga', 'Resume download'), canCancel: false, canRemove: true };
  }
  return { kind: 'missing', label: tr('No instalado', 'Not installed'), downloadLabel: tr('Descargar', 'Download'), canCancel: false, canRemove: false };
}

/** «166 MB» o «—» si el catálogo aún no dice cuánto ocupa. */
export function modelSizeText(model: OrbitAiModel | undefined): string {
  return model && model.bytesTotal > 0 ? formatBytes(model.bytesTotal) : '—';
}

/** Pregunta de borrado, en afirmativo y con la salida dicha. */
export function removeModelQuestion(label: string): string {
  return tr(
    `¿Borrar el modelo ${label} del disco? Se puede volver a descargar cuando quieras.`,
    `Delete the ${label} model from disk? You can download it again whenever you want.`,
  );
}

/** El idioma en un <select>: `null` (detectar) no puede ser el value de un <option>. */
export const AUTO_LANGUAGE_KEY = 'auto';

export function languageToKey(language: string | null): string {
  return language ?? AUTO_LANGUAGE_KEY;
}

export function languageFromKey(key: string): string | null {
  return key === AUTO_LANGUAGE_KEY ? null : key;
}

/** Etiqueta del selector de Whisper: avisa si el elegido aún no está en disco. */
export function whisperOptionLabel(label: string, installed: boolean): string {
  return installed ? label : tr(`${label} (sin descargar)`, `${label} (not downloaded)`);
}
