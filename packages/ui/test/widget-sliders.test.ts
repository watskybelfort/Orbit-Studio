/**
 * Perilla, fader y número (BPM) con teclado, rueda y lector de pantalla
 * (03-H13, C-21).
 *
 * La regla de teclas es pura (`slider-keys.ts`). Aquí queda el cableado del
 * número, comprobado sobre su texto (convención de CLAUDE.md, sin jsdom). Perilla
 * y fader comparten el suyo, que se ejecuta en `value-control.test.ts` y se pinta
 * en `knob-render.test.ts`. Lo que hace el arrastre —un paso de Deshacer (03-H3),
 * nada con el botón derecho (03-H14), el fader que no salta (03-H20)— se mide en
 * `drag-gesture.test.ts` y `drag-value.test.ts`.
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

  it('en el número, Mayús también es fino; el salto de ×10 es de RePág y AvPág (IOS-01)', () => {
    // El tempo: un BPM por paso, como un píxel de arrastre, y décimas en fino.
    expect(scrubberSteps(0.1, 1)).toEqual({ step: 1, alt: 0.1, page: 10 });
    // Donde el arrastre ya va al paso más fino que guarda, no hay otro menor.
    expect(scrubberSteps(0.25)).toEqual({ step: 0.25, alt: 0.25, page: 2.5 });
    expect(scrubberSteps(4, 1)).toEqual({ step: 4, alt: 4, page: 40 });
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
    expect(wheelSteps({ deltaX: 0, deltaY: -100, shiftKey: false })).toBe(1);
    expect(wheelSteps({ deltaX: 0, deltaY: 3, shiftKey: false })).toBe(-1);
    expect(wheelSteps({ deltaX: 0, deltaY: 0, shiftKey: false })).toBe(0);
  });

  it('con Mayús el giro llega en horizontal (Chromium) y también cuenta', () => {
    expect(wheelSteps({ deltaX: -100, deltaY: 0, shiftKey: true })).toBe(1);
    expect(wheelSteps({ deltaX: 100, deltaY: 0, shiftKey: true })).toBe(-1);
    // Un desplazamiento horizontal de verdad no es la rueda.
    expect(wheelSteps({ deltaX: 100, deltaY: 0, shiftKey: false })).toBe(0);
  });
});

describe('cableado del número', () => {
  const scrubber = readSource('widgets/NumberScrubber.tsx');

  it('es un deslizador enfocable con su valor anunciado, sus teclas, su rueda y el arrastre común', () => {
    expect(scrubber).toContain('role="slider"');
    expect(scrubber).toContain('tabIndex={0}');
    expect(scrubber).toContain('aria-valuenow={value}');
    expect(scrubber).toContain('aria-valuetext=');
    expect(scrubber).toContain('sliderKeyAction(e.key, isFine(e)');
    expect(scrubber).toContain('const gesture = useDragGesture({');
    expect(scrubber).toContain('{...dragProps(gesture)}');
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
    expect(css).toMatch(/\.knob-svg:focus-visible,\s*\.fader:focus-visible,\s*\.scrubber:focus-visible \{[^}]*outline: 2px solid var\(--accent-ink\);/);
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
