import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CutDetector, noteAudioCut, onAudioCut, useAudioHealth, watchAudioCuts, type AudioCut } from '../src/state/audio-health';

/**
 * Lo que se desvía la resta de los dos relojes de una lectura a la siguiente,
 * en ms: medido en la app con la tarjeta pidiendo 10 ms de cada vez.
 */
const JITTER = [0, 0.1, 0.7, 0.1, 4.57, -0.27, 0.23, -0.27, 1.63, 1.33, 1.33, 6.2, 1.77, 1.27, 1.27, 5.23, 2.97, 1, 0.6, 3.3];
/** Cada cuánto manda sus medidores el motor. */
const FRAME_MS = 42.7;

interface Scene {
  seconds: number;
  /** El motor se queda parado: a qué segundo y cuántos ms. */
  stalls?: { at: number; ms: number }[];
  /** Lo que apunta el navegador en su contador, y cuándo. */
  browser?: { at: number; events: number; lostMs: number }[];
  audible?: (second: number) => boolean;
  block?: number;
  /** Deriva entre los dos relojes, en partes por millón. */
  drift?: number;
}

/** Hace pasar el tiempo por un detector y devuelve los cortes, con el segundo en que los dijo. */
function run(detector: CutDetector, scene: Scene): (AudioCut & { told: number })[] {
  const block = scene.block ?? 10;
  const stalls = [...(scene.stalls ?? [])];
  const found: (AudioCut & { told: number })[] = [];
  const start = 50_000;
  let lost = 0;
  let now = start;
  for (let i = 0; now < start + scene.seconds * 1000; i++) {
    const second = (now - start) / 1000;
    if (stalls[0] && second >= stalls[0].at) {
      // Mientras el motor está parado tampoco llegan sus medidores.
      const { ms } = stalls.shift()!;
      lost += ms;
      now += ms;
    }
    const browser = { events: 2, lostMs: 20 };
    for (const b of scene.browser ?? []) if (second >= b.at) { browser.events += b.events; browser.lostMs += b.lostMs; }
    const elapsed = (now - start) * (1 - (scene.drift ?? 0) / 1e6);
    const cut = detector.read({
      now,
      audio: elapsed - lost - JITTER[i % JITTER.length]! * (block / 10),
      block,
      audible: scene.audible?.(second) ?? true,
      browser,
    });
    if (cut) found.push({ ...cut, told: (now - start) / 1000 });
    now += FRAME_MS;
  }
  return found;
}

describe('cuándo ha habido un corte de sonido', () => {
  it('diez minutos sin cortes no dan ninguno, tampoco si los relojes no van igual', () => {
    expect(run(new CutDetector(), { seconds: 600 })).toEqual([]);
    expect(run(new CutDetector(), { seconds: 600, drift: 100 })).toEqual([]);
    expect(run(new CutDetector(), { seconds: 600, drift: -100 })).toEqual([]);
  });

  it('un parón de 100 ms se dice en menos de un segundo, con lo que duró y dónde fue', () => {
    const cuts = run(new CutDetector(), { seconds: 20, stalls: [{ at: 8, ms: 100 }] });
    expect(cuts).toHaveLength(1);
    expect(cuts[0]!.told - 8).toBeLessThan(1);
    expect(cuts[0]!.lostMs).toBeGreaterThan(90);
    expect(cuts[0]!.lostMs).toBeLessThan(110);
    expect(cuts[0]!.at).toBeGreaterThan(7.8);
    expect(cuts[0]!.at).toBeLessThan(8.1);
  });

  it('perder un solo bloque de 10 ms ya es un corte, y tarda menos de dos segundos en decirse', () => {
    const cuts = run(new CutDetector(), { seconds: 20, stalls: [{ at: 8, ms: 10 }] });
    expect(cuts).toHaveLength(1);
    expect(cuts[0]!.told - 8).toBeLessThan(2);
  });

  it('cuenta cada corte por separado', () => {
    const cuts = run(new CutDetector(), { seconds: 30, stalls: [{ at: 5, ms: 60 }, { at: 9, ms: 200 }, { at: 20, ms: 40 }] });
    expect(cuts.map((c) => Math.round(c.at))).toEqual([5, 9, 20]);
  });

  it('con un bloque de 40 ms el baile es cuatro veces mayor y sigue sin inventar cortes', () => {
    expect(run(new CutDetector(), { seconds: 600, block: 40 })).toEqual([]);
    expect(run(new CutDetector(), { seconds: 20, block: 40, stalls: [{ at: 8, ms: 100 }] })).toHaveLength(1);
  });

  it('lo que se corta sin que suene nada no lo oye nadie: no cuenta', () => {
    const quiet = (second: number) => second > 8.5;
    expect(run(new CutDetector(), { seconds: 20, stalls: [{ at: 8, ms: 100 }], audible: quiet })).toEqual([]);
  });

  it('volver de la suspensión del equipo no es un corte, y después se sigue contando', () => {
    const cuts = run(new CutDetector(), { seconds: 90, stalls: [{ at: 5, ms: 40_000 }, { at: 60, ms: 100 }] });
    expect(cuts).toHaveLength(1);
  });

  it('abrir el sonido no cuenta, ni con lo que apunte el navegador', () => {
    expect(run(new CutDetector(), { seconds: 20, stalls: [{ at: 0.3, ms: 80 }], browser: [{ at: 0.5, events: 3, lostMs: 30 }] })).toEqual([]);
  });

  it('después de reset() empieza de cero', () => {
    const detector = new CutDetector();
    run(detector, { seconds: 10 });
    detector.reset();
    // Otro reloj de sonido, que va muy por detrás del anterior.
    expect(run(detector, { seconds: 10 })).toEqual([]);
  });
});

