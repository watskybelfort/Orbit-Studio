import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fitCanvas, TokenCache } from '../src/editors/canvas/canvas-paint';

/**
 * La vista de un plugin repinta hasta su `fps`: no puede leer estilos ni
 * realojar el búfer en cada fotograma (auditorías 03-H19 y 00-H1). Lee los
 * tokens con `TokenCache` por versión de tema y dimensiona con `fitCanvas`,
 * con la escala exacta del búfer y el dpr de la ventana dueña.
 */
const src = readFileSync(new URL('../src/plugins/PluginView.tsx', import.meta.url), 'utf8');

describe('PluginView: lienzo y colores', () => {
  it('dimensiona con fitCanvas y la escala exacta del búfer', () => {
    expect(src).toContain('fitCanvas(cv, w, h, dprOf(cv))');
    expect(src).toContain('ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0)');
    expect(src).not.toMatch(/cv\.width\s*=/);
    expect(src).not.toMatch(/ctx\.scale\(dpr, dpr\)/);
    expect(src).not.toContain('window.devicePixelRatio ||');
  });

  it('los colores pasan por TokenCache y el getComputedStyle es perezoso', () => {
    expect(src).toContain('new TokenCache()');
    expect(src).toContain('tokens.sync(theme, cv.ownerDocument)');
    // El único getComputedStyle va detrás de `??=`: solo corre si hay que leer.
    const calls = src.match(/getComputedStyle\(cv\)/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    expect(src.match(/\?\?= getComputedStyle\(cv\)/g)?.length).toBe(calls.length);
    // Y el aviso de tema se da de baja al desmontar.
    expect(src).toContain('offTheme()');
  });

  it('con el tema quieto, un fotograma más no relee ningún token', () => {
    const cache = new TokenCache();
    const read = (name: string) => `#${name.length}`;
    cache.sync(0, 'doc');
    cache.get('--a', read);
    cache.get('--b', read);
    const before = cache.reads;
    cache.sync(0, 'doc');
    cache.get('--a', read);
    cache.get('--b', read);
    expect(cache.reads).toBe(before);
  });

  it('a 125 % el búfer no se realoja en el segundo fotograma', () => {
    let writes = 0;
    const canvas = {
      _w: 0,
      get width() {
        return this._w;
      },
      set width(v: number) {
        writes++;
        this._w = v;
      },
      height: 0,
      style: { width: '', height: '' },
    };
    fitCanvas(canvas, 301, 120, 1.25);
    const first = writes;
    fitCanvas(canvas, 301, 120, 1.25);
    expect(writes).toBe(first);
  });
});

describe('SampleWave: lienzo con fitCanvas (auditoría 00-H1)', () => {
  const wave = readFileSync(new URL('../src/editors/channel/SampleWave.tsx', import.meta.url), 'utf8');
  it('dimensiona con fitCanvas, escala exacta y el dpr de su ventana', () => {
    expect(wave).toContain('fitCanvas(canvas, w, h, dpr)');
    expect(wave).toContain('ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0)');
    expect(wave).not.toMatch(/canvas\.width\s*=/);
    expect(wave).toContain('canvas.ownerDocument.defaultView ?? window');
  });
});
