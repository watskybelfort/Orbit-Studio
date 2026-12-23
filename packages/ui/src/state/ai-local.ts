/**
 * IA local en el renderer: qué modelos hay, descargarlos, y las preferencias
 * de transcripción (modelo de Whisper e idioma).
 *
 * El trabajo de verdad lo hace el main (`window.orbit.ai`); aquí vive el
 * estado que pintan Ajustes, el teleprompter y la ventana de stems, para que
 * los tres enseñen lo mismo —"falta descargar", "bajando 42 %"— sin preguntar
 * cada uno por su cuenta.
 */

import { create } from 'zustand';
import { formatUnit, tr } from '@orbit/core';

export type AiModelId = OrbitAiModelId;
export type WhisperModelId = 'whisper-small' | 'whisper-base';

/** Idiomas que ofrece la UI (los mismos que acepta el main). */
export const AI_LANGUAGE_OPTIONS: readonly { value: string | null; label: string }[] = [
  { value: 'es', label: tr('Español', 'Spanish') },
  { value: 'en', label: tr('Inglés', 'English') },
  { value: 'pt', label: tr('Portugués', 'Portuguese') },
  { value: 'fr', label: tr('Francés', 'French') },
  { value: 'it', label: tr('Italiano', 'Italian') },
  { value: 'de', label: tr('Alemán', 'German') },
  { value: null, label: tr('Detectar solo', 'Auto-detect') },
];

export interface AiDownload {
  bytesDone: number;
  bytesTotal: number;
}

interface AiLocalState {
  models: Partial<Record<AiModelId, OrbitAiModel>>;
  downloads: Partial<Record<AiModelId, AiDownload>>;
  errors: Partial<Record<AiModelId, string>>;
  whisperModel: WhisperModelId;
  /** null = detección automática. */
  language: string | null;
  loaded: boolean;
}

export const useAiLocal = create<AiLocalState>(() => ({
  models: {},
  downloads: {},
  errors: {},
  whisperModel: 'whisper-small',
  language: 'es',
  loaded: false,
}));

const SETTINGS_MODEL = 'aiWhisperModel';
const SETTINGS_LANGUAGE = 'aiLanguage';

function api(): OrbitApi['ai'] | null {
  return globalThis.window?.orbit?.ai ?? null;
}

/** Lee preferencias guardadas. Valores raros caen al de fábrica. Exportada para test. */
export function parseAiPrefs(settings: Record<string, unknown>): { whisperModel: WhisperModelId; language: string | null } {
  const m = settings[SETTINGS_MODEL];
  const l = settings[SETTINGS_LANGUAGE];
  const languages = AI_LANGUAGE_OPTIONS.map((o) => o.value);
  return {
    whisperModel: m === 'whisper-base' ? 'whisper-base' : 'whisper-small',
    language: l === null ? null : typeof l === 'string' && languages.includes(l) ? l : 'es',
  };
}

let unsubscribeProgress: (() => void) | null = null;

/** Carga catálogo y preferencias (idempotente) y se engancha al progreso de descarga. */
export async function loadAiLocal(): Promise<void> {
  const ai = api();
  if (!ai) {
    useAiLocal.setState({ loaded: true });
    return;
  }
  unsubscribeProgress ??= ai.onDownloadProgress((p) => {
    useAiLocal.setState((s) => ({ downloads: { ...s.downloads, [p.id]: { bytesDone: p.bytesDone, bytesTotal: p.bytesTotal } } }));
  });
  try {
    const settings = (await globalThis.window?.orbit?.settings.get()) ?? {};
    useAiLocal.setState(parseAiPrefs(settings));
  } catch {
    // ajustes ilegibles: se queda lo de fábrica
  }
  await refreshAiModels();
  useAiLocal.setState({ loaded: true });
}

export async function refreshAiModels(): Promise<void> {
  const ai = api();
  if (!ai) return;
  const list = await ai.models();
  useAiLocal.setState({ models: Object.fromEntries(list.map((m) => [m.id, m])) });
}

export function isModelInstalled(id: AiModelId): boolean {
  return useAiLocal.getState().models[id]?.installed === true;
}

export async function downloadAiModel(id: AiModelId): Promise<boolean> {
  const ai = api();
  if (!ai) return false;
  useAiLocal.setState((s) => {
    const errors = { ...s.errors };
    delete errors[id];
    return { errors, downloads: { ...s.downloads, [id]: { bytesDone: 0, bytesTotal: s.models[id]?.bytesTotal ?? 0 } } };
  });
  try {
    await ai.download(id);
    return true;
  } catch (err) {
    const message = cleanIpcError(err, tr('No se pudo descargar', 'Download failed'));
    useAiLocal.setState((s) => ({ errors: { ...s.errors, [id]: message } }));
    return false;
  } finally {
    useAiLocal.setState((s) => {
      const downloads = { ...s.downloads };
      delete downloads[id];
      return { downloads };
    });
    await refreshAiModels().catch(() => undefined);
  }
}

export async function cancelAiDownload(id: AiModelId): Promise<void> {
  await api()?.cancelDownload(id);
}

export async function removeAiModel(id: AiModelId): Promise<void> {
  await api()?.remove(id);
  await refreshAiModels();
}

export function setWhisperModel(model: WhisperModelId): void {
  useAiLocal.setState({ whisperModel: model });
  void globalThis.window?.orbit?.settings.set({ [SETTINGS_MODEL]: model });
}

export function setAiLanguage(language: string | null): void {
  useAiLocal.setState({ language });
  void globalThis.window?.orbit?.settings.set({ [SETTINGS_LANGUAGE]: language });
}

/** «166 MB», «1,2 GB»: lo que se enseña antes de descargar. Exportada para test. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return formatUnit(bytes / 1e9, 'GB', 1);
  if (bytes >= 1e6) return formatUnit(bytes / 1e6, 'MB');
  if (bytes >= 1e3) return formatUnit(bytes / 1e3, 'KB');
  return formatUnit(bytes, 'B');
}

/** Mensaje de un error del IPC sin el prefijo técnico de Electron. Exportada para test. */
export function cleanIpcError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  return err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || fallback;
}
