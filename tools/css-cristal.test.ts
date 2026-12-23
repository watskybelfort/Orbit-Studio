import { describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { glassMistakes } from './css-cristal.mjs';

const why = (css: string) => glassMistakes(css).map((m: { why: string }) => m.why.slice(0, 20));

describe('los descuidos con el cristal', () => {
  it('avisa si una regla desenfoca y lleva curva continua', () => {
    expect(why('.menu { backdrop-filter: blur(30px); corner-shape: superellipse(1.4); }')).toHaveLength(1);
    expect(why('@layer kit { .a { color: red } .menu { corner-shape: var(--corner); -webkit-backdrop-filter: var(--mat-blur) } }')).toHaveLength(1);
  });

  it('avisa si el desenfoque es un filtro SVG', () => {
    expect(why('.menu { backdrop-filter: url(#lente) blur(2px); }')).toHaveLength(1);
  });

  it('calla con lo que está bien', () => {
    expect(why('.menu { backdrop-filter: blur(30px); corner-shape: round; }')).toEqual([]);
    expect(why('.hoja { backdrop-filter: none; corner-shape: var(--corner); }')).toEqual([]);
    expect(why('.menu { backdrop-filter: blur(30px); } .ventana { corner-shape: var(--corner); }')).toEqual([]);
    expect(why('.x { transition: backdrop-filter 1s; corner-shape: var(--corner); }')).toEqual([]);
  });

  it('dice dónde empieza la regla', () => {
    const css = '.a { color: red }\n\n.menu { backdrop-filter: blur(1px); corner-shape: squircle }';
    expect(css.slice(glassMistakes(css)[0]!.index)).toMatch(/^\.menu/);
  });
});
