/**
 * Las cuentas que el CSS hace con `oklch(from …)` y `color-mix(in oklab, …)`, para
 * los lienzos: `getComputedStyle()` les devuelve esas fórmulas como texto.
 *
 * Todo entra y sale en `#rrggbb`. Sin DOM.
 */

export interface Oklch {
  /** Luz, de 0 a 1. */
  l: number;
  /** Croma. */
  c: number;
  /** Tono, en radianes. */
  h: number;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const hexOf = (rgb: readonly number[]) =>
  `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

type Lab = [l: number, a: number, b: number];

function toLab(hex: string): Lab {
  const [r, g, b] = channels(hex).map(toLinear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** sRGB lineal de un color OKLab. Puede salirse de 0..1: hay colores que la pantalla no da. */
function linearOf([l, a, b]: Lab): [number, number, number] {
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ];
}

const inGamut = (rgb: readonly number[]) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
const labOf = ({ l, c, h }: Oklch): Lab => [l, c * Math.cos(h), c * Math.sin(h)];

export function hexToOklch(hex: string): Oklch {
  const [l, a, b] = toLab(hex);
  return { l, c: Math.hypot(a, b), h: Math.atan2(b, a) };
}

/**
 * El color en `#rrggbb`. Si la pantalla no lo da, baja el croma hasta que quepa y
 * respeta la luz y el tono: recortar canal a canal cambiaría los dos.
 */
export function oklchToHex(color: Oklch): string {
  let rgb = linearOf(labOf(color));
  if (!inGamut(rgb)) {
    let low = 0;
    let high = color.c;
    for (let i = 0; i < 18; i++) {
      const c = (low + high) / 2;
      if (inGamut(linearOf(labOf({ ...color, c })))) low = c;
      else high = c;
    }
    rgb = linearOf(labOf({ ...color, c: low }));
  }
  return hexOf(rgb.map(toGamma));
}

/** `color-mix(in oklab, a <share>, b)`. */
export function mixOklab(a: string, b: string, share: number): string {
  const from = toLab(a);
  const to = toLab(b);
  return hexOf(linearOf(from.map((v, i) => v * share + to[i]! * (1 - share)) as Lab).map(toGamma));
}

/** Lo que se ve al pintar `color` con opacidad `alpha` sobre `ground`. */
export function paintedOver(color: string, ground: string, alpha: number): string {
  const under = channels(ground);
  return hexOf(channels(color).map((v, i) => v * alpha + under[i]! * (1 - alpha)));
}
