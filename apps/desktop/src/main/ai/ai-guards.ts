/**
 * Validación de lo que llega por IPC a los canales `ai:*`. Sin Electron, para
 * poder probarla: el renderer es código propio, pero uno comprometido (un
 * plugin, un proyecto manipulado) no puede pedir un idioma inventado, un id de
 * trabajo con barras ni mandar gigas de audio.
 */

import { DEMUCS_RATE, WHISPER_RATE } from './inference';

/** Idiomas que se aceptan para forzar Whisper (null = detección automática). */
export const AI_LANGUAGES = ['es', 'en', 'pt', 'fr', 'it', 'de'] as const;
/** Topes de entrada: 20 min de voz, 15 min de tema. */
export const MAX_TRANSCRIBE_SAMPLES = 20 * 60 * WHISPER_RATE;
export const MAX_SEPARATE_SAMPLES = 15 * 60 * DEMUCS_RATE;

export function isAiLanguage(v: unknown): v is (typeof AI_LANGUAGES)[number] {
  return typeof v === 'string' && (AI_LANGUAGES as readonly string[]).includes(v);
}

export function checkPcm(value: unknown, max: number, what: string): Float32Array {
  if (!(value instanceof Float32Array)) throw new Error(`${what}: se esperaba audio Float32Array`);
  if (value.length === 0) throw new Error(`${what}: el audio está vacío`);
  if (value.length > max) throw new Error(`${what}: el audio es demasiado largo`);
  return value;
}

export function checkJobId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error('Id de trabajo no válido');
  return value;
}
