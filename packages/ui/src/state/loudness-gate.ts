/**
 * Cuándo un LUFS integrado es una MEDIDA y cuándo es el suelo del silencio.
 *
 * BS.1770 descarta todo bloque por debajo de −70 LUFS (la puerta absoluta):
 * eso no es música, es silencio o ruido de fondo. El medidor en vivo, con la
 * canción parada, no tiene ningún bloque por encima y devuelve el suelo de su
 * cuenta (≈ −120,7 LUFS); Exportar lo enseñaba como «El master mide −120.7
 * LUFS, 106.7 dB por debajo de −14». Lo comparten el medidor en vivo
 * (`live-loudness.ts`, para no guardar esa lectura como «la última medida») y
 * el aviso de Exportar (`export/export-presets.ts`, para no presentarla).
 *
 * Módulo puro, sin store ni motor.
 */

/** La puerta absoluta de BS.1770 / EBU R128. */
export const SILENCE_GATE_LUFS = -70;

/** ¿Este integrado sale de audio de verdad (por encima de la puerta absoluta)? */
export function isMeasuredLoudness(lufs: number | null | undefined): lufs is number {
  return typeof lufs === 'number' && Number.isFinite(lufs) && lufs > SILENCE_GATE_LUFS;
}
