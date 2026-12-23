/**
 * El deslizador de Ajustes se pintaba con la canaleta casi negra en tema claro.
 *
 * En Windows con el sistema en modo oscuro, Chromium dibuja el `range` con su paleta
 * oscura aunque `color-scheme: light` esté puesto. Ahora el suave usa la pieza `Slider`,
 * que se pinta entera con tokens, y el control nativo solo queda en «Clásico».
 */
import { describe, expect, it } from 'vitest';
import { THEMES, styleOf, type Path } from './painted';
import { readSuave } from './read-source';

const track: Path = ['.set-row', 'span.o-slider', 'span.o-sl'];

describe('Los deslizadores los pinta el tema, no el control nativo', () => {
  it.each(THEMES)('%s: la canaleta, lo lleno y el pomo salen del tema', (theme) => {
    const part = (path: Path) => styleOf(theme, path, 'background') ?? '';
    const channel = part([...track, 'span.o-sl::before']);
    const fill = part([...track, 'span.o-sl__fill']);
    const thumb = part([...track, 'span.o-sl::after']);
    for (const color of [channel, fill, thumb]) expect(color).not.toBe('');
    expect(new Set([channel, fill, thumb]).size).toBe(3);
  });

  it('el acabado suave no vuelve a vestir el nativo', () => {
    expect(readSuave()).not.toContain("type='range'");
  });
});
