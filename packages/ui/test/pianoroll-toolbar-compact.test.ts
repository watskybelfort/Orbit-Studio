/**
 * C-18 (crítico externo): a 1280 px la barra del Piano Roll ocupaba 3 filas y
 * quedaban ~250 px para las notas. La barra mide su ancho (container query) y
 * se compacta: por debajo de 1200 px, una fila por grupo y sin etiquetas
 * (como mucho dos filas); por debajo de 760 px, una sola fila desplazable.
 * Es CSS puro, así que se comprueba sobre el texto.
 */

import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

describe('barra compacta del Piano Roll', () => {
  const css = readSource('editors/pianoroll/pianoroll.css');
  const tsx = readSource('editors/pianoroll/PianoRoll.tsx');

  it('la barra va dentro de un anfitrión que es contenedor de consulta', () => {
    expect(css).toMatch(/\.pr-toolbar-host \{[^}]*container-type: inline-size;[^}]*container-name: pr-toolbar;/);
    expect(tsx).toMatch(/<div className="pr-toolbar-host">\s*<div className="pr-toolbar">/);
  });

  it('por debajo de 1200 px los grupos van en una fila y sin etiqueta', () => {
    const block = css.slice(css.indexOf('@container pr-toolbar (max-width: 1200px)'));
    expect(block).toMatch(/\.pr-group \{[^}]*flex-direction: row;/);
    expect(block).toMatch(/\.pr-group-label \{[^}]*display: none;/);
  });

  it('por debajo de 760 px, una sola fila desplazable', () => {
    const block = css.slice(css.indexOf('@container pr-toolbar (max-width: 760px)'));
    expect(block).toMatch(/\.pr-toolbar \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/);
  });

  it('el contenedor no es .pianoroll (sería bloque contenedor de los fixed de dentro)', () => {
    expect(css).not.toMatch(/\.pianoroll \{[^}]*container-type/);
  });
});
