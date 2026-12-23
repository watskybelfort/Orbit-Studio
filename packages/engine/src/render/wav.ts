/** Codificador WAV: 16-bit, 24-bit o float32. */

export type WavDepth = 16 | 24 | 32;

export interface QuantizeOptions {
  /**
   * Dither TPDF (±1 LSB) al cuantizar a 16 bits; a 24 bits y en float no hace
   * nada. Sin él, en las colas de reverb y los fundidos de un master a
   * −14 LUFS la cuantización a 16 bits es distorsión correlada con la señal
   * (se oye con ganancia alta o al normalizar), no ruido. Apagado por
   * defecto: es para el ENTREGABLE (el export del master y sus stems), no para
   * los WAV de trabajo —un sample que se edita y se vuelve a guardar sumaría
   * ruido en cada pasada—, ni para los packs generados, cuyo contenido tiene
   * que salir igual byte a byte.
   */
  dither?: boolean;
  /**
   * Semilla del generador del dither. Fija por defecto: el mismo audio da el
   * mismo archivo, export tras export (y los tests son reproducibles).
   */
  seed?: number;
  /** Solo en flotante: lo que pasa de 0 dBFS se escribe entero en vez de recortarse. Para los stems, que se suman. */
  overs?: boolean;
}

/** Semilla por defecto del dither: cualquiera distinta de 0, pero siempre la misma. */
export const DITHER_SEED = 0x2545f491;

/**
 * Cuantizador a entero con dither TPDF opcional. `next(x)` devuelve
 * `round(clamp(x)·scale + d)` recortado a ±scale, con `d` la diferencia de dos
 * uniformes en [0, 1) (triangular en (−1, 1) LSB). Sin dither es exactamente
 * el `Math.round(clamp(x)·scale)` de siempre. El generador es un xorshift32,
 * determinista: misma semilla, misma secuencia. Se llama en orden de muestra
 * intercalada (L, R, L, R…), así que WAV y FLAC dan los mismos enteros.
 */
export class Quantizer {
  private s: number;
  private readonly dither: boolean;

  constructor(
    private readonly scale: number,
    opts: QuantizeOptions = {},
  ) {
    this.dither = opts.dither === true && scale <= 32767;
    this.s = (opts.seed ?? DITHER_SEED) | 0 || 1;
  }

  private uniform(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x | 0;
    return (x >>> 0) / 4294967296;
  }

  next(x: number): number {
    const c = Math.max(-1, Math.min(1, x));
    if (!this.dither) return Math.round(c * this.scale);
    const d = this.uniform() - this.uniform();
    const q = Math.round(c * this.scale + d);
    return q > this.scale ? this.scale : q < -this.scale ? -this.scale : q;
  }
}

export function encodeWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  depth: WavDepth = 16,
  opts: QuantizeOptions = {},
): Uint8Array {
  const nFrames = left.length;
  const isFloat = depth === 32;
  const bytesPerSample = depth / 8;
  const blockAlign = bytesPerSample * 2;
  const dataSize = nFrames * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, isFloat ? 3 : 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, depth, true);
  writeStr(36, 'data');
  v.setUint32(40, dataSize, true);

  let off = 44;
  const q16 = new Quantizer(32767, opts);
  for (let i = 0; i < nFrames; i++) {
    for (const ch of [left, right]) {
      const x = Math.max(-1, Math.min(1, ch[i]!));
      if (isFloat) {
        v.setFloat32(off, opts.overs ? ch[i]! : x, true);
      } else if (depth === 24) {
        const s = Math.round(x * 8388607);
        v.setUint8(off, s & 0xff);
        v.setUint8(off + 1, (s >> 8) & 0xff);
        v.setUint8(off + 2, (s >> 16) & 0xff);
      } else {
        v.setInt16(off, q16.next(x), true);
      }
      off += bytesPerSample;
    }
  }
  return new Uint8Array(buf);
}
