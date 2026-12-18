/**
 * Contraste del texto en el tema Acrílico.
 *
 * El crítico lo dijo en una frase: en Acrílico la barra, el transporte y la
 * librería «se ven grises y apagados». El fondo de ese tema no es un gris fijo
 * sino el escritorio a través de un velo de `--glass-tint` con `--glass-alpha`
 * (0.55 de fábrica). Se mide contra un caso pesimista razonable: ese velo
 * compuesto sobre un fondo de pantalla gris medio (#808080). Con el
 * `--text-dim` de antes (#a6a9b2) daba 4,2:1; el umbral es 4,5:1 (WCAG AA
 * para texto normal).
 *
 * Aritmética pura sobre los tokens, como `semantic-ink-contrast.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

const tokens = readSource('theme/tokens.css');

function blockAfter(css: string, marker: string): string {
  const at = css.indexOf(marker);
  if (at < 0) throw new Error(`No está «${marker}»`);
  const open = css.indexOf('{', at);
  const close = css.indexOf('\n}', open);
  return css.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, '');
}

function declaration(block: string, name: string): string {
  const match = block.match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!match) throw new Error(`Falta ${name}`);
  return match[1]!.trim();
}

type Rgb = [number, number, number];

function hex(value: string): Rgb {
  const match = value.match(/^#([0-9a-f]{6})$/i);
  if (!match) throw new Error(`No es un hex de seis dígitos: ${value}`);
  return [0, 2, 4].map((i) => parseInt(match[1]!.slice(i, i + 2), 16)) as Rgb;
}

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a: Rgb, b: Rgb) => {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const over = (fg: Rgb, bg: Rgb, alpha: number) =>
  fg.map((c, i) => Math.round(c * alpha + bg[i]! * (1 - alpha))) as Rgb;

const root = blockAfter(tokens, ':root {');
const acrylic = blockAfter(tokens, "html[data-theme='acrylic'] {");
const dark = blockAfter(tokens, "html[data-theme='dark'] {");

describe('Acrílico: el texto se lee sobre el vidrio', () => {
  const alpha = Number(declaration(root, '--glass-alpha'));
  const tint = hex(declaration(root, '--glass-tint'));
  const wallpaper: Rgb = [128, 128, 128];
  const veil = over(tint, wallpaper, alpha);

  it.each(['--text', '--text-dim'])('%s pasa 4,5:1 sobre el velo de fábrica y un fondo gris medio', (token) => {
    const ink = hex(declaration(acrylic, token));
    expect(contrast(ink, veil), token).toBeGreaterThanOrEqual(4.5);
  });

  it('el texto atenuado del acrílico no es más oscuro que el del tema Oscuro', () => {
    const darkDim = (() => {
      try {
        return hex(declaration(dark, '--text-dim'));
      } catch {
        return hex(declaration(root, '--text-dim'));
      }
    })();
    expect(luminance(hex(declaration(acrylic, '--text-dim')))).toBeGreaterThan(luminance(darkDim));
  });
});

/**
 * N-05 del crítico: la pestaña activa y «Navegador» pulsado eran azul de
 * acento sobre un blanco al 13 % encima del vidrio, y casi no se leían. La
 * pastilla activa lleva ahora un velo propio del tinte (`--nav-active-bg`) y
 * texto claro (`--nav-active-ink`). Se mide en el caso PEOR: el velo de la
 * pastilla solo, sin contar el de la barra que tiene debajo, sobre un
 * escritorio blanco puro.
 */
describe('Acrílico: el estado activo de la barra superior se lee', () => {
  const tint = hex(declaration(root, '--glass-tint'));
  const bg = declaration(acrylic, '--nav-active-bg');
  const match = bg.match(/^color-mix\(in srgb, var\(--glass-tint\) (\d+(?:\.\d+)?)%, transparent\)$/);

  it('el velo de la pastilla es el tinte del vidrio con una opacidad fija', () => {
    expect(match, bg).not.toBeNull();
  });

  it('el texto activo pasa 4,5:1 incluso sobre un escritorio blanco', () => {
    const alpha = Number(match![1]) / 100;
    const ink = declaration(acrylic, '--nav-active-ink');
    expect(ink).toBe('var(--text)');
    const text = hex(declaration(acrylic, '--text'));
    for (const wallpaper of [[255, 255, 255], [128, 128, 128], [0, 0, 0]] as Rgb[]) {
      expect(contrast(text, over(tint, wallpaper, alpha)), String(wallpaper)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('la barra usa los tokens en el estado activo (no el acento sobre el vidrio)', () => {
    const native = readSource('theme/native.css');
    expect(native).toMatch(/html\[data-theme='acrylic'\] \.studio-nav__editor\.is-front,[\s\S]*?color: var\(--nav-active-ink\);/);
    expect(native).toMatch(/html\[data-theme='acrylic'\] \.studio-nav__utility\[aria-pressed='true'\],[\s\S]*?background: var\(--nav-active-bg\);/);
  });
});
