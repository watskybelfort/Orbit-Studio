/**
 * Lo que pintan la perilla y el fader en el acabado suave (el servidor de React
 * no necesita DOM). Cómo responden se prueba en `value-control.test.ts`; el
 * acabado clásico, que no cambia, se compara en la app.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { EFFECT_PARAMS, findParamSpec, formatGain, formatPan, INSTRUMENT_PARAMS, setLocale } from '@orbit/core';
import { ParamControl } from '../src/editors/channel/ParamControl';
import { Fader, gainToPos, posToGain } from '../src/widgets/Fader';
import { Knob, type KnobProps } from '../src/widgets/Knob';
import { paramKnob } from '../src/widgets/param-knob';

const MINUS = '\u2212';
const NBSP = '\u00a0';
const knob = (props: Partial<KnobProps>) =>
  renderToStaticMarkup(createElement(Knob, { value: 0, min: -1, max: 1, onChange: () => undefined, ...props }));
const has = (html: string, name: string) => html.includes(`class="${name}"`);

afterEach(() => setLocale('es'));

describe('el arco nace en el valor neutro (IOS-04)', () => {
  it('un pan al centro no enseña arco, sino su marca', () => {
    const html = knob({ value: 0, format: formatPan });
    expect(has(html, 'dial__track')).toBe(true);
    expect(has(html, 'dial__arc')).toBe(false);
    expect(has(html, 'dial__rest')).toBe(true);
  });

  it('movido a un lado, sí; y una perilla en su mínimo, ni arco ni marca (C-24)', () => {
    expect(has(knob({ value: -0.4 }), 'dial__arc')).toBe(true);
    const low = knob({ value: 0, min: 0, max: 1 });
    expect(has(low, 'dial__arc')).toBe(false);
    expect(has(low, 'dial__rest')).toBe(false);
  });

  it('una ganancia de efecto a 0 dB está en su sitio: sin arco', () => {
    const output = findParamSpec(EFFECT_PARAMS.distortion, 'output')!;
    expect(has(knob({ ...paramKnob(output), value: 1 }), 'dial__arc')).toBe(false);
    expect(has(knob({ ...paramKnob(output), value: 1.4 }), 'dial__arc')).toBe(true);
  });
});

describe('las cuatro medidas, y la cifra a la vista desde 36', () => {
  const sized = (size: number, label?: string) => knob({ size, label, value: 0.35, format: formatPan });

  it('lo que se pide cae en 22, 28, 36 o 44', () => {
    const width = (size: number) => /<svg[^>]* width="(\d+)"/.exec(sized(size))?.[1];
    expect([18, 22, 26, 30, 34, 40].map(width)).toEqual(['22', '22', '28', '36', '36', '44']);
  });

  it('con etiqueta y sitio, la lleva debajo; en las pequeñas sale en la burbuja', () => {
    expect(sized(34, 'Pan')).toContain('class="knob-value">35R</span>');
    expect(sized(26, 'Pan')).not.toContain('knob-value');
    expect(sized(34)).not.toContain('knob-value');
  });

  it('nada en el `title`: el globo y la burbuja son la misma pieza (92 §3.5)', () => {
    for (const html of [sized(22), sized(34, 'Pan'), renderToStaticMarkup(createElement(Fader, { value: 1, onChange: () => undefined }))]) {
      expect(html).not.toContain('title=');
    }
  });
});

describe('teclado y lector de pantalla (03-H13)', () => {
  it('la perilla: enfocable, con su nombre, sus topes y su cifra como se lee', () => {
    const threshold = findParamSpec(EFFECT_PARAMS.compressor, 'threshold')!;
    const html = knob({ ...paramKnob(threshold), value: -18 });
    expect(html).toContain('role="slider"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="Umbral"');
    expect(html).toContain('aria-valuenow="-18"');
    expect(html).toContain(`aria-valuetext="${MINUS}18,0${NBSP}dB"`);
    setLocale('en');
    expect(knob({ ...paramKnob(threshold), value: -18 })).toContain('aria-label="Threshold"');
  });

  it('la que no lleva etiqueta también tiene nombre', () => {
    expect(knob({ name: 'Pan' })).toContain('aria-label="Pan"');
  });

  it('el fader dice sus dB, y «Silencio» abajo del todo', () => {
    const fader = (value: number) => renderToStaticMarkup(createElement(Fader, { value, onChange: () => undefined }));
    expect(fader(1)).toContain(`aria-valuetext="${formatGain(1)}"`);
    expect(fader(0)).toContain('aria-valuetext="Silencio"');
    expect(fader(1)).toContain('aria-orientation="vertical"');
  });
});

describe('un parámetro, pintado desde su spec', () => {
  const control = (kind: 'prisma' | 'synth', key: string, value: number) =>
    renderToStaticMarkup(
      createElement(ParamControl, { spec: findParamSpec(INSTRUMENT_PARAMS[kind], key)!, value, onChange: () => undefined }),
    );

  it('debajo va el nombre que cabe; el entero lo oye el lector de pantalla', () => {
    const html = control('synth', 'envAmount', 0.4);
    expect(html).toContain('class="knob-label">Env. filtro</span>');
    expect(html).toContain('aria-label="Envolvente al filtro"');
  });

  it('una lista de opciones es un selector, con su nombre traducido', () => {
    const html = control('prisma', 'filterType', 1);
    expect(html).toContain('<select');
    expect(html).toContain('selected="">Paso alto</option>');
    expect(html).toContain('class="knob-label">Filtro</span>');
    setLocale('en');
    expect(control('prisma', 'filterType', 1)).toContain('class="knob-label">Filter</span>');
  });
});

describe('el recorrido del fader', () => {
  it('ida y vuelta, con los topes exactos', () => {
    expect(posToGain(0)).toBe(0);
    expect(posToGain(1)).toBe(2);
    for (const gain of [0.1, 0.5, 1, 1.7]) expect(posToGain(gainToPos(gain))).toBeCloseTo(gain, 12);
  });
});
