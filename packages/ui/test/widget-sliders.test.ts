/**
 * Perilla, fader y número (BPM) con teclado, rueda y lector de pantalla
 * (03-H13, C-21), un arrastre = un paso de undo (03-H3), la perilla sin
 * arrastre con el botón derecho (03-H14) y el fader que no salta al agarrar
 * el pulgar (03-H20).
 *
 * La regla de teclas es pura (`slider-keys.ts`); el cableado de cada widget
 * se comprueba sobre su texto (convención de CLAUDE.md, sin jsdom).
 */

import { describe, expect, it } from 'vitest';
import {
  applySliderAction,
  FADER_STEPS,
  KNOB_STEPS,
  scrubberSteps,
  sliderKeyAction,
  wheelSteps,
} from '../src/widgets/slider-keys';
import { readSource } from './read-source';

describe('sliderKeyAction', () => {
  it('flechas: un paso, y con Mayús el alternativo', () => {
    expect(sliderKeyAction('ArrowUp', false, KNOB_STEPS)).toEqual({ kind: 'delta', amount: 0.03 });
    expect(sliderKeyAction('ArrowRight', false, KNOB_STEPS)).toEqual({ kind: 'delta', amount: 0.03 });
    expect(sliderKeyAction('ArrowDown', true, KNOB_STEPS)).toEqual({ kind: 'delta', amount: -0.005 });
    expect(sliderKeyAction('ArrowLeft', false, FADER_STEPS)).toEqual({ kind: 'delta', amount: -0.02 });
  });

  it('RePág/AvPág, Inicio y Fin', () => {
    expect(sliderKeyAction('PageUp', false, KNOB_STEPS)).toEqual({ kind: 'delta', amount: 0.1 });
    expect(sliderKeyAction('PageDown', true, KNOB_STEPS)).toEqual({ kind: 'delta', amount: -0.1 });
    expect(sliderKeyAction('Home', false, KNOB_STEPS)).toEqual({ kind: 'home' });
    expect(sliderKeyAction('End', false, KNOB_STEPS)).toEqual({ kind: 'end' });
  });

  it('lo demás no es suyo (Espacio sigue siendo play)', () => {
    expect(sliderKeyAction(' ', false, KNOB_STEPS)).toBeNull();
    expect(sliderKeyAction('a', false, KNOB_STEPS)).toBeNull();
  });

  it('el número usa ×10 con Mayús: su valor se redondea al paso y un paso fino no existiría', () => {
    expect(scrubberSteps(1)).toEqual({ step: 1, alt: 10, page: 10 });
  });
});

describe('applySliderAction', () => {
  it('suma y se queda dentro de los límites', () => {
    expect(applySliderAction({ kind: 'delta', amount: 1 }, 140, 20, 300)).toBe(141);
    expect(applySliderAction({ kind: 'delta', amount: 10 }, 295, 20, 300)).toBe(300);
    expect(applySliderAction({ kind: 'delta', amount: -10 }, 22, 20, 300)).toBe(20);
  });

  it('Inicio = valor por defecto (o el mínimo); Fin = máximo', () => {
    expect(applySliderAction({ kind: 'home' }, 0.3, 0, 1, 0.5)).toBe(0.5);
    expect(applySliderAction({ kind: 'home' }, 0.3, 0, 1)).toBe(0);
    expect(applySliderAction({ kind: 'end' }, 0.3, 0, 1)).toBe(1);
  });

  it('la rueda: un paso por clic, hacia arriba sube', () => {
    expect(wheelSteps(-100)).toBe(1);
    expect(wheelSteps(3)).toBe(-1);
    expect(wheelSteps(0)).toBe(0);
  });
});

describe('cableado de los tres widgets', () => {
  const knob = readSource('widgets/Knob.tsx');
  const fader = readSource('widgets/Fader.tsx');
  const scrubber = readSource('widgets/NumberScrubber.tsx');

  it('los tres son deslizadores enfocables con su valor anunciado', () => {
    for (const src of [knob, fader, scrubber]) {
      expect(src).toContain('role="slider"');
      expect(src).toContain('tabIndex={0}');
      expect(src).toContain('aria-valuenow={value}');
      expect(src).toContain('aria-valuetext=');
      expect(src).toContain('sliderKeyAction(e.key, e.shiftKey');
    }
  });

  it('un arrastre abre y cierra un gesto del historial', () => {
    for (const src of [knob, fader, scrubber]) {
      expect(src).toContain('store.beginGesture();');
      expect(src).toContain('store.endGesture();');
    }
  });

  it('la perilla solo arrastra con el botón izquierdo (03-H14)', () => {
    const down = knob.slice(knob.indexOf('const onPointerDown = useCallback('));
    expect(down.slice(0, 600)).toContain('if (e.button !== 0) return;');
  });

  it('el fader agarra el pulgar en relativo y solo salta con el clic en el carril (03-H20)', () => {
    expect(fader).toContain("(e.target as Element).closest?.('.fader-thumb') !== null");
    expect(fader).toContain('d.grab.startPos + (d.grab.startY - clientY)');
    expect(fader).toContain('if (!onThumb) setFromClientY(e.clientY);');
  });

  it('el fader y el número tienen rueda', () => {
    expect(fader).toContain('onWheel=');
    expect(scrubber).toContain('onWheel=');
  });

  it('el número dice cómo se usa, traducido (C-21)', () => {
    expect(scrubber).toContain("'Arrastra o doble clic para escribir");
    expect(scrubber).toMatch(/title=\{label \? `\$\{label\} · \$\{SCRUBBER_HINT\}` : SCRUBBER_HINT\}/);
  });

  it('Esc al teclear el número descarta, aunque Chromium dispare blur al desmontar', () => {
    expect(scrubber).toContain('cancelled.current = true;');
    expect(scrubber).toMatch(/onBlur=\{\(\) => \{\s*if \(cancelled\.current\)/);
  });

  it('el foco se ve con teclado en los tres temas (solo con :focus-visible)', () => {
    const css = readSource('widgets/widgets.css');
    expect(css).toMatch(/\.knob-svg:focus-visible,\s*\.fader:focus-visible,\s*\.scrubber:focus-visible \{[^}]*outline: 2px solid var\(--accent\);/);
  });
});

describe('arrastres de Playlist y Automatización = un gesto del historial (03-H3)', () => {
  for (const file of ['editors/playlist/Playlist.tsx', 'editors/automation/AutomationEditor.tsx']) {
    it(file, () => {
      const src = readSource(file);
      const down = src.slice(src.indexOf('const onPointerDown = useCallback('));
      expect(down.slice(0, 700)).toContain('store.beginGesture();');
      const up = src.slice(src.indexOf('const onPointerUp = useCallback(() => {'));
      expect(up.slice(0, 300)).toContain('store.endGesture();');
    });
  }
});

describe('la perilla a 0 % no pinta un punto suelto (C-24)', () => {
  it('sin recorrido no hay arco; con un poco, sí', async () => {
    const { knobArcVisible } = await import('../src/widgets/Knob');
    expect(knobArcVisible(0)).toBe(false);
    expect(knobArcVisible(0.0005)).toBe(false);
    expect(knobArcVisible(0.01)).toBe(true);
    expect(knobArcVisible(1)).toBe(true);
  });

  it('el JSX solo pinta el arco si knobArcVisible lo dice', () => {
    expect(readSource('widgets/Knob.tsx')).toMatch(/\{knobArcVisible\(norm\) && \(\s*<path d=\{arcPath/);
  });
});
