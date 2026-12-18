/**
 * Pico de una toma de micro y el aviso que se da al guardarla.
 *
 * El WAV se escribe a 24 bits y recorta a ±1: una toma que llegó al tope suena
 * rota y no hay forma de recuperarla después. El medidor de entrada ya lo
 * enseña EN VIVO mientras se canta, pero el aviso se va con el siguiente
 * bloque de medidores — quien mira el teclado mientras graba no lo ve, y quien
 * mira el medidor no siempre distingue un pico de un pasaje fuerte. Lo que
 * faltaba era el aviso ENCLAVADO al guardar, que es cuando ya no se puede
 * hacer nada salvo saberlo y repetir la toma.
 *
 * Vive aparte de `recorder.ts` porque es aritmética pura y se puede probar sin
 * micro, sin kernel y sin Electron (convención del repo: la lógica que puede
 * fallar en silencio va a un módulo hermano con tests).
 */

import { tr } from '@orbit/core';

/**
 * Umbral de clipping. No es 1 exacto: un pico de 0,999 en float32 ya es un
 * valor que, al cuantizar a 24 bits enteros y volver, se lee como el tope, y
 * los conversores reales suelen recortar un pelo antes de 1. 0,9989 deja
 * margen para no avisar por un pico que en la práctica está limpio.
 */
export const TAKE_CLIP_THRESHOLD = 0.9989;

/** Pico absoluto de un par estéreo (0 si no hay muestras). */
export function peakOf(left: ArrayLike<number>, right?: ArrayLike<number>): number {
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    const value = Math.abs(left[i]!);
    if (value > peak) peak = value;
  }
  if (right) {
    for (let i = 0; i < right.length; i++) {
      const value = Math.abs(right[i]!);
      if (value > peak) peak = value;
    }
  }
  return Number.isFinite(peak) ? peak : 0;
}

/** ¿Este pico llegó al tope? */
export function isClipped(peak: number): boolean {
  return Number.isFinite(peak) && peak >= TAKE_CLIP_THRESHOLD;
}

/**
 * Texto del aviso, o `null` si no hubo clipping.
 *
 * Nombra las tomas una por una cuando son pocas: en una grabación de dos
 * micros puede haber recortado solo la guitarra, y decir «la grabación
 * recortó» obliga a escuchar las dos para saber cuál repetir.
 */
export function takeClipWarning(
  takes: readonly { name: string; peak: number }[],
): string | null {
  const clipped = takes.filter((take) => isClipped(take.peak));
  if (clipped.length === 0) return null;
  const names = clipped.map((take) => `«${take.name}»`).join(', ');
  const plural = clipped.length === 1 ? 'La toma' : 'Las tomas';
  return tr(
    `${plural} ${names} llegó al tope y puede sonar recortada. Baja la ganancia del aparato o del sistema antes de la toma (la de Orbit es posterior y no cambia el WAV ya capturado); si se oye rota, repítela.`,
    `${clipped.length === 1 ? 'Take' : 'Takes'} ${names.replace(/«/g, '“').replace(/»/g, '”')} hit the ceiling and may sound clipped. Lower the gain on the device or system before recording (Orbit’s comes after and doesn’t change the captured WAV); if it sounds broken, record it again.`,
  );
}

// ── Entrada muerta (C-07) ────────────────────────────────────────────────────
//
// El crítico grabó con un perfil sin micro utilizable: la toma era silencio
// digital (−∞ dBFS) y salió «Toma guardada en «Voz», compás 1», con un clip
// sin onda y sin aviso. Una toma así no es una toma: se guarda igual (el audio
// es del usuario y no se tira), pero se dice en vivo, a los pocos segundos de
// empezar, y al guardar, en vez de «Toma guardada».

/**
 * Por debajo de −90 dBFS no hay micro: silencio digital o un dispositivo que
 * no entrega nada. El ruido de fondo de un previo real con la ganancia al
 * mínimo queda por encima (−70…−85 dBFS), así que una voz bajita no avisa.
 */
export const SILENT_TAKE_PEAK = Math.pow(10, -90 / 20);

/** Segundos grabando sin señal antes de avisar en vivo. */
export const NO_SIGNAL_AFTER_SEC = 2;

/** ¿Este pico es «no llega nada»? */
export function isSilentTake(peak: number): boolean {
  return !Number.isFinite(peak) || peak < SILENT_TAKE_PEAK;
}

/** El aviso, tal cual lo pidió el crítico: qué pasa y dónde mirar. */
export function noSignalText(): string {
  return tr(
    'No llega señal del micro — revisa Entrada, micro y latencia.',
    'No signal from the mic — check Input, mic and latency.',
  );
}

/** ¿Toca avisar en vivo? Solo una vez, tras `NO_SIGNAL_AFTER_SEC` en silencio. */
export function shouldWarnNoSignal(peak: number, frames: number, rate: number, alreadyWarned: boolean): boolean {
  return !alreadyWarned && rate > 0 && frames >= rate * NO_SIGNAL_AFTER_SEC && isSilentTake(peak);
}

/** El aviso al guardar si alguna toma llegó en silencio, o `null`. */
export function silentTakeWarning(takes: readonly { name: string; peak: number }[]): string | null {
  const silent = takes.filter((take) => isSilentTake(take.peak));
  if (silent.length === 0) return null;
  const names = silent.map((take) => `«${take.name}»`).join(', ');
  return tr(
    `${noSignalText()} ${silent.length === 1 ? 'La toma' : 'Las tomas'} ${names} se guardó en silencio.`,
    `${noSignalText()} ${silent.length === 1 ? 'Take' : 'Takes'} ${names.replace(/«/g, '“').replace(/»/g, '”')} saved as silence.`,
  );
}
