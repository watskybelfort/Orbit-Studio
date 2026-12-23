/**
 * El LUFS en vivo va al paso de los cuadros del motor (REN-08): no necesita ningún bucle
 * de la pantalla —en Node no hay `requestAnimationFrame`—, no se salta audio y, con la
 * canción parada, deja de trabajar.
 */
import type { MeterFrame } from '@orbit/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const SR = 48000;
const store = { historyEpoch: 1 };
vi.mock('../src/state/app', () => ({ engine: { sampleRate: SR, setScope: () => {} }, store }));

const { acquireLiveLoudness, useLiveLoudness } = await import('../src/state/live-loudness');
const { publishMeterFrame } = await import('../src/state/meter-feed');
const { acquireScopeTracked } = await import('../src/state/scope-track');

let now = 0;
let release: (() => void) | null = null;

/** Un cuadro como los del motor: 2048 muestras de un tono de 1 kHz con esa amplitud. */
function send(amp: number, seconds: number): void {
  for (let t = 0; t < seconds; t += 2048 / SR) {
    now += (2048 / SR) * 1000;
    const scope = Float32Array.from({ length: 2048 }, (_, i) => amp * Math.sin((2 * Math.PI * 1000 * i) / SR));
    publishMeterFrame({ peaks: new Float32Array([amp]), scope } as unknown as MeterFrame);
  }
}

beforeEach(() => {
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  release = acquireLiveLoudness();
});

afterEach(() => {
  release?.();
  vi.restoreAllMocks();
});

describe('LUFS en vivo, cuadro a cuadro', () => {
  it('mide lo que suena', () => {
    send(0.25, 5);
    const { integrated, shortTerm, stale } = useLiveLoudness.getState();
    // Un tono mono de 1 kHz a −12 dBFS, en los dos lados: unos −12 LUFS.
    expect(integrated).toBeGreaterThan(-13);
    expect(integrated).toBeLessThan(-11);
    expect(shortTerm).toBeCloseTo(integrated!, 0);
    expect(stale).toBe(false);
  });

  it('tras parar, el corto plazo llega al silencio y ya nadie se entera de nada', () => {
    send(0.25, 5);
    send(0, 4);
    expect(useLiveLoudness.getState().shortTerm).toBeLessThan(-70);
    const kept = useLiveLoudness.getState();
    let calls = 0;
    const off = useLiveLoudness.subscribe(() => calls++);
    // El residuo de los filtros tampoco lo despierta.
    send(0, 60);
    send(3.8e-17, 60);
    expect(calls).toBe(0);
    expect(useLiveLoudness.getState()).toBe(kept);
    // Dos minutos callado no bajan el integrado, y al volver a sonar sigue midiendo.
    send(0.25, 1);
    off();
    expect(calls).toBeGreaterThan(3);
    expect(useLiveLoudness.getState().shortTerm).toBeGreaterThan(-20);
    expect(useLiveLoudness.getState().integrated).toBeCloseTo(kept.integrated!, 0);
  });

  it('si otra vista se lleva el tap, lo dice en el acto y congela lo medido', () => {
    send(0.25, 5);
    const before = useLiveLoudness.getState().integrated;
    const other = acquireScopeTracked(3);
    expect(useLiveLoudness.getState().stale).toBe(true);
    send(0.01, 5); // es el audio de la pista 3: no cuenta
    expect(useLiveLoudness.getState().integrated).toBeCloseTo(before!, 3);
    other();
    expect(useLiveLoudness.getState().stale).toBe(false);
  });

  it('otro proyecto empieza de cero, y se guarda la última medida con su proyecto', () => {
    send(0.25, 5);
    expect(useLiveLoudness.getState().lastMeasured?.epoch).toBe(1);
    store.historyEpoch = 2;
    send(0, 0.2);
    expect(useLiveLoudness.getState().integrated ?? -120).toBeLessThan(-70);
    expect(useLiveLoudness.getState().lastMeasured?.epoch).toBe(1);
    store.historyEpoch = 1;
  });
});
