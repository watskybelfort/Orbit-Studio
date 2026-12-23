/**
 * El anillo como octava: los 16 pasos del compás se juntan en 12 notas, con la
 * tónica a las doce y un semitono cada 30 grados. Cuatro huecos se cierran, los
 * otros doce se ensanchan hasta ocupar su sitio, y los que son del tono engordan
 * para que quepa su nombre.
 *
 * Son trazos SVG en la retícula del logo, con el centro en el 0,0: los mismos al
 * construir la página que en el navegador.
 */

import { ARRIBA, BOMBO, PASOS, VUELTA } from './geometria';

export const NOTAS = 12;
/** Lo que tardan los pasos en ser notas, en ms. */
export const DURA_NOTAS = 900;

/** Dónde cae una nota, contada en semitonos desde la tónica. Con decimales, lo que se canta entre dos. */
export const anguloDeNota = (semitonos: number) => ARRIBA + (semitonos / NOTAS) * VUELTA;
export const gradosDeNota = (semitonos: number) => (semitonos / NOTAS) * 360;

/** Alto de una nota del tono, con sitio para su nombre, y de una de fuera. */
const DEL_TONO = 5.4;
const DE_FUERA = 2;
const JUNTA = 0.024;
const ESQUINA = 0.8;

const mezcla = (a: number, b: number, t: number) => a + (b - a) * t;
/** Llega sin pasarse, a los `ms` de soltarlo. */
const llegar = (ms: number, prisa: number) => (ms <= 0 ? 0 : 1 - (1 + (prisa * ms) / 1000) * Math.exp((-prisa * ms) / 1000));

const n = (x: number) => Number(x.toFixed(3));
const punto = (r: number, a: number) => `${n(Math.cos(a) * r)} ${n(Math.sin(a) * r)}`;

/** Un trozo de aro con las esquinas redondeadas. */
export function trozo(r: number, alto: number, a0: number, a1: number, esquina: number): string {
  const [fuera, dentro] = [r + alto / 2, r - alto / 2];
  const q = Math.min(esquina, alto / 2, ((a1 - a0) * dentro) / 2.2);
  if (q < 0.01) return '';
  // Dónde toca cada esquina el arco de fuera y el de dentro, y a qué altura los lados.
  const [f, d] = [Math.asin(q / (fuera - q)), Math.asin(q / (dentro + q))];
  const [alta, baja] = [(fuera - q) * Math.cos(f), (dentro + q) * Math.cos(d)];
  const curva = `A${n(q)} ${n(q)} 0 0 1 `;
  return `M${punto(baja, a0)}L${punto(alta, a0)}${curva}${punto(fuera, a0 + f)}A${n(fuera)} ${n(fuera)} 0 0 1 ${punto(fuera, a1 - f)}${curva}${punto(alta, a1)}L${punto(baja, a1)}${curva}${punto(dentro, a1 - d)}A${n(dentro)} ${n(dentro)} 0 0 0 ${punto(dentro, a0 + d)}${curva}${punto(baja, a0)}Z`;
}

/** Qué nota acaba siendo el paso `s`, o ninguna: el cuarto de cada tiempo se cierra. */
export const notaDelPaso = (s: number): number | null => (s % 4 === 3 ? null : s - Math.floor(s / 4));

/** Los 16 trozos a los `T` ms de empezar: en 0, los pasos; en `DURA_NOTAS`, las notas. Uno vacío ya no está. */
export function trozosEn(T: number, escala: readonly number[]): string[] {
  const fin = T >= DURA_NOTAS;
  const junta = fin ? 1 : llegar(T, 9);
  const paso = VUELTA / PASOS;
  let a = ARRIBA - (VUELTA / NOTAS / 2) * junta;
  return Array.from({ length: PASOS }, (_, s) => {
    const nota = notaDelPaso(s);
    const ancho = nota === null ? paso * (1 - junta) : mezcla(paso, VUELTA / NOTAS, junta);
    const de = a;
    a += ancho;
    const engorda = fin ? 1 : llegar(T - 214 - (nota ?? 0) * 27, 16);
    const alto = nota === null ? BOMBO.h * (1 - junta) : mezcla(BOMBO.h, escala.includes(nota) ? DEL_TONO : DE_FUERA, engorda);
    return trozo(BOMBO.r, alto, de + JUNTA, a - JUNTA, ESQUINA);
  });
}

/** El arco que va de lo que cantas a donde te deja Orbit, por el lado corto. */
export function arco(r: number, de: number, a: number): string {
  let falta = (a - de) % NOTAS;
  if (falta > NOTAS / 2) falta -= NOTAS;
  if (falta < -NOTAS / 2) falta += NOTAS;
  return `M${punto(r, anguloDeNota(de))}A${r} ${r} 0 0 ${falta < 0 ? 0 : 1} ${punto(r, anguloDeNota(de + falta))}`;
}

/** Dónde va el nombre de una nota. */
export const sitioDeNombre = (semitonos: number) => {
  const a = anguloDeNota(semitonos);
  return { x: n(Math.cos(a) * BOMBO.r), y: n(Math.sin(a) * BOMBO.r) };
};
