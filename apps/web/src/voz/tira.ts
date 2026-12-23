/**
 * La tira de la voz: cinco segundos de lo que se canta y de dónde lo deja el
 * afinador, como la de la app. Aquí se calculan los trazos; los pinta el
 * navegador, y son los mismos para el ejemplo que viene en la página y para la
 * voz en directo.
 *
 * No hay píxeles: a lo ancho son milisegundos y a lo alto, semitonos. De cuánto
 * ocupa cada cosa se encarga el CSS.
 */

import { GAP_MS, GRAPH_WINDOW_SEC } from '../../../../packages/ui/src/editors/autotune/pitch-graph';
import { isVoiced, type TunePoint } from '../../../../packages/ui/src/editors/autotune/tune-history';
import type { Ajuste } from './pista';

/** Lo que se ve de una vez, en milisegundos. Lo mismo que en la app. */
export const VENTANA = GRAPH_WINDOW_SEC * 1000;
/** Los semitonos que se ven: una octava. */
export const FILAS = 12;
/** Hasta dónde llega la tira, del bajo más hondo a la soprano. */
export const GRAVE = 36;
export const AGUDO = 84;
/** Las filas que hay entre los dos. */
export const TODAS = AGUDO - GRAVE + 1;

/** A qué altura cae una nota: semitonos desde lo alto de la tira hasta su centro. */
export const alturaDe = (midi: number) => AGUDO + 0.5 - midi;

/** Más juntos que esto, dos puntos caen en el mismo píxel. */
const JUNTOS = 8;

export interface Trazos {
  voz: string;
  orbit: string;
  /** Lo que hay entre las dos: lo que corrige. */
  entre: string;
}

/** Los tres trazos, con el instante `base` en el borde derecho. Se cortan donde no hay voz. */
export function trazar(puntos: readonly TunePoint[], base: number): Trazos {
  const hecho: Trazos = { voz: '', orbit: '', entre: '' };
  let voz: string[] = [];
  let orbit: string[] = [];
  let antes = -Infinity;
  const cortar = () => {
    if (voz.length > 1) {
      const ida = `M${voz.join('L')}`;
      hecho.voz += ida;
      hecho.orbit += `M${orbit.join('L')}`;
      hecho.entre += `${ida}L${orbit.reverse().join('L')}Z`;
    }
    voz = [];
    orbit = [];
  };
  for (const p of puntos) {
    if (!isVoiced(p) || !Number.isFinite(p.output)) {
      cortar();
      continue;
    }
    if (p.t - antes < JUNTOS) continue;
    if (p.t - antes > GAP_MS) cortar();
    const x = Math.round(p.t - base + VENTANA);
    voz.push(`${x} ${alturaDe(p.input).toFixed(2)}`);
    orbit.push(`${x} ${alturaDe(p.output).toFixed(2)}`);
    antes = p.t;
  }
  cortar();
  return hecho;
}

/** Lo que hay en el instante `ahora`: el último punto que ya ha llegado a él, o nada si ahí no se canta. */
export function puntoEn(puntos: readonly TunePoint[], ahora: number): TunePoint | null {
  let i = puntos.length - 1;
  while (i >= 0 && puntos[i]!.t > ahora) i--;
  const p = puntos[i];
  return p && ahora - p.t < GAP_MS && isVoiced(p) ? p : null;
}

export interface Lectura {
  /** La nota a la que va, en MIDI. */
  nota: number;
  /** A cuántos cents de ella entras, y a cuántos te deja Orbit. */
  voz: number;
  orbit: number;
}

const mediana = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;

/** Lo que se lee en el centro del anillo: la nota de ahora, con la mediana de lo que lleva sonando para que no baile. */
export function leerNota(puntos: readonly TunePoint[]): Lectura | null {
  const conVoz = puntos.filter(isVoiced);
  // Con poca fuerza, el motor da la nota con decimales.
  const nota = Math.round(conVoz.at(-1)?.target ?? NaN);
  if (!Number.isFinite(nota)) return null;
  const suyos = conVoz.filter((p) => Math.round(p.target) === nota);
  return { nota, voz: mediana(suyos.map((p) => (p.input - nota) * 100)), orbit: mediana(suyos.map((p) => (p.output - nota) * 100)) };
}

/* ── El ejemplo ──────────────────────────────────────────────────────────── */

/** Centésimas de semitono sobre una nota. `null`, donde no hay voz. */
export type Linea = readonly (number | null)[];

export interface Ejemplo {
  /** Desde qué nota se cuenta, en MIDI. */
  desde: number;
  voz: Linea;
  /** La salida del afinador, medida en cada una de `FUERZAS`. */
  afinada: readonly Linea[];
}

/** Las posiciones de la fuerza que se midieron; entre dos, se mezcla. Son las de los estilos de la app. */
export const FUERZAS = [0, 25, 50, 75, 100] as const;

/** El ejemplo, como si se acabara de cantar y terminara en `hasta`. */
export function cantarEjemplo({ desde, voz, afinada }: Ejemplo, { fuerza, afinado }: Ajuste, hasta: number): TunePoint[] {
  const paso = VENTANA / voz.length;
  const i = Math.min(FUERZAS.length - 2, Math.floor(fuerza / 25));
  const cuanto = (fuerza - FUERZAS[i]!) / 25;
  return voz.map((v, n) => {
    const t = hasta - (voz.length - 1 - n) * paso;
    if (v === null) return { t, input: NaN, target: NaN, output: NaN, voiced: false };
    const [a, b, clavada] = [afinada[i]![n]!, afinada[i + 1]![n]!, afinada.at(-1)![n]!];
    // Con la fuerza al máximo la salida ya es la nota, salvo mientras el afinador aún no sabe cuál es.
    return { t, input: desde + v / 100, target: Math.round(desde + clavada / 100), output: desde + (afinado ? a + (b - a) * cuanto : v) / 100, voiced: true };
  });
}
