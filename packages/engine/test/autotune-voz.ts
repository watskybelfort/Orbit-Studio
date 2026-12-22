/**
 * Una voz sintética con verdad de tono por muestra, para medir el Autotune con
 * algo parecido a rap y canto: pulso glotal con jitter y shimmer, aspiración
 * que late con el pulso y cinco formantes en cascada. Sale del banco del
 * crítico de la v3.24; determinista (semilla).
 */

export const hzOfMidi = (m: number): number => 440 * 2 ** ((m - 69) / 12);

export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FORMANTS = {
  a: [730, 1200, 2500, 3500, 4300],
  e: [470, 1900, 2550, 3500, 4300],
  i: [290, 2250, 2950, 3600, 4300],
  o: [470, 880, 2450, 3400, 4200],
  u: [310, 760, 2300, 3300, 4200],
  m: [250, 1050, 2100, 3100, 4000],
  l: [360, 1250, 2600, 3400, 4200],
} as const;
const WIDTHS = [70, 90, 130, 200, 280];
type Phone = keyof typeof FORMANTS;

export interface Segment {
  seconds: number;
  /** Sin fonema: silencio. */
  phone?: Phone;
  /** Tono en MIDI según la fracción recorrida y el tiempo del segmento. */
  pitch?: (u: number, t: number) => number;
  gain?: number;
  breath?: number;
  jitter?: number;
}

export interface Voice {
  x: Float32Array;
  /** Tono cantado en cada muestra (NaN fuera de lo sonoro). */
  truth: Float32Array;
}

export function voice(sr: number, segments: Segment[], opts: { seed?: number; scale?: number; breath?: number; level?: number } = {}): Voice {
  const { seed = 1, scale = 1, breath = 0.02, level = -20 } = opts;
  const rnd = seeded(seed);
  const gauss = (): number => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const total = Math.round(segments.reduce((a, s) => a + s.seconds, 0) * sr);
  const x = new Float32Array(total);
  const truth = new Float32Array(total).fill(NaN);
  const freq: number[] = FORMANTS.a.map((f) => f * scale);
  const res = WIDTHS.map(() => ({ a: 0, b: 0, c: 0, y1: 0, y2: 0 }));
  const tune = (q: number): void => {
    const r = Math.exp((-Math.PI * WIDTHS[q]!) / sr);
    const f = res[q]!;
    f.c = -r * r;
    f.b = 2 * r * Math.cos((2 * Math.PI * freq[q]!) / sr);
    f.a = 1 - f.b - f.c;
  };
  for (let q = 0; q < 5; q++) tune(q);
  let phase = 0;
  let period = 1;
  let amp = 1;
  let lp = 0;
  let k = 0;
  for (const s of segments) {
    const n = Math.round(s.seconds * sr);
    for (let i = 0; i < n && k < total; i++, k++) {
      let src = 0;
      if (s.phone) {
        const env = Math.min(1, i / (sr * 0.008)) * Math.min(1, (n - i) / (sr * 0.012));
        const m = s.pitch!(i / n, i / sr);
        truth[k] = m;
        phase += (hzOfMidi(m) * period) / sr;
        if (phase >= 1) {
          phase -= 1;
          period = 1 + (s.jitter ?? 0.006) * gauss();
          amp = 1 + 0.05 * gauss();
        }
        const y = phase / 0.6;
        const glottal = y < 1 ? 2 * y - 3 * y * y : 0;
        src = (glottal * amp + 3 * (s.breath ?? breath) * gauss() * (y < 1 ? 1 : 0.4)) * (s.gain ?? 1) * env;
        if (i % 16 === 0) {
          for (let q = 0; q < 5; q++) {
            freq[q]! += (FORMANTS[s.phone][q]! * scale - freq[q]!) * (1 - Math.exp(-16 / (sr * 0.015)));
            tune(q);
          }
        }
      }
      lp += (1 - Math.exp((-2 * Math.PI * 3500) / sr)) * (src - lp);
      let v = lp;
      for (const f of res) {
        const y = f.a * v + f.b * f.y1 + f.c * f.y2;
        f.y2 = f.y1;
        f.y1 = y;
        v = y;
      }
      x[k] = v;
    }
  }
  let e = 0;
  let c = 0;
  for (let i = 0; i < total; i++) if (!Number.isNaN(truth[i]!)) (e += x[i]! ** 2), c++;
  const g = 10 ** (level / 20) / Math.sqrt(e / c);
  for (let i = 0; i < total; i++) x[i] = x[i]! * g;
  return { x, truth };
}

const VOWELS: Phone[] = ['a', 'e', 'i', 'o', 'u'];

/** Rap: sílabas de 75-185 ms con «m», «l» o un corte delante, que caen al final de cada frase. */
export function rap(base: number, syllables: number, seed: number): Segment[] {
  const rnd = seeded(seed);
  const out: Segment[] = [{ seconds: 0.15 }];
  let i = 0;
  while (i < syllables) {
    const n = 5 + Math.floor(rnd() * 5);
    for (let j = 0; j < n && i < syllables; j++, i++) {
      const c = rnd();
      const b = base + 3 - (4 * j) / n + (rnd() - 0.5) * 3;
      const slope = (rnd() - 0.6) * 3;
      if (c < 0.35) out.push({ seconds: 0.05, phone: 'm', pitch: () => b, gain: 0.5 });
      else if (c < 0.6) out.push({ seconds: 0.035, phone: 'l', pitch: () => b, gain: 0.6 });
      else out.push({ seconds: 0.03 });
      out.push({
        seconds: 0.075 + rnd() * 0.11,
        phone: VOWELS[Math.floor(rnd() * 5)]!,
        pitch: (u) => b + slope * u + (u < 0.15 ? -1.2 * (1 - u / 0.15) : 0),
        gain: 0.7 + 0.5 * rnd(),
      });
    }
    out.push({ seconds: 0.09, phone: 'a', pitch: (u) => base - 2 - 2.5 * u, gain: 0.35, jitter: 0.03, breath: 0.06 }, { seconds: 0.25 });
  }
  return out;
}

/** Canto: notas de 300-800 ms con vibrato, en grados de la escala menor sobre `base`. */
export function melody(base: number, notes: number, seed: number): Segment[] {
  const rnd = seeded(seed);
  const degrees = [0, 2, 3, 5, 7, 8, 10];
  const out: Segment[] = [{ seconds: 0.15 }];
  for (let i = 0; i < notes; i++) {
    const m = base + degrees[Math.floor(rnd() * 7)]! + (rnd() - 0.5) * 0.6;
    out.push({
      seconds: 0.3 + rnd() * 0.5,
      phone: VOWELS[Math.floor(rnd() * 5)]!,
      pitch: (_u, t) => m + 0.35 * Math.max(0, Math.min(1, (t - 0.15) / 0.2)) * Math.sin(2 * Math.PI * 5.6 * t) - (t < 0.05 ? 0.8 * (1 - t / 0.05) : 0),
    });
  }
  return out;
}