describe('lo que apunta el navegador', () => {
  it('cuenta los que solo ve él, en menos de dos segundos', () => {
    const cuts = run(new CutDetector(), { seconds: 20, browser: [{ at: 8, events: 3, lostMs: 30 }] });
    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toMatchObject({ times: 3, lostMs: 30 });
    expect(cuts[0]!.told - 8).toBeLessThan(2);
  });

  it('el mismo corte visto por los dos se cuenta una vez, llegue antes quien llegue', () => {
    for (const at of [8.05, 8.4, 9.2]) {
      const cuts = run(new CutDetector(), { seconds: 20, stalls: [{ at: 8, ms: 100 }], browser: [{ at, events: 1, lostMs: 10 }] });
      expect(cuts, `el navegador lo dice en el segundo ${at}`).toHaveLength(1);
      expect(cuts[0]!.lostMs).toBeGreaterThan(90);
    }
  });

  it('sin contador del navegador funciona igual', () => {
    const detector = new CutDetector();
    let cuts = 0;
    for (let i = 0; i < 400; i++) {
      const now = 1000 + i * FRAME_MS + (i > 200 ? 100 : 0);
      if (detector.read({ now, audio: i * FRAME_MS, block: 10, audible: true })) cuts++;
    }
    expect(cuts).toBe(1);
  });
});

describe('lo que se enseña', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useAudioHealth.setState({ recent: 0, total: 0, lostMs: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it('la racha dura diez segundos desde el último corte y la suma de la sesión se queda', () => {
    noteAudioCut({ at: 1, lostMs: 100, times: 1 });
    vi.advanceTimersByTime(9_000);
    noteAudioCut({ at: 10, lostMs: 40, times: 2 });
    expect(useAudioHealth.getState()).toEqual({ recent: 3, total: 3, lostMs: 140 });
    vi.advanceTimersByTime(9_900);
    expect(useAudioHealth.getState().recent).toBe(3);
    vi.advanceTimersByTime(200);
    expect(useAudioHealth.getState()).toEqual({ recent: 0, total: 3, lostMs: 140 });
    noteAudioCut({ at: 90, lostMs: 10, times: 1 });
    expect(useAudioHealth.getState()).toEqual({ recent: 1, total: 4, lostMs: 150 });
  });

  it('quien escucha se entera de cada uno hasta que se va', () => {
    const heard: number[] = [];
    const off = onAudioCut((cut) => heard.push(cut.at));
    noteAudioCut({ at: 1, lostMs: 10, times: 1 });
    off();
    noteAudioCut({ at: 2, lostMs: 10, times: 1 });
    expect(heard).toEqual([1]);
  });
});

describe('leer los relojes de la app', () => {
  /** Un `AudioContext` de mentira con el reloj que se le diga. */
  function context(clock: { audio: number }) {
    const listeners = new Map<string, () => void>();
    return {
      state: 'running',
      baseLatency: 0.01,
      get currentTime() { return clock.audio / 1000; },
      addEventListener: (type: string, run: () => void) => listeners.set(type, run),
      fire: (type: string) => listeners.get(type)?.(),
    };
  }

  function play(ctx: ReturnType<typeof context>, clock: { audio: number }, ms: number, level: number, recording = false) {
    for (let t = 0; t < ms; t += FRAME_MS) {
      vi.advanceTimersByTime(FRAME_MS);
      clock.audio += FRAME_MS;
      watchAudioCuts(ctx as unknown as AudioContext, level, recording);
    }
  }

  beforeEach(() => {
    vi.useFakeTimers();
    useAudioHealth.setState({ recent: 0, total: 0, lostMs: 0 });
  });
  afterEach(() => vi.useRealTimers());

  it('sonando, un parón sube el contador; en silencio, no; grabando en silencio, sí', () => {
    const clock = { audio: 0 };
    const ctx = context(clock);
    play(ctx, clock, 5_000, 0);
    vi.advanceTimersByTime(100);
    play(ctx, clock, 3_000, 0);
    expect(useAudioHealth.getState().total).toBe(0);
    play(ctx, clock, 3_000, 0.5);
    vi.advanceTimersByTime(100);
    play(ctx, clock, 3_000, 0.5);
    expect(useAudioHealth.getState().total).toBe(1);
    play(ctx, clock, 5_000, 0, true);
    vi.advanceTimersByTime(100);
    play(ctx, clock, 3_000, 0, true);
    expect(useAudioHealth.getState().total).toBe(2);
  });

  it('el hueco entre dos notas también es sonar', () => {
    const clock = { audio: 0 };
    const ctx = context(clock);
    play(ctx, clock, 3_000, 0.5);
    play(ctx, clock, 500, 0);
    vi.advanceTimersByTime(100);
    play(ctx, clock, 3_000, 0.5);
    expect(useAudioHealth.getState().total).toBe(1);
  });

  it('parar y reanudar el sonido desde el sistema no es un corte', () => {
    const clock = { audio: 0 };
    const ctx = context(clock);
    play(ctx, clock, 4_000, 0.5);
    ctx.state = 'suspended';
    ctx.fire('statechange');
    vi.advanceTimersByTime(3_000);
    ctx.state = 'running';
    ctx.fire('statechange');
    play(ctx, clock, 4_000, 0.5);
    expect(useAudioHealth.getState().total).toBe(0);
  });

  it('sin sonido abierto no hace nada', () => {
    expect(() => watchAudioCuts(null, 0.5, false)).not.toThrow();
    // Los de otras pruebas solo traen el reloj.
    expect(() => watchAudioCuts({ currentTime: 3 } as AudioContext, 0.5, false)).not.toThrow();
    expect(useAudioHealth.getState().total).toBe(0);
  });
});
