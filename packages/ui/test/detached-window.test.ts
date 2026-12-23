/** Las ventanas sueltas (`shell/DetachedWindow.tsx`): lo que se rompe sin que nadie lo note en la principal. */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

describe('el alto de una ventana suelta', () => {
  it('no se mide en unidades de ventana: la escala de interfaz las multiplica', () => {
    // `zoom` en el <html> también escala `vh`. Con `100vh`, medido sobre una
    // ventana de 401 px: el pie caía en 501 al 125 % y en 602 al 150 %.
    const css = readSource('shell/detached.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/\d(?:d|s|l)?v(?:h|w|min|max|b|i)\b/);
    expect(css).toMatch(/\.detached-body \{[^}]*height: 100%;/);
  });
});
