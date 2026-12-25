/** Cómo entra y cómo se va una ventana (`shell/window-motion.css`, `shell/useExit.ts`). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterFade } from '../src/shell/useExit';
import { activeEditTarget, claimEditFocus, registerEditActions } from '../src/state/edit-focus';
import { useUiStore } from '../src/state/ui';
import { readSource } from './read-source';

const plain = (path: string) => readSource(path).replace(/\/\*[\s\S]*?\*\//g, '');

describe('el movimiento de una ventana, escrito', () => {
  const css = plain('shell/window-motion.css');

  it('entra con opacidad y 8 px, y se va solo con opacidad', () => {
    expect(css).toMatch(/@starting-style \{\s*html\[data-style='soft'\] \.iw \{\s*translate: 0 8px;\s*opacity: 0;\s*\}\s*\}/);
    const out = css.match(/\.iw\[data-state='out'\] \{([^}]*)\}/)![1]!;
    expect(out.replace(/transition:[^;]*;/, '').trim()).toBe('opacity: 0;');
  });

  it('la sombra no se anima y la esquina es redonda: lo demás baja de 240 a 80 cuadros por segundo', () => {
    expect(css).not.toMatch(/box-shadow|border-color/);
    expect(plain('theme/material.css')).not.toMatch(/\.iw[^{}]*\{[^}]*corner-shape/);
  });

  it('nunca con escala ni con @keyframes: los editores miden su lienzo en cada gesto', () => {
    expect(css).not.toMatch(/\bscale\b|\btransform\b|@keyframes|\banimation\b|will-change/);
  });

  it('en reposo no queda ningún translate: descolocaría lo que va en position: fixed', () => {
    const atRest = css.replace(/@starting-style \{[\s\S]*?\}\s*\}/, '');
    expect(atRest).not.toMatch(/^\s*translate:/m);
  });

  it('«Clásico» no se mueve, y nadie más anima la ventana', () => {
    for (const [selector] of css.matchAll(/^.*\.iw\b.*(?= \{)/gm)) {
      expect(selector).toMatch(/^\s*html\[data-(style='soft'|restoring)\]/);
    }
    expect(plain('theme/suave/04-ventanas.css').match(/\.iw \{([^}]*)\}/)![1]).not.toMatch(/animation|transition/);
  });
});

describe('cuánto se la espera', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const leaving = (...properties: string[]) => {
    const end = new Map<string, () => void>();
    const running = properties.map((transitionProperty) => ({
      transitionProperty,
      finished: new Promise<void>((done) => end.set(transitionProperty, done)),
    }));
    return { element: { getAnimations: () => running } as unknown as Element, end };
  };

  it('sin fundido (movimiento apagado, Clásico) se va en el acto', () => {
    const done = vi.fn();
    afterFade(leaving().element, done);
    afterFade(null, done);
    expect(done).toHaveBeenCalledTimes(2);
  });

  it('lo que dura el fundido, aunque la entrada siga moviéndose', async () => {
    const { element, end } = leaving('translate', 'opacity');
    const done = vi.fn();
    afterFade(element, done);
    await vi.advanceTimersByTimeAsync(100);
    expect(done).not.toHaveBeenCalled();
    end.get('opacity')!();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalled();
  });

  it('si el fundido no avanza (Orbit minimizado), hay un tope', async () => {
    const done = vi.fn();
    const stop = afterFade(leaving('opacity').element, done);
    await vi.advanceTimersByTimeAsync(500);
    expect(done).toHaveBeenCalledOnce();

    const stopped = vi.fn();
    afterFade(leaving('opacity').element, stopped)!();
    stop!();
    await vi.advanceTimersByTimeAsync(1000);
    expect(stopped, 'si se vuelve a abrir, el tope se suelta').not.toHaveBeenCalled();
  });
});

describe('mientras se va, ya está cerrada', () => {
  it('no recibe clics ni foco', () => {
    expect(readSource('shell/InternalWindow.tsx')).toMatch(
      /if \(phase === 'closing' && frame\.current\) \{\s*return cloneElement\(frame\.current, \{ inert: true, 'data-state': 'out' \}/,
    );
  });

  it('ni manda sobre el teclado: un Supr no borra en un editor que ya no se ve', () => {
    const actions = () => ({}) as never;
    const offs = [registerEditActions('playlist', actions), registerEditActions('pianoRoll', actions)];
    const ui = useUiStore.getState();
    ui.openWindow('playlist');
    ui.openWindow('pianoRoll');
    claimEditFocus('playlist');
    expect(activeEditTarget()).toBe('playlist');
    ui.closeWindow('playlist'); // cerrada y todavía montada: nadie ha llamado a su `off`
    expect(activeEditTarget()).toBe('pianoRoll');
    ui.closeWindow('pianoRoll');
    expect(activeEditTarget()).toBeNull();
    offs.forEach((off) => off());
  });
});
