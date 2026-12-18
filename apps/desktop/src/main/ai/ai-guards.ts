/**
 * Validación de lo que llega por IPC a los canales `ai:*`. Sin Electron, para
 * poder probarla: el renderer es código propio, pero uno comprometido (un
 * plugin, un proyecto manipulado) no puede pedir un idioma inventado, un id de
 * trabajo con barras ni mandar gigas de audio.
 */

import { tr } from '@orbit/core';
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
  if (!(value instanceof Float32Array)) throw new Error(tr(`${what}: se esperaba audio Float32Array`, `${what}: expected Float32Array audio`));
  if (value.length === 0) throw new Error(tr(`${what}: el audio está vacío`, `${what}: the audio is empty`));
  if (value.length > max) throw new Error(tr(`${what}: el audio es demasiado largo`, `${what}: the audio is too long`));
  return value;
}

export function checkJobId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error(tr('Id de trabajo no válido', 'Invalid job id'));
  return value;
}

// ─── Runtime de Visual C++ (auditoría 05-H10) ────────────────────────────────
// `onnxruntime.dll` importa MSVCP140, MSVCP140_1, MSVCP140_ATOMIC_WAIT y
// VCRUNTIME140(_1), y Electron no los trae. En un Windows sin el redistribuible
// de Visual C++ 2015-2022, cargar el binding falla con «The specified module
// could not be found» (o «No se puede encontrar el módulo especificado», que
// Windows lo traduce) y una ruta `\\?\…\onnxruntime_binding.node`: un error
// que no le dice nada a nadie. Copiar esas DLL desde el System32 de la máquina
// que empaqueta ataría el build a esa máquina; se detecta y se explica.

/** Descarga oficial del redistribuible x64 de Microsoft. */
export const VC_REDIST_URL = 'https://aka.ms/vs/17/release/vc_redist.x64.exe';

/** ¿Es el fallo de carga del binding nativo por falta de una DLL? */
export function isMissingNativeRuntime(message: string): boolean {
  const native = /onnxruntime|\.node\b|ERR_DLOPEN_FAILED/i.test(message);
  const notFound =
    /specified module could not be found|no se puede encontrar el m[oó]dulo especificado|ERR_DLOPEN_FAILED|MSVCP140|VCRUNTIME140/i.test(
      message,
    );
  return native && notFound;
}

/** El mensaje que ve el usuario: el original, o el que explica qué falta. */
export function explainAiError(message: string): string {
  if (!isMissingNativeRuntime(message)) return message;
  return tr(
    `Falta el runtime de Microsoft Visual C++ 2015-2022 (x64), que la IA local necesita. Instálalo desde ${VC_REDIST_URL} y vuelve a intentarlo.`,
    `The Microsoft Visual C++ 2015-2022 runtime (x64) is missing, and local AI needs it. Install it from ${VC_REDIST_URL} and try again.`,
  );
}
