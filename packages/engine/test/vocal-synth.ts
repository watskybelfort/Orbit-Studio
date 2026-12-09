/**
 * Voz sintética para los tests del afinador: suma de armónicos con la
 * envolvente de tres formantes (una «a»: F1 700, F2 1220, F3 2600 Hz) y una f0
 * que se le dicta por muestra. Es de banda limitada por construcción —sin
 * trenes de impulsos que caigan en muestras enteras—, así que la f0 que se mide
 * es la que se pidió, sin jitter de cuantización.
 *
 * No es un test: lo importan `vocal-tune-v1`, `pitch-yin-v1` y `pitch-pvoc-v1`.
 */

export const SR = 44100;

export const FORMANTS_A: readonly (readonly [number, number])[] = [
  [700, 90],
  [1220, 100],
  [2600, 140],
];

/** Respuesta de la cascada de resonadores en `hz` (magnitud lineal). */
export function formantGain(hz: number, formants = FORMANTS_A): number {
  let g = 1;
  for (const [f, bw] of formants) {
    // Resonador de segundo orden normalizado a 1 en su pico.
    const x = hz / f;
    const q = f / bw;
    g *= 1 / Math.sqrt((1 - x * x) ** 2 + (x / q) ** 2) / q;
  }
  return g;
}

/**
 * Canta la curva `f0(t)` (Hz por segundo). `amp(t)` es la envolvente de nivel.
 * Inclinación glotal de −12 dB/octava aproximada con 1/h.
 */
export function sing(
  seconds: number,
  f0: (t: number) => number,
  amp: (t: number) => number = () => 1,
  formants = FORMANTS_A,
): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let phase = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = f0(t);
    phase += (2 * Math.PI * f) / SR;
    let s = 0;
    const maxH = Math.floor(5000 / f);
    for (let h = 1; h <= maxH; h++) s += (formantGain(h * f, formants) / h) * Math.sin(h * phase);
    out[i] = s * amp(t);
    peak = Math.max(peak, Math.abs(out[i]!));
  }
  for (let i = 0; i < n; i++) out[i] = (out[i]! / peak) * 0.5;
  return out;
}

/** Hz de un MIDI con desvío en cents (69 = 440 Hz). */
export function hz(midi: number, cents = 0): number {
  return 440 * Math.pow(2, (midi - 69 + cents / 100) / 12);
}

/** Envolvente con ataque y caída lineales entre `from` y `to`. */
export function gate(from: number, to: number, fade = 0.02): (t: number) => number {
  return (t) => {
    if (t < from || t > to) return 0;
    return Math.min(1, (t - from) / fade, (to - t) / fade);
  };
}

/** Ruido determinista (LCG) en [-1, 1]. */
export function noise(seconds: number, seed = 1): Float32Array {
  const n = Math.round(seconds * SR);
  const out = new Float32Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = s / 2147483648 - 1;
  }
  return out;
}

/** Paso alto de primer orden repetido (para hacer una «s» de ruido). */
export function highpass(x: Float32Array, hzCut: number, order = 4): Float32Array {
  let y = x;
  const rc = 1 / (2 * Math.PI * hzCut);
  const a = rc / (rc + 1 / SR);
  for (let o = 0; o < order; o++) {
    const out = new Float32Array(y.length);
    let prevX = 0;
    let prevY = 0;
    for (let i = 0; i < y.length; i++) {
      const v = a * (prevY + y[i]! - prevX);
      prevX = y[i]!;
      prevY = v;
      out[i] = v;
    }
    y = out;
  }
  return y;
}
