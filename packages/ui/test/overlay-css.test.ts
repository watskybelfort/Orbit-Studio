/**
 * Lo que flota lo coloca el navegador con `kit/overlay/overlay.css`. Aquí se
 * fijan los límites que no avisan cuando se pasan: la hoja se lee entera, sigue
 * compilando, y el menú sale tapado o cortado solo en una ventana pequeña.
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

const css = readSource('kit/overlay/overlay.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** Las declaraciones de cada regla, sueltas: `[selector, cuerpo]`. */
const rules = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map((m) => [m[1]!.replace(/\s+/g, ' ').trim(), m[2]!] as const);
const bodiesOf = (selector: string) => rules.filter(([s]) => s === selector).map(([, body]) => body);

describe('overlay.css', () => {
  it('el navegador prueba cinco sitios y no mira el sexto', () => {
    const lists = [...css.matchAll(/position-try-fallbacks:\s*([^;]+);/g)].map((m) => m[1]!.split(',').map((s) => s.trim()));
    expect(lists.length).toBeGreaterThan(3);
    for (const list of lists) expect(list.length, list.join(', ')).toBeLessThanOrEqual(5);
  });

  it('cada sitio con nombre está definido, y ninguno sobra', () => {
    const used = new Set([...css.matchAll(/position-try-fallbacks:\s*([^;]+);/g)].flatMap((m) => m[1]!.match(/--[\w-]+/g) ?? []));
    const defined = new Set([...css.matchAll(/@position-try (--[\w-]+)/g)].map((m) => m[1]!));
    expect([...used].sort()).toEqual([...defined].sort());
  });

  it('un submenú que no cabe a los lados va debajo o encima de su fila, no sobre ella', () => {
    const list = bodiesOf(".ov[data-placement='beside']").join('').match(/position-try-fallbacks:\s*([^;]+);/)![1]!.split(',').map((s) => s.trim());
    expect(list.slice(-2)).toEqual(['--ov-sub-below', '--ov-sub-above']);
    // Los dos necesitan lo que mide sin topes.
    expect(readSource('kit/overlay/Overlay.tsx')).toMatch(/if \(placement === 'below' \|\| nested\) \{[^}]*--ov-w/);
  });

  it('la caja que se coloca no lleva transformaciones: medirla da su sitio de verdad', () => {
    const boxes = rules.filter(([selector]) => /\.ov(\[[^\]]*\]|:[\w-]+(\([^)]*\))?)*$/.test(selector));
    expect(boxes.length).toBeGreaterThan(5);
    for (const [selector, body] of boxes) {
      expect(body, selector).not.toMatch(/(^|[\s;])(transform|scale|rotate|translate|zoom|filter|backdrop-filter|will-change|opacity)\s*:/);
    }
  });

  it('el tope de alto de la regla base es la ventana entera: uno más corto impediría el volteo', () => {
    expect(bodiesOf('.ov').join('')).toMatch(/max-height: calc\(100vh \/ var\(--ui-scale, 1\) - 8px\);/);
  });

  it('el alto de la ventana siempre se divide por la escala de la interfaz', () => {
    expect(css.match(/\d+v[hw](?! \/ var\(--ui-scale, 1\))/g)).toBeNull();
  });

  it('cerrar no espera a nada con las animaciones apagadas ni en Clásico', () => {
    expect(bodiesOf('.ov').join('')).toMatch(/--ov-out: 0ms;/);
    expect(bodiesOf("html[data-motion='off'] .ov").join('')).toMatch(/--ov-out: 0ms;/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*html\[data-style\] \.ov \{\s*--ov-out: 0ms;/);
  });
});

describe('Esc lo reparte la pila, no cada cuadro', () => {
  // Lo que flota sin pasar por `Overlay`: si uno se pone su propia escucha en la
  // ventana, vuelve a cerrar a la vez que lo de encima.
  it.each([
    'editors/pianoroll/ToolPanel.tsx',
    'editors/pianoroll/RiffDialog.tsx',
    'editors/automation/ShapeDialog.tsx',
    'palette/CommandPalette.tsx',
    'shell/RouteCableOverlay.tsx',
  ])('%s entra en la pila', (file) => {
    const source = readSource(file);
    expect(source).toMatch(/useLayer\(\w+, '(panel|dialog)', \w+\);/);
    expect(source).not.toContain('Escape');
    expect(source).not.toContain("addEventListener('keydown'");
  });

  it.each(['widgets/NumberScrubber.tsx', 'editors/playlist/Playlist.tsx'])('%s: el Esc del nombre que se está escribiendo no cierra el menú', (file) => {
    expect(readSource(file)).toContain('data-escape="own"');
  });
});
