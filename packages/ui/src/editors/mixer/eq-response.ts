/**
 * La curva de respuesta del Orbit EQ, en dB por frecuencia. Pura: la pinta
 * `Analyzers.tsx` y puede pintarla cualquier otra vista del mismo efecto.
 */

export const FREQ_MIN = 20;
/** Escala vertical de la curva de respuesta: ±18 dB (0 dB al centro). */
export const CURVE_DB = 18;

/**
 * Coeficientes RBJ (a0 normalizado a 1), réplica EXACTA de las fórmulas de
 * dsp/filters.ts del motor para que la curva pinte lo que suena.
 */
export interface BiquadCoefs { b0: number; b1: number; b2: number; a1: number; a2: number }

function rbjLowpass(f: number, q: number, sr: number): BiquadCoefs {
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = ((1 - cw) / 2) / a0;
  return { b0, b1: (1 - cw) / a0, b2: b0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0 };
}

function rbjHighpass(f: number, q: number, sr: number): BiquadCoefs {
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = ((1 + cw) / 2) / a0;
  return { b0, b1: (-(1 + cw)) / a0, b2: b0, a1: (-2 * cw) / a0, a2: (1 - alpha) / a0 };
}

function rbjPeaking(f: number, db: number, q: number, sr: number): BiquadCoefs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * cw) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * cw) / a0,
    a2: (1 - alpha / A) / a0,
  };
}

function rbjLowShelf(f: number, db: number, sr: number): BiquadCoefs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const S = 1;
  const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 + (A - 1) * cw + twoSqrtAAlpha;
  return {
    b0: (A * (A + 1 - (A - 1) * cw + twoSqrtAAlpha)) / a0,
    b1: (2 * A * (A - 1 - (A + 1) * cw)) / a0,
    b2: (A * (A + 1 - (A - 1) * cw - twoSqrtAAlpha)) / a0,
    a1: (-2 * (A - 1 + (A + 1) * cw)) / a0,
    a2: (A + 1 + (A - 1) * cw - twoSqrtAAlpha) / a0,
  };
}

function rbjHighShelf(f: number, db: number, sr: number): BiquadCoefs {
  const A = Math.pow(10, db / 40);
  const w = (2 * Math.PI * Math.min(f, sr * 0.49)) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const S = 1;
  const alpha = (sw / 2) * Math.sqrt((A + 1 / A) * (1 / S - 1) + 2);
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  const a0 = A + 1 - (A - 1) * cw + twoSqrtAAlpha;
  return {
    b0: (A * (A + 1 + (A - 1) * cw + twoSqrtAAlpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cw)) / a0,
    b2: (A * (A + 1 + (A - 1) * cw - twoSqrtAAlpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cw)) / a0,
    a2: (A + 1 - (A - 1) * cw - twoSqrtAAlpha) / a0,
  };
}

/** De qué biquads sale cada pendiente (Butterworth). La de 12 lleva el 0,707 de siempre. */
const SLOPE_QS: readonly (readonly number[])[] = [
  [0.707],
  [0.5412, 1.3066],
  [0.5176, 0.7071, 1.9319],
  [0.5098, 0.6013, 0.9, 2.5629],
];

/** `slope`: la opción elegida, de 0 (12 dB por octava) a 3 (48). */
const slopeQs = (slope: number | undefined): readonly number[] => SLOPE_QS[Math.round(slope ?? 0)] ?? SLOPE_QS[0]!;

/** ¿El corte grave o el agudo están haciendo algo? */
export const hpOn = (p: Record<string, number>): boolean => (p['hpFreq'] ?? 20) > 22;
export const lpOn = (p: Record<string, number>): boolean => (p['lpFreq'] ?? 20000) < 19500;

/**
 * Etapas activas del Orbit EQ como biquads RBJ. Mismo orden y mismos umbrales
 * de activación que EqUnit (dsp/effects.ts): HP si > 22 Hz, LP si < 19.5 kHz.
 */
export function eqStages(p: Record<string, number>, sr: number): BiquadCoefs[] {
  const stages: BiquadCoefs[] = [];
  const hp = p['hpFreq'] ?? 20;
  const lp = p['lpFreq'] ?? 20000;
  if (hpOn(p)) for (const q of slopeQs(p['hpSlope'])) stages.push(rbjHighpass(hp, q, sr));
  stages.push(rbjLowShelf(p['lowFreq'] ?? 120, p['lowGain'] ?? 0, sr));
  stages.push(rbjPeaking(p['midFreq'] ?? 1000, p['midGain'] ?? 0, p['midQ'] ?? 1, sr));
  // Las dos campanas de la v4: un proyecto de antes no las trae, y a cero no hacen nada.
  if (p['mid2Gain']) stages.push(rbjPeaking(p['mid2Freq'] ?? 300, p['mid2Gain'], p['mid2Q'] ?? 1, sr));
  if (p['mid3Gain']) stages.push(rbjPeaking(p['mid3Freq'] ?? 3000, p['mid3Gain'], p['mid3Q'] ?? 1, sr));
  stages.push(rbjHighShelf(p['highFreq'] ?? 6000, p['highGain'] ?? 0, sr));
  if (lpOn(p)) for (const q of slopeQs(p['lpSlope'])) stages.push(rbjLowpass(lp, q, sr));
  return stages;
}

/** Lo que el EQ sube o baja a esa frecuencia, en dB. */
export function stagesDb(stages: readonly BiquadCoefs[], f: number, sr: number): number {
  let db = 0;
  for (const c of stages) db += biquadDb(c, f, sr);
  return db;
}

/** Por debajo de esto una ganancia no se oye ni se ve en la curva (dB). */
const FLAT_DB = 0.05;

/**
 * Cuántas bandas están cambiando algo: los dos filtros, con los
 * umbrales de arriba, y las ganancias que no están a cero.
 */
export function eqActiveBands(p: Record<string, number>): number {
  const gain = (key: string): number => (Math.abs(p[key] ?? 0) >= FLAT_DB ? 1 : 0);
  return (
    (hpOn(p) ? 1 : 0) +
    gain('lowGain') +
    gain('midGain') +
    gain('mid2Gain') +
    gain('mid3Gain') +
    gain('highGain') +
    (lpOn(p) ? 1 : 0)
  );
}

/** Magnitud |H(e^jw)| en dB de un biquad a la frecuencia f. */
export function biquadDb(c: BiquadCoefs, f: number, sr: number): number {
  const w = (2 * Math.PI * f) / sr;
  const cw = Math.cos(w);
  const c2w = Math.cos(2 * w);
  const num =
    c.b0 * c.b0 + c.b1 * c.b1 + c.b2 * c.b2 +
    2 * (c.b0 * c.b1 + c.b1 * c.b2) * cw + 2 * c.b0 * c.b2 * c2w;
  const den =
    1 + c.a1 * c.a1 + c.a2 * c.a2 +
    2 * (c.a1 + c.a1 * c.a2) * cw + 2 * c.a2 * c2w;
  return 10 * Math.log10(Math.max(1e-12, num) / Math.max(1e-12, den));
}
