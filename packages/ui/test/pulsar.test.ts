/** Lo que se pulsa responde en el mismo fotograma (92 §3.5). En la app, ventana a ventana: `tools/qa/pulsar.mjs`. */
import { describe, expect, it } from 'vitest';
import { styleOf, type Path } from './painted';

const INK = 'linear-gradient(var(--press), var(--press))';
const inked = (path: Path) => {
  const image = styleOf('dark', path, 'background-image');
  return image !== null && image !== 'none' ? styleOf('dark', path, '--press') : null;
};

describe('al pulsar', () => {
  it.each([
    ['un texto de la barra', ['.topbar', '.tb-capsule', 'button.tb-text:active']],
    ['reproducir', ['.topbar', '.tb-capsule', 'button.tb-play:active']],
    ['un menú de la barra', ['.topbar', '.tb-top', 'button.menu-btn[role=menuitem]:active']],
    ['una fila del Navegador', ['.browser', 'div.browser-entry[role=button]:active']],
  ] as [string, Path][])('%s se tiñe, y sin transición', (_, path) => {
    expect(inked(path)).not.toBeNull();
    expect(inked(path)).not.toBe('transparent');
    expect(styleOf('dark', path, 'transition-duration')).toBe('0s');
  });

  it('lo encendido se oscurece en vez de aclararse', () => {
    const tab = (state: string): Path => ['.export', `button.exp-preset${state}[role=radio]:active`];
    expect(inked(tab('[aria-checked=true]'))).not.toBe(inked(tab('[aria-checked=false]')));
  });

  it('sin pulsar no hay tinta, y en «Clásico» tampoco pulsando', () => {
    const at = (state: string, style: 'soft' | 'classic') => styleOf('dark', ['.topbar', `button.tb-text${state}`], 'background-image', { style });
    expect(at(':hover', 'soft')).toBe(INK);
    expect(styleOf('dark', ['.topbar', 'button.tb-text:hover'], '--press')).toBeNull();
    expect(at(':active', 'classic')).not.toBe(INK);
  });
});
