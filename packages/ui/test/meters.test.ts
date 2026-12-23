import { describe, expect, it } from 'vitest';
import { gainToPos } from '../src/widgets/fader-law';
import { fallFactor, MeterBank, PEAK_HOLD_MS } from '../src/widgets/meter-ballistics';
import { sourcePeak, sourceRms } from '../src/widgets/meter-source';

const db = (level: number): number => 20 * Math.log10(level);

/** Deja pasar `ms` en cuadros de 16 ms, con ese nivel sonando. */
function run(bank: MeterBank, ms: number, peak: number, rms = 0): boolean {
  let busy = false;
  for (let t = 0; t < ms; t += 16) busy = bank.step(0, peak, rms, 16, fallFactor(16));
  return busy;
}

describe('cómo se mueve un medidor', () => {
  it('sube en el acto y baja 24 dB por segundo, no a saltos', () => {
    const bank = new MeterBank(1);
    bank.step(0, 1, 0.5, 16, fallFactor(16));
    expect(bank.level[0]).toBe(1);
    run(bank, 992, 0);
    expect(db(bank.level[0]!)).toBeCloseTo(-23.8, 1);
    expect(db(bank.rms[0]!)).toBeCloseTo(-29.8, 1);
  });

  it('nunca baja de lo que está sonando', () => {
    const bank = new MeterBank(1);
    bank.step(0, 1, 0, 16, fallFactor(16));
    run(bank, 3000, 0.25);
    expect(bank.level[0]).toBe(0.25);
  });

  it('la marca del pico aguanta 1,2 s y luego baja igual', () => {
    const bank = new MeterBank(1);
    bank.step(0, 1, 0, 16, fallFactor(16));
    run(bank, PEAK_HOLD_MS - 16, 0);
    expect(bank.hold[0]).toBe(1);
    run(bank, 1000, 0);
    expect(db(bank.hold[0]!)).toBeLessThan(-22);
    expect(db(bank.hold[0]!)).toBeGreaterThan(-26);
  });

  it('avisa de que le queda por bajar hasta que llega a cero, y entonces descansa', () => {
    const bank = new MeterBank(1);
    bank.step(0, 1, 0.5, 16, fallFactor(16));
    expect(run(bank, 2000, 0)).toBe(true);
    expect(run(bank, 5000, 0)).toBe(false);
    expect([bank.level[0], bank.rms[0], bank.hold[0]]).toEqual([0, 0, 0]);
    // El residuo de los filtros, tras parar, no lo despierta (REN-08).
    expect(bank.step(0, 3.8e-17, 2e-17, 16, fallFactor(16))).toBe(false);
    expect(bank.level[0]).toBe(0);
  });

  it('con un nivel quieto también descansa', () => {
    const bank = new MeterBank(1);
    bank.step(0, 0.5, 0.2, 16, fallFactor(16));
    expect(run(bank, 100, 0.5, 0.2)).toBe(false);
  });

  it('un NaN del motor no se queda pintado', () => {
    const bank = new MeterBank(1);
    bank.step(0, NaN, NaN, 16, fallFactor(16));
    expect([bank.level[0], bank.rms[0]]).toEqual([0, 0]);
  });
});

describe('de dónde lee cada medidor', () => {
  const frame = { peaks: [0.8, 0.1, 0.3], rms: [0.4, 0.05, 0.2], masterPeaks: [0.8, 0.25], masterRms: [0.3, 0.1] };

  it('cada pista, lo suyo; el Master, cada lado', () => {
    expect([sourcePeak(frame, '2'), sourceRms(frame, '2')]).toEqual([0.3, 0.2]);
    expect([sourcePeak(frame, 'L'), sourcePeak(frame, 'R')]).toEqual([0.8, 0.25]);
    expect([sourceRms(frame, 'L'), sourceRms(frame, 'R')]).toEqual([0.3, 0.1]);
    expect(sourcePeak(frame, 'M')).toBe(0.8);
    expect(sourceRms(frame, 'M')).toBeCloseTo(0.2, 9);
  });

  it('una pista que el motor aún no conoce está en silencio', () => {
    expect([sourcePeak(frame, '9'), sourceRms(frame, '9')]).toEqual([0, 0]);
  });

  it('sin los lados del Master, los dos enseñan el pico junto', () => {
    const old = { peaks: [0.5], rms: [0], masterRms: [0, 0] };
    expect([sourcePeak(old, 'L'), sourcePeak(old, 'R')]).toEqual([0.5, 0.5]);
  });
});

it('fader y medidor, la misma ley: 0 dB deja sitio para ver cuánto se pasa', () => {
  expect(gainToPos(1)).toBeCloseTo(0.68, 2);
  expect(gainToPos(10 ** (3 / 20))).toBeGreaterThan(gainToPos(1) + 0.1);
  expect(gainToPos(2)).toBe(1);
  expect(gainToPos(0)).toBe(0);
});
