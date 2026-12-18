import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { graphNeedsRepaint, LiveClock, tunerKey } from '../src/editors/autotune/live-clock';
import { TuneHistory } from '../src/editors/autotune/tune-history';

/** rAF de mentira: los callbacks esperan a que el test avance el reloj. */
function fakeRaf() {
  let id = 0;
  const pending = new Map<number, (t: number) => void>();
  return {
    request: (cb: (t: number) => void) => {
      pending.set(++id, cb);
      return id;
    },
    cancel: (n: number) => {
      pending.delete(n);
    },
    frame(t: number) {
      const cbs = [...pending.values()];
      pending.clear();
      for (const cb of cbs) cb(t);
    },
    get pending() {
      return pending.size;
    },
  };
}

describe('reloj compartido del Autotune (auditoría 03-H9)', () => {
  it('un solo rAF para varios consumidores, y se para con la última baja', () => {
    const raf = fakeRaf();
    const clock = new LiveClock(raf.request, raf.cancel, 33);
    const a: number[] = [];
    const b: number[] = [];
    const offA = clock.subscribe((t) => a.push(t));
    const offB = clock.subscribe((t) => b.push(t));
    expect(raf.pending).toBe(1);
    raf.frame(100);
    raf.frame(110); // < 33 ms: no avisa
    raf.frame(140);
    expect(a).toEqual([100, 140]);
    expect(b).toEqual([100, 140]);
    expect(raf.pending).toBe(1);
    offA();
    expect(clock.running).toBe(true);
    offB();
    expect(clock.running).toBe(false);
    expect(raf.pending).toBe(0);
  });

  it('la gráfica no se repinta sin puntos a la vista', () => {
    expect(graphNeedsRepaint(null, 1000, null, 5000)).toBe(false);
    // Un punto viejo que ya salió de la ventana en el último pintado.
    expect(graphNeedsRepaint(100, 10_000, 100, 5000)).toBe(false);
  });

  it('se repinta con puntos nuevos, al vaciarse y mientras la traza se desplaza', () => {
    expect(graphNeedsRepaint(900, 1000, null, 5000)).toBe(true);
    expect(graphNeedsRepaint(null, 1000, 900, 5000)).toBe(true);
    expect(graphNeedsRepaint(900, 1000, 900, 5000)).toBe(true);
    // El fotograma en que sale por la izquierda todavía se pinta (para borrarlo)…
    expect(graphNeedsRepaint(900, 900 + 5000 + 200, 900, 5000)).toBe(true);
    // …y el siguiente ya no.
    expect(graphNeedsRepaint(900, 900 + 5000 + 201, 900, 5000)).toBe(false);
  });

  it('en silencio, cien tics seguidos de la gráfica no piden ningún render', () => {
    const h = new TuneHistory(64);
    let paintedNow = 0;
    let paintedNewest = h.newestTime();
    let renders = 0;
    for (let t = 33; t < 3300; t += 33) {
      h.ingest(undefined, t); // los medidores siguen llegando, sin puntos
      const newest = h.newestTime();
      if (graphNeedsRepaint(newest, paintedNow, paintedNewest, 5000)) {
        renders++;
        paintedNow = t;
        paintedNewest = newest;
      }
    }
    expect(renders).toBe(0);
  });

  it('el afinador cambia de clave solo con voz nueva o al caducar', () => {
    const h = new TuneHistory(64);
    expect(tunerKey(h, 1000)).toBeNull();
    h.push(1000, 60, 60, 60, true);
    expect(tunerKey(h, 1010)).toBe(1000);
    expect(tunerKey(h, 1200)).toBe(1000);
    expect(tunerKey(h, 1300)).toBeNull();
    expect(h.newestTime()).toBe(1000);
  });

  it('el panel usa el reloj compartido y no crea rAF por consumidor', () => {
    const src = readFileSync(new URL('../src/editors/autotune/AutotunePanel.tsx', import.meta.url), 'utf8');
    expect(src).not.toContain('function useLiveClock');
    expect(src).not.toContain('requestAnimationFrame');
    expect(src.match(/useLiveValue\(/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
