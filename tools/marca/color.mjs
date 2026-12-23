// Lee los colores de un tema CSS sin navegador.
//
// El instalador (XAML), el icono y el proceso principal no entienden `var()` ni
// `oklch(from …)`: necesitan el color ya hecho. Aquí se calcula igual que lo hace
// Chromium, desde las mismas hojas que usa la app, para que nadie copie un color
// a mano. Solo sabe lo que usan esas hojas; ante cualquier otra cosa, se para.

const lineal = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function aOklab([r, g, b, a]) {
  const [R, G, B] = [lineal(r), lineal(g), lineal(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    a,
  ];
}

function deOklab([L, A, B, a]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a,
  ];
}

/** Parte `a, b(c, d) e` por el separador, sin entrar en los paréntesis. */
function partir(texto, separador) {
  const partes = [''];
  let hondo = 0;
  for (const c of texto) {
    if (c === '(') hondo++;
    if (c === ')') hondo--;
    if (hondo === 0 && (separador === ' ' ? /\s/.test(c) : c === separador)) partes.push('');
    else partes[partes.length - 1] += c;
  }
  return partes.map((p) => p.trim()).filter(Boolean);
}

const numero = (t) => (t.endsWith('%') ? Number(t.slice(0, -1)) / 100 : Number(t));

/** Un canal de `oklch(from …)`: la letra del color de partida, `min()`, `max()` o un número. */
function canal(texto, vars) {
  const f = /^(min|max)\((.*)\)$/.exec(texto);
  const valor = f ? Math[f[1]](...partir(f[2], ',').map((p) => canal(p, vars))) : (vars[texto] ?? numero(texto));
  if (!Number.isFinite(valor)) throw new Error(`no sé leer «${texto}» en un color`);
  return valor;
}

/** Color CSS (sin `var()`) → [r, g, b, alfa], de 0 a 1. */
export function leerColor(css) {
  const texto = css.trim();
  if (texto === 'transparent') return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/i.exec(texto)?.[1];
  if (hex) {
    const pares = hex.length < 6 ? [...hex].map((c) => c + c) : hex.match(/../g);
    const [r, g, b, a = 255] = pares.map((p) => parseInt(p, 16));
    return [r / 255, g / 255, b / 255, a / 255];
  }
  const [, funcion, dentro] = /^([a-z-]+)\(([\s\S]*)\)$/.exec(texto) ?? [];
  if (funcion === 'rgb' || funcion === 'rgba') {
    const [canales, alfa] = partir(dentro, '/');
    const v = partir(canales.replaceAll(',', ' '), ' ').map(numero);
    return [v[0] / 255, v[1] / 255, v[2] / 255, alfa ? numero(alfa) : (v[3] ?? 1)];
  }
  if (funcion === 'oklch' && dentro.trim().startsWith('from ')) {
    const [, de, l, c, h] = partir(dentro, ' ');
    const [L, A, B, a] = aOklab(leerColor(de));
    const vars = { l: L, c: Math.hypot(A, B), h: Math.atan2(B, A) };
    const [nl, nc, nh] = [canal(l, vars), canal(c, vars), canal(h, vars)];
    return deOklab([nl, nc * Math.cos(nh), nc * Math.sin(nh), a]);
  }
  if (funcion === 'color-mix') {
    const [espacio, uno, dos] = partir(dentro, ',');
    const enLab = espacio === 'in oklab';
    if (!enLab && espacio !== 'in srgb') throw new Error(`no sé mezclar «${espacio}»`);
    const leer = (t) => {
      const p = partir(t, ' ');
      const cuanto = p.find((x) => x.endsWith('%'));
      const color = leerColor(p.filter((x) => x !== cuanto).join(' '));
      return { cuanto: cuanto ? numero(cuanto) : null, color: enLab ? aOklab(color) : color };
    };
    const [a, b] = [leer(uno), leer(dos)];
    const pa = a.cuanto ?? 1 - (b.cuanto ?? 0.5);
    const pb = b.cuanto ?? 1 - pa;
    const [wa, wb] = [pa / (pa + pb), pb / (pa + pb)];
    const alfa = a.color[3] * wa + b.color[3] * wb;
    const mezcla = [0, 1, 2].map((i) => (alfa ? (a.color[i] * a.color[3] * wa + b.color[i] * b.color[3] * wb) / alfa : 0));
    const final = [...mezcla, alfa * Math.min(1, pa + pb)];
    return enLab ? deOklab(final) : final;
  }
  throw new Error(`no sé leer el color «${css}»`);
}

const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255);
const par = (v) => byte(v).toString(16).padStart(2, '0');

/** `#rrggbb`. Con transparencia no hay hex que valga: se para. */
export function aHex([r, g, b, a]) {
  if (byte(a) !== 255) throw new Error('ese color lleva transparencia');
  return `#${par(r)}${par(g)}${par(b)}`;
}

/** `#aarrggbb`, el orden de WPF. */
export const aXaml = ([r, g, b, a]) => (byte(a) === 255 ? aHex([r, g, b, 1]) : `#${par(a)}${par(r)}${par(g)}${par(b)}`).toUpperCase();

/** Como CSS: `#rrggbb`, o `rgb(r g b / .32)` si deja ver lo de detrás. */
export function aCss(color) {
  const [r, g, b, a] = color;
  if (byte(a) === 255) return aHex(color);
  return `rgb(${byte(r)} ${byte(g)} ${byte(b)} / ${String(Number(a.toFixed(3))).replace(/^0\./, '.')})`;
}

/** Pinta `color` encima de `fondo` opaco. */
export const sobre = (color, fondo) => [...[0, 1, 2].map((i) => color[i] * color[3] + fondo[i] * (1 - color[3])), 1];

/** Contraste WCAG entre dos colores opacos: de 1 a 21. */
export function contraste(uno, dos) {
  const luz = ([r, g, b]) => 0.2126 * lineal(r) + 0.7152 * lineal(g) + 0.0722 * lineal(b);
  const [a, b] = [luz(uno), luz(dos)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
