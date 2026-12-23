/**
 * Contraste del texto en el tema Acrílico.
 *
 * El crítico lo dijo en una frase: en Acrílico la barra, el transporte y la
 * librería «se ven grises y apagados». El fondo de ese tema no es un gris fijo
 * sino el escritorio a través de un velo de `--glass-tint` con `--glass-alpha`
 * (0.55 de fábrica). Se mide contra un caso pesimista razonable: ese velo sobre
 * un fondo de pantalla gris medio (#808080). El umbral es 4,5:1 (WCAG AA).
 *
 * Los colores salen de la cascada entera (`painted.ts`): hoy unos vienen de
 * `tokens.css` y otros de `v4.css`, y una prueba que lea un solo archivo puede
 * dar por bueno un color que ya nadie pinta.
 */
import { describe, expect, it } from 'vitest';
import { readSuave } from './read-source';
import { contrast, inkContrast, over, styleOf, token, type Path, type Rgba } from './painted';

const GREY: Rgba = [128, 128, 128, 1];
const STYLES = ['soft', 'classic'] as const;

describe.each(STYLES)('Acrílico, acabado %s: el texto se lee sobre el vidrio', (style) => {
  it.each(['--text', '--text-dim'])('%s pasa 4,5:1 sobre las regiones que velan el escritorio', (ink) => {
    for (const region of ['--bg', '--titlebar-bg']) {
      const veil = over(token('acrylic', region, { style }), GREY);
      expect(contrast(token('acrylic', ink, { style }), veil), `${ink} sobre ${region}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('el texto atenuado del acrílico no es más oscuro que el del tema Oscuro', () => {
    const black: Rgba = [0, 0, 0, 1];
    const dim = (theme: 'dark' | 'acrylic') => contrast(token(theme, '--text-dim', { style }), black);
    expect(dim('acrylic')).toBeGreaterThan(dim('dark'));
  });
});

/**
 * Las regiones que dejan ver el escritorio llevan además rellenos suyos (la pastilla de
 * las pestañas, las etiquetas del Navegador): cada velo de más aclara el fondo, y con una
 * ventana blanca detrás el gris y el acento se quedaban entre 3,0 y 4,4:1.
 */
describe('Acrílico, acabado suave: lo escrito sobre los velos se lee', () => {
  it.each([
    ['el nombre del proyecto', ['.titlebar', 'span.titlebar-title']],
    ['la CPU', ['.toolbar', 'div.cpu-display', 'span']],
    ['una pestaña', ['.studio-nav', '.studio-nav__tabs', 'button.studio-nav__editor', 'span']],
    ['su tecla', ['.studio-nav', '.studio-nav__tabs', 'button.studio-nav__editor', 'kbd']],
    ['«Buscar acciones»', ['.studio-nav', 'button.studio-nav__search', 'span.studio-nav__search-label']],
    ['la duración de un sonido', ['.sidebar', '.browser-entry', 'span.browser-entry-dur']],
    ['la fila que suena', ['.sidebar', '.browser-entry.playing:hover', 'span.browser-entry-name']],
    ['el tempo de un loop', ['.sidebar', '.browser-entry', 'span.browser-badge']],
    ['cuántas grabaciones trae', ['.sidebar', '.browser-entry', 'span.browser-badge.multi']],
    ['«Cuadra»', ['.sidebar', '.browser-entry', 'span.browser-badge.fit.cuadra']],
    ['cuadra a medias', ['.sidebar', '.browser-entry', 'span.browser-badge.fit.cerca']],
    ['no cuadra', ['.sidebar', '.browser-entry', 'span.browser-badge.fit.lejos']],
  ] as [string, Path][])('%s', (_, path) => {
    expect(inkContrast('acrylic', path)).toBeGreaterThanOrEqual(4.5);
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
  it.each(STYLES)('acabado %s: el texto activo pasa 4,5:1 incluso sobre un escritorio blanco', (style) => {
    for (const grey of [255, 128, 0]) {
      const pill = over(token('acrylic', '--nav-active-bg', { style }), [grey, grey, grey, 1]);
      expect(contrast(token('acrylic', '--nav-active-ink', { style }), pill), String(grey)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('la barra usa los tokens en el estado activo (no el acento sobre el vidrio)', () => {
    const native = readSuave();
    expect(native).toMatch(/html\[data-theme='acrylic'\] \.studio-nav__editor\.is-front,[\s\S]*?color: var\(--nav-active-ink\);/);
    expect(native).toMatch(/html\[data-theme='acrylic'\] \.studio-nav__utility\[aria-pressed='true'\],[\s\S]*?background: var\(--nav-active-bg\);/);
  });
});

/**
 * Las ventanas siguen al tinte que elija cada uno, sin alfa. Con el de fábrica dan
 * los grises aprobados: si alguien cambia la mezcla, se entera aquí.
 */
describe('Acrílico: ventanas y celdas salen del tinte', () => {
  const hex = (name: string) => token('acrylic', name).slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  it('con el tinte de fábrica, los valores aprobados', () => {
    expect([hex('--window'), hex('--cell')]).toEqual(['15161a', '212329']);
    expect(token('acrylic', '--window')[3]).toBe(1);
    expect(token('acrylic', '--cell')[3]).toBe(1);
  });

  it('dependen de --glass-tint, que es lo que cambia el selector de Ajustes', () => {
    expect(styleOf('acrylic', [], '--window', { style: 'soft' })).toContain('#101114');
  });
});
