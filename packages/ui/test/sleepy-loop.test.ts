/** El bucle de los lienzos en vivo: trabaja mientras hay novedad y se duerme si no (REN-08). */
import { describe, expect, it } from 'vitest';
import { QUIET_FRAMES, sleepyLoop, type FrameView } from '../src/editors/canvas/sleepy-loop';

/** Una ventana de mentira: los cuadros los da `run()`. */
function fakeView() {
  let next = 1;
  let asked = 0;
  const waiting = new Map<number, (now: number) => void>();
  const view: FrameView = {
    requestAnimationFrame: (cb) => {
      asked++;
      waiting.set(next, cb);
      return next++;
    },
    cancelAnimationFrame: (id) => void waiting.delete(id),
  };
  let now = 0;
  /** Da hasta `frames` cuadros y dice cuántos llegaron a pedirse. */
  const run = (frames: number): number => {
    let given = 0;
    while (given < frames && waiting.size > 0) {
      const batch = [...waiting.values()];
      waiting.clear();
      now += 16;
      for (const cb of batch) cb(now);
      given++;
    }
    return given;
  };
  return { view, run, asked: () => asked };
}

describe('sleepyLoop', () => {
  it('nace dormido y no pide cuadros hasta que lo despiertan', () => {
    const { view, run } = fakeView();
    let draws = 0;
    const loop = sleepyLoop(() => view, () => (draws++, true));
    expect(run(5)).toBe(0);
    loop.wake();
    expect(run(5)).toBe(5);
    expect(draws).toBe(5);
  });

  it('tras diez cuadros sin novedad deja de pedir, y una señal lo reanuda', () => {
    const { view, run } = fakeView();
    let news = 3;
    let draws = 0;
    const loop = sleepyLoop(() => view, () => (draws++, news-- > 0));
    loop.wake();
    expect(run(1000)).toBe(3 + QUIET_FRAMES);
    expect(run(1000)).toBe(0);
    news = 1;
    loop.wake();
    expect(run(1000)).toBe(1 + QUIET_FRAMES);
    expect(draws).toBe(4 + 2 * QUIET_FRAMES);
  });

  it('en un monitor de 240 Hz pinta unas 70 veces por segundo, y a 60 Hz ni una menos', () => {
    const perSecond = (hz: number): number => {
      let draws = 0;
      let next: ((now: number) => void) | null = null;
      const view: FrameView = { requestAnimationFrame: (cb) => ((next = cb), 1), cancelAnimationFrame: () => undefined };
      sleepyLoop(() => view, () => (draws++, true)).wake();
      for (let i = 1; i <= hz; i++) next!((i * 1000) / hz);
      return draws;
    };
    expect(perSecond(60)).toBe(60);
    expect(perSecond(240)).toBeGreaterThan(60);
    expect(perSecond(240)).toBeLessThan(75);
  });

  it('despertarlo despierto no pide dos cuadros a la vez', () => {
    const { view, run, asked } = fakeView();
    const loop = sleepyLoop(() => view, () => true);
    for (let i = 0; i < 20; i++) loop.wake();
    expect(asked()).toBe(1);
    run(1);
    loop.wake();
    expect(asked()).toBe(2);
  });

  it('parado, suelta el cuadro pedido y ya no despierta', () => {
    const { view, run } = fakeView();
    let draws = 0;
    const loop = sleepyLoop(() => view, () => (draws++, true));
    loop.wake();
    loop.stop();
    loop.wake();
    expect(run(10)).toBe(0);
    expect(draws).toBe(0);
  });

  it('cada cuadro se lo pide a la ventana donde esté el lienzo', () => {
    const main = fakeView();
    const detached = fakeView();
    let at = main;
    const loop = sleepyLoop(() => at.view, () => true);
    loop.wake();
    at = detached;
    expect(main.run(1)).toBe(1);
    expect(main.run(1)).toBe(0);
    expect(detached.run(3)).toBe(3);
    loop.stop();
    expect(detached.run(3)).toBe(0);
  });

  it('un fallo al pintar no lo deja dando vueltas, y puede volver', () => {
    const { view, run } = fakeView();
    let broken = true;
    const loop = sleepyLoop(() => view, () => {
      if (broken) throw new Error('sin contexto');
      return true;
    });
    loop.wake();
    expect(() => run(1)).toThrow('sin contexto');
    expect(run(10)).toBe(0);
    broken = false;
    loop.wake();
    expect(run(3)).toBe(3);
  });
});
