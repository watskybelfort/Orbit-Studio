/**
 * El ejemplo de la sección de la voz: una frase sintética, desafinada a
 * propósito, pasada por el afinador de Orbit. Las dos líneas son lo que el motor
 * mide a la entrada y a la salida, igual que con un micro.
 *
 * Solo se ejecuta al construir la página. No suena: es un dibujo.
 */

import { compileProject, KernelCore } from '@orbit/engine';
import { beatDePortada, pistaDeVoz, TONO } from '../estudio/beat';
import { AFINADOR, conVoz } from './pista';
import { type Ejemplo, FUERZAS, type Linea, VENTANA } from './tira';

const HZ = 48000;
/** Un punto cada 25 ms: más no se ve. */
const PUNTOS = 200;

/** Cada nota: a qué altura iba, cuánto se fue y cuánto dura, en semicorcheas a 140. */
const FRASE: readonly (readonly [nota: number, desvio: number, dura: number])[] = [
  [56, -0.34, 4], [58, 0.31, 4], [60, -0.38, 6], [58, 0.27, 2], [56, 0.36, 4], [53, -0.29, 6], [0, 0, 2], [56, 0.33, 4], [60, 0.24, 3], [63, -0.41, 5], [60, 0.3, 7],
];
const SEMICORCHEA = 60 / 140 / 4;

/** La altura que canta la voz en cada instante: entra resbalando, se queda donde no es y vibra si la nota dura. */
function altura(t: number): number {
  let de = 0;
  let antes = 54;
  for (const [nota, desvio, dura] of FRASE) {
    const largo = dura * SEMICORCHEA;
    const va = t - de;
    if (va < largo) {
      if (!nota) return 0;
      const llega = 1 - Math.exp(-va / 0.035);
      const vibra = 0.2 * Math.min(1, Math.max(0, va - 0.22) / 0.2) * Math.sin(va * 2 * Math.PI * 5.4);
      return antes + (nota + desvio - antes) * llega + vibra;
    }
    if (nota) antes = nota + desvio;
    de += largo;
  }
  return 0;
}

/** Una «a» de mentira: armónicos con la envolvente de tres formantes. */
export function vozSintetica(hz = HZ, segundos = VENTANA / 1000): Float32Array {
  const voz = new Float32Array(Math.round(hz * segundos));
  let fase = 0;
  let nivel = 0;
  for (let i = 0; i < voz.length; i++) {
    const midi = altura(i / hz);
    nivel += ((midi ? 1 : 0) - nivel) * 0.002;
    const f0 = midi ? 440 * 2 ** ((midi - 69) / 12) : 0;
    fase += (2 * Math.PI * f0) / hz;
    let v = 0;
    for (let k = 1; k * f0 < 5000 && f0; k++) {
      let peso = 0;
      for (const [f, ancho] of [[730, 90], [1090, 110], [2440, 170]] as const) peso += 1 / Math.hypot(1, (k * f0 - f) / (ancho / 2));
      v += (peso * Math.sin(k * fase)) / k;
    }
    voz[i] = v * nivel * 0.12;
  }
  return voz;
}

/** La tónica más cercana a lo que canta: las líneas se cuentan desde ella. */
const DESDE = 48 + TONO.root;

function medir(fuerza: number, voz: Float32Array): { voz: Linea; afinada: Linea } {
  const { proyecto, modo } = conVoz(beatDePortada(true), { fuerza, afinado: true });
  const k = new KernelCore(HZ);
  k.handleMessage({ type: 'snapshot', project: compileProject(proyecto, modo) });
  k.handleMessage({ type: 'setLiveInput', listening: true, monitor: true, trackIndex: pistaDeVoz(proyecto), gain: 1 });
  k.handleMessage({ type: 'watchTune', slotId: AFINADOR });
  const [l, r] = [new Float32Array(128), new Float32Array(128)];
  const visto: (readonly [number, number, boolean])[] = [];
  for (let i = 0; i + 128 <= voz.length; i += 128) {
    k.process(l, r, 128, voz.subarray(i, i + 128));
    if ((i / 128) % 16 !== 15) continue;
    const { tune } = k.meterFrame();
    for (let j = 0; tune && j < tune.length; j += 4) visto.push([tune[j]!, tune[j + 2]!, tune[j + 3]! >= 0.5]);
  }
  const linea = (cual: 0 | 1): Linea => Array.from({ length: PUNTOS }, (_, i) => {
    const p = visto[Math.round((i / (PUNTOS - 1)) * (visto.length - 1))]!;
    return p[2] && Number.isFinite(p[cual]) ? Math.round((p[cual] - DESDE) * 100) : null;
  });
  return { voz: linea(0), afinada: linea(1) };
}

let hecho: Ejemplo | null = null;

export function ejemplo(): Ejemplo {
  if (hecho) return hecho;
  const voz = vozSintetica();
  const medidas = FUERZAS.map((f) => medir(f, voz));
  hecho = { desde: DESDE, voz: medidas[0]!.voz, afinada: medidas.map((m) => m.afinada) };
  return hecho;
}
