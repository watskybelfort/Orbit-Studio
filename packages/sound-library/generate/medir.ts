/**
 * Banco de medida de los sonidos de fábrica.
 *
 *   npx tsx packages/sound-library/generate/medir.ts [filtro] [--json ruta] [--dir carpeta]
 *
 * Dice en números lo que se puede decir sin oídos: si un archivo empieza o
 * acaba con clic, si lleva DC, si está afinado, cuánto queda de él en un
 * altavoz de móvil, si su timbre se mueve con el tiempo y si el grave es mono.
 * `medirSonido` es pura y la usan también los tests: el listón con el que se
 * aceptó un sonido es el mismo que lo vigila después.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getFft, hannWindow } from '../src/fft';

export interface Wav {
  left: Float32Array;
  right: Float32Array;
  rate: number;
}

/** Lector mínimo de WAV PCM de 16 bits, que es lo que escribe el generador. */
export function leerWav(buf: Buffer): Wav {
  let canales = 1;
  let rate = 44100;
  for (let off = 12; off + 8 <= buf.length; ) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      canales = buf.readUInt16LE(off + 10);
      rate = buf.readUInt32LE(off + 12);
      if (buf.readUInt16LE(off + 22) !== 16) throw new Error('se esperaba PCM de 16 bits');
    } else if (id === 'data') {
      const n = Math.floor(size / 2 / canales);
      const left = new Float32Array(n);
      const right = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        left[i] = buf.readInt16LE(off + 8 + i * 2 * canales) / 32768;
        right[i] =
          canales > 1 ? buf.readInt16LE(off + 10 + i * 2 * canales) / 32768 : left[i]!;
      }
      return { left, right, rate };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('WAV sin datos');
}

const db = (x: number): number => 20 * Math.log10(Math.max(x, 1e-9));

function rms(x: Float32Array, a = 0, b = x.length): number {
  let s = 0;
  const fin = Math.min(b, x.length);
  for (let i = a; i < fin; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, fin - a));
}

/** Biquad Butterworth de 2.º orden (dos en serie = 24 dB/oct). */
export function filtrar(x: Float32Array, tipo: 'hp' | 'lp', fc: number, sr: number): Float32Array {
  const w = (2 * Math.PI * fc) / sr;
  const alfa = Math.sin(w) / Math.SQRT2;
  const c = Math.cos(w);
  const s = tipo === 'lp' ? 1 : -1;
  const b0 = (1 - s * c) / 2;
  const b1 = tipo === 'lp' ? 1 - c : -(1 + c);
  const a0 = 1 + alfa;
  let y = x;
  for (let pasada = 0; pasada < 2; pasada++) {
    const o = new Float32Array(y.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = y[i]!;
      const r = (b0 * v + b1 * x1 + b0 * x2 + 2 * c * y1 - (1 - alfa) * y2) / a0;
      x2 = x1;
      x1 = v;
      y2 = y1;
      y1 = r;
      o[i] = r;
    }
    y = o;
  }
  return y;
}

/** Magnitudes de una ventana de Hann de `n` muestras (con ceros si no llega). */
export function espectro(x: Float32Array, desde: number, n: number, largo = n): Float64Array {
  const fft = getFft(n);
  const w = hannWindow(largo);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < largo; i++) re[i] = (x[desde + i] ?? 0) * w[i]!;
  fft.transform(re, im);
  const m = new Float64Array(n / 2);
  for (let k = 0; k < m.length; k++) m[k] = Math.hypot(re[k]!, im[k]!);
  return m;
}

/** Centroide de potencia (Hz) del tramo. */
function centroide(x: Float32Array, desde: number, largo: number, sr: number): number {
  const n = 4096;
  const m = espectro(x, desde, n, Math.min(largo, n));
  let a = 0;
  let b = 0;
  for (let k = 1; k < m.length; k++) {
    const p = m[k]! * m[k]!;
    a += (p * k * sr) / n;
    b += p;
  }
  return b > 0 ? a / b : 0;
}

/**
 * Desafinación en cents respecto a `f0`: la parcial más fuerte de las ocho
 * primeras armónicas, medida con interpolación parabólica, contra su sitio.
 */
export function centsRespectoA(x: Float32Array, f0: number, sr: number, desdeSeg = 0.15): number {
  const n = 65536;
  const desde = Math.round(desdeSeg * sr);
  const largo = Math.min(32768, x.length - desde);
  if (largo < 4096) return NaN;
  const m = espectro(x, desde, n, largo);
  let mejor = 0;
  let mag = 0;
  let arm = 1;
  for (let h = 1; h <= 8; h++) {
    const lo = Math.floor((f0 * h * 0.95 * n) / sr);
    const hi = Math.ceil((f0 * h * 1.05 * n) / sr);
    for (let k = Math.max(2, lo); k <= hi && k < m.length - 1; k++) {
      if (m[k]! > mag) {
        mag = m[k]!;
        mejor = k;
        arm = h;
      }
    }
  }
  if (mejor === 0) return NaN;
  const [a, b, c] = [m[mejor - 1]!, m[mejor]!, m[mejor + 1]!];
  const d = (0.5 * (a - c)) / (a - 2 * b + c || 1);
  return 1200 * Math.log2(((mejor + d) * sr) / n / (f0 * arm));
}

/**
 * Energía fuera de la serie armónica de `f0`, en dB respecto a la de dentro.
 * En un sonido armónico es ruido + alias; en una campana no dice nada.
 */
