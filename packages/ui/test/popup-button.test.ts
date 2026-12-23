/**
 * Un selector es un `<select>`; con muchas opciones y buscador, un botón que abre la
 * lista. Lo que se prueba aquí es cuál sale y qué nombre lleva cada uno.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PopupButton, type PopupButtonProps } from '../src/kit/PopupButton';
import { Segmented } from '../src/kit/Segmented';

const tracks = (n: number) => Array.from({ length: n }, (_, i) => ({ value: i, label: `Pista ${i}` }));
const html = (more: Partial<PopupButtonProps<number>>) =>
  renderToStaticMarkup(
    createElement(PopupButton<number>, { label: 'Sale por', value: 2, options: tracks(4), onChange: () => undefined, ...more }),
  );

describe('PopupButton', () => {
  it('es un <select> con su nombre y su valor', () => {
    const out = html({});
    expect(out).toMatch(/^<select[^>]*aria-label="Sale por"/);
    expect(out).toContain('<option value="2" selected="">Pista 2</option>');
  });

  it('con buscador y más de doce opciones es un botón que dice lo elegido', () => {
    expect(html({ search: 'Buscar pista', options: tracks(12) })).toMatch(/^<select/);
    const out = html({ search: 'Buscar pista', options: tracks(13), id: 'pista' });
    expect(out).toMatch(/^<button[^>]*id="pista"/);
    expect(out).toContain('aria-label="Sale por: Pista 2"');
  });

  it('apagado con motivo, lo dice', () => {
    for (const n of [4, 20]) {
      expect(html({ search: 'Buscar', options: tracks(n), disabled: 'Primero para la toma' })).toMatch(
        /title="Primero para la toma"[^>]*disabled=""/,
      );
    }
  });
});

it('un segmentado se elige con sus celdas', () => {
  const out = renderToStaticMarkup(
    createElement(Segmented<string>, {
      label: 'Toma', classic: '', value: 'pre', onChange: () => undefined,
      options: [{ value: 'post', label: 'Post' }, { value: 'pre', label: 'Pre' }],
    }),
  );
  expect(out).toMatch(/aria-checked="true"[^>]*>.*Pre/);
});
