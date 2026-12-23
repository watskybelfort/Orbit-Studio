/** Los golpes de la fábrica, de WAV a FLAC con el codificador del motor. Solo se ejecuta al construir (herramientas/sonidos.ts). */

import { encodeFlac, encodeFlacStream } from '@orbit/engine';
import { golpesDeFabrica, urlDeSonido } from './kits';

/** Un WAV de 16 bits, que es como están los de la fábrica. */
function leerWav(b: Uint8Array): { izquierda: Float32Array; derecha: Float32Array | null; hz: number } {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let canales = 0;
  let hz = 0;
  for (let i = 12; i + 8 <= b.length; ) {
    const trozo = String.fromCharCode(...b.subarray(i, i + 4));
    const largo = v.getUint32(i + 4, true);
    if (trozo === 'fmt ') {
      if (v.getUint16(i + 22, true) !== 16) throw new Error('no es un WAV de 16 bits');
      canales = v.getUint16(i + 10, true);
      hz = v.getUint32(i + 12, true);
    }
    if (trozo === 'data') {
      const n = Math.floor(Math.min(largo, b.length - i - 8) / 2 / canales);
      // Entre 32767 y no 32768: es lo que multiplica el codificador, y así salen los mismos enteros.
      const lado = (c: number) => Float32Array.from({ length: n }, (_, k) => v.getInt16(i + 8 + (k * canales + c) * 2, true) / 32767);
      const izquierda = lado(0);
      return { izquierda, derecha: canales > 1 ? lado(1) : null, hz };
    }
    i += 8 + largo + (largo % 2);
  }
  throw new Error('el WAV no trae sonido');
}

/** El resto de dividir por el polinomio de la norma: 8 bits para la cabecera de un trozo, 16 para el trozo entero. */
function crc(b: Uint8Array, bits: 8 | 16, polinomio: number): number {
  let c = 0;
  for (const x of b) {
    c ^= x << (bits - 8);
    for (let i = 0; i < 8; i++) c = (c & (1 << (bits - 1)) ? (c << 1) ^ polinomio : c << 1) & ((1 << bits) - 1);
  }
  return c;
}

/**
 * Un FLAC de un canal. El codificador del motor solo los hace de dos, y un golpe
 * mono pesaría el doble. Con el derecho en silencio, ese canal son justo los tres
 * últimos bytes de cada trozo: se quitan, y se corrige lo que decía que eran dos.
 */
function enMono(muestras: Float32Array, hz: number): Uint8Array {
  const { header, frames } = encodeFlacStream(muestras, new Float32Array(muestras.length), hz);
  // Los canales, menos uno: tres bits detrás de los veinte de la frecuencia.
  header[20]! &= 0b11110001;
  const trozos = frames.map((f) => {
    const t = f.slice(0, -3);
    t[3]! &= 0x0f;
    // La cabecera son siete bytes mientras haya menos de 128 trozos: once segundos.
    if (t[4]! > 127) throw new Error('un golpe de más de once segundos');
    t[7] = crc(t.subarray(0, 7), 8, 0x07);
    const c = crc(t.subarray(0, -2), 16, 0x8005);
    t.set([c >> 8, c & 255], t.length - 2);
    return t;
  });
  const flac = new Uint8Array(trozos.reduce((n, t) => n + t.length, header.length));
  flac.set(header);
  let en = header.length;
  for (const t of trozos) {
    flac.set(t, en);
    en += t.length;
  }
  return flac;
}

export function hornear(leer: (archivo: string) => Uint8Array): { ruta: string; bytes: Uint8Array }[] {
  return golpesDeFabrica().map(({ id, archivo }) => {
    const { izquierda, derecha, hz } = leerWav(leer(archivo));
    return { ruta: urlDeSonido(id), bytes: derecha ? encodeFlac(izquierda, derecha, hz) : enMono(izquierda, hz) };
  });
}