export function inarmonicoDb(x: Float32Array, f0: number, sr: number): number {
  const n = 32768;
  const m = espectro(x, Math.round(0.15 * sr), n);
  let dentro = 0;
  let fuera = 0;
  const ancho = Math.max((4 * sr) / n, f0 * 0.12);
  for (let k = Math.floor((f0 * 0.5 * n) / sr); k < m.length; k++) {
    const f = (k * sr) / n;
    const h = Math.max(1, Math.round(f / f0));
    if (Math.abs(f - h * f0) < ancho) dentro += m[k]! ** 2;
    else fuera += m[k]! ** 2;
  }
  return 10 * Math.log10(Math.max(fuera, 1e-20) / Math.max(dentro, 1e-20));
}

export interface Medidas {
  durSec: number;
  picoDb: number;
  /** Media de la señal: por encima de -60 se come margen y hace clic al cortar. */
  dcDb: number;
  /** Primera muestra y último milisegundo, en dBFS: el escalón de los bordes. */
  inicioDb: number;
  finDb: number;
  ataqueMs: number;
  crestaDb: number;
  /** Lo que pierde al pasar por un altavoz que no baja de 200 Hz. */
  movilDb: number;
  /** Centroide en los primeros 40 ms y en 40 ms a 200 ms del ataque. */
  brilloAtaque: number;
  brilloCola: number;
  /** Lateral por debajo de 110 Hz respecto al centro (0 = tan ancho como mono). */
  graveLadoDb: number;
  correlacion: number;
}

export function medirSonido({ left, right, rate }: Wav): Medidas {
  const n = left.length;
  const mid = new Float32Array(n);
  const lado = new Float32Array(n);
  let p = 0;
  let dc = 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i]!;
    const r = right[i]!;
    mid[i] = (l + r) / 2;
    lado[i] = (l - r) / 2;
    p = Math.max(p, Math.abs(l), Math.abs(r));
    dc += mid[i]!;
    ll += l * l;
    rr += r * r;
    lr += l * r;
  }
  let iPico = 0;
  while (iPico < n - 1 && Math.abs(mid[iPico]!) < 0.7 * p) iPico++;
  let iIni = 0;
  while (iIni < iPico && Math.abs(mid[iIni]!) < 0.01 * p) iIni++;
  let fin = 0;
  for (let i = Math.max(0, n - Math.round(rate / 1000)); i < n; i++) {
    fin = Math.max(fin, Math.abs(left[i]!), Math.abs(right[i]!));
  }
  const v = Math.round(0.04 * rate);
  // Rellenar por delante deja que el paso alto se asiente sin inventar energía.
  const total = rms(mid);
  const lp = rms(filtrar(mid, 'lp', 110, rate));
  const lpLado = rms(filtrar(lado, 'lp', 110, rate));
  return {
    durSec: n / rate,
    picoDb: db(p),
    dcDb: db(Math.abs(dc / n)),
    inicioDb: db(Math.max(Math.abs(left[0]!), Math.abs(right[0]!))),
    finDb: db(fin),
    ataqueMs: ((iPico - iIni) / rate) * 1000,
    crestaDb: db(p) - db(rms(mid, iIni, Math.min(n, iIni + Math.round(0.3 * rate)))),
    movilDb: db(rms(filtrar(mid, 'hp', 200, rate))) - db(total),
    brilloAtaque: centroide(mid, iIni, v, rate),
    brilloCola: centroide(mid, iIni + Math.round(0.2 * rate), v, rate),
    graveLadoDb: Math.max(-99, db(lpLado) - db(lp)),
    correlacion: ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1,
  };
}

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
/** Raíz de los 808 del pack: todos entre C1 (24) y B1 (35). */
const NOTAS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const midi808 = (keyRoot: string): number => 24 + NOTAS.indexOf(keyRoot);

interface Entrada {
  id: string;
  file: string;
  category: string;
  keyRoot?: string;
  samples?: { file: string; rootMidi: number; velHigh?: number }[];
}

function main(): void {
  const args = process.argv.slice(2);
  const opcion = (k: string): string | undefined => {
    const i = args.indexOf(k);
    return i < 0 ? undefined : args.splice(i, 2)[1];
  };
  const json = opcion('--json');
  const dir =
    opcion('--dir') ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'factory');
  const filtro = args[0] ?? '';
  const { entries } = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as {
    entries: Entrada[];
  };
  const filas: Record<string, unknown>[] = [];
  for (const e of entries) {
    if (!e.id.includes(filtro)) continue;
    for (const s of e.samples ?? [{ file: e.file, rootMidi: -1 }]) {
      const wav = leerWav(fs.readFileSync(path.join(dir, s.file)));
      const midi =
        s.rootMidi >= 0
          ? s.rootMidi
          : e.category === '808s' && e.keyRoot
            ? midi808(e.keyRoot)
            : undefined;
      const fila: Record<string, unknown> = { file: s.file.replace(/\.wav$/, ''), ...medirSonido(wav) };
      if (midi !== undefined) {
        fila.cents = centsRespectoA(wav.left, hz(midi), wav.rate);
        fila.inarmDb = inarmonicoDb(wav.left, hz(midi), wav.rate);
      }
      filas.push(fila);
    }
  }
  const claves = [...new Set(filas.flatMap((f) => Object.keys(f)))];
  console.log(claves.join('\t'));
  for (const f of filas) {
    console.log(
      claves
        .map((k) => {
          const v = f[k];
          return typeof v !== 'number' ? (v ?? '-') : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
        })
        .join('\t'),
    );
  }
  if (json !== undefined) fs.writeFileSync(json, JSON.stringify(filas, null, 1));
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
