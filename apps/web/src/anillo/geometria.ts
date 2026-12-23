/**
 * La geometría del anillo. Aritmética pura, en la retícula del logo: 64 de lado
 * y el centro en el 0,0.
 *
 * El aro del logo YA ES un compás. Tiene el radio y el grosor del carril del
 * bombo, y su hueco mide 46 grados: dos semicorcheas de dieciséis son 45. El
 * logo es un compás con los pasos 2 y 3 vacíos. De ahí sale todo lo demás.
 */

export const PASOS = 16;
export const VUELTA = Math.PI * 2;
/** El paso 1 empieza a las doce. */
export const ARRIBA = -Math.PI / 2;
/** El satélite en reposo: en el hueco del aro, a 45 grados. */
export const REPOSO = -Math.PI / 4;

/** Los tres carriles que se tocan, de fuera adentro. */
export const CARRILES = ['bombo', 'caja', 'hats'] as const;

/** Radio y alto de cada carril; el del bombo es el aro del logo. */
export const BOMBO = { r: 26, h: 4 };
export const CAJA = { r: 21.2, h: 3.2 };
export const HATS = { r: 17, h: 3.4 };
export const ORBITA = 30.4;
/** El 808 es una cinta entre estos dos radios: cuanto más fuera, más agudo. */
export const CINTA = { de: 10.4, a: 13.8 };

/**
 * Hasta dónde responde el dedo. Es la banda entera, no solo el dibujo: con el
 * anillo a 292 px, el más pequeño, el hueco más estrecho mide 24.
 */
const BANDAS: readonly (readonly [number, number])[] = [[24, 31.5], [18.7, 24], [12, 18.7]];
/** Dentro de este radio están las barras: ahí se para. */
const CENTRO = 9;

export interface Hueco {
  carril: number;
  paso: number;
}

/** Ángulo del paso `s`, en su mitad si se pide `s + 0.5`. */
export const angulo = (s: number): number => ARRIBA + (s / PASOS) * VUELTA;

/** Qué hay en un punto del anillo, en la retícula: un hueco, el centro o nada. */
export function enPunto(x: number, y: number): Hueco | 'centro' | null {
  const r = Math.hypot(x, y);
  if (r < CENTRO) return 'centro';
  const carril = BANDAS.findIndex(([de, a]) => r >= de && r < a);
  if (carril < 0) return null;
  const vuelta = ((Math.atan2(y, x) - ARRIBA) / VUELTA + 1) % 1;
  return { carril, paso: Math.floor(vuelta * PASOS) % PASOS };
}

/** Pasos que separan a `s` del hueco del logo. 0 son los dos que faltan. La grieta avanza en este orden. */
export function distancia(s: number): number {
  const d = Math.abs(s + 0.5 - 2);
  return Math.min(d, PASOS - d) - 0.5;
}

/** Flechas: izquierda y derecha, paso; arriba y abajo, carril. Inicio y Fin, los extremos. */
export function mover({ carril, paso }: Hueco, tecla: string): Hueco | null {
  switch (tecla) {
    case 'ArrowRight': return { carril, paso: (paso + 1) % PASOS };
    case 'ArrowLeft': return { carril, paso: (paso + PASOS - 1) % PASOS };
    case 'ArrowUp': return { carril: Math.max(0, carril - 1), paso };
    case 'ArrowDown': return { carril: Math.min(CARRILES.length - 1, carril + 1), paso };
    case 'Home': return { carril, paso: 0 };
    case 'End': return { carril, paso: PASOS - 1 };
    default: return null;
  }
}
