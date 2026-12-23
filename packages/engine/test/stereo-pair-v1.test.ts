/**
 * Los filtros del par L/R en un solo bucle (`processPair`, `processSetAtPair`)
 * y la envolvente por tramos (`fillAlive`) dan EXACTAMENTE lo mismo que el
 * camino por separado: son una reordenación, no otro cálculo.
 */
import { describe, expect, it } from 'vitest';
import { ADSR } from '../src/dsp/env';
import { Biquad, GUARDED_RES, SVF, type CoefSource } from '../src/dsp/filters';

const SR = 48000;
const N = 128;

function signal(seed: number): Float64Array {
  let s = seed;
  return Float64Array.from({ length: N }, () => {
    s = (Math.imul(s, 1103515245) + 12345) | 0;
    return s / 2147483648;
  });
}

const same = (a: Float64Array, b: Float64Array) =>
  expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);

describe('Biquad.processPair', () => {
  for (const mode of ['quieto', 'en rampa', 'distintos'] as const) {
    it(`igual que dos processBlock (${mode})`, () => {
      const make = () => {
        const l = new Biquad().peaking(900, 6, 0.9, SR);
        const r = new Biquad().peaking(mode === 'distintos' ? 1200 : 900, 6, 0.9, SR);
        if (mode === 'en rampa') {
          l.peaking(3000, -4, 0.9, SR);
          r.copyFrom(l);
        }
        return { l, r };
      };
      const a = make();
      const b = make();
      for (let block = 0; block < 60; block++) {
        const al = signal(block + 1), ar = signal(block + 99);
        const bl = al.slice(), br = ar.slice();
        a.l.processBlock(al, 3, N);
        a.r.processBlock(ar, 3, N);
        b.l.processPair(b.r, bl, br, 3, N);
        same(al, bl);
        same(ar, br);
      }
    });
  }
});

describe('SVF en par', () => {
  for (const source of ['per-block', 'per-sample'] as CoefSource[]) {
    for (const type of [0, 1, 2, 3]) {
      it(`processSetAtPair y processPair, ${source}, tipo ${type}`, () => {
        const make = () => {
          const l = new SVF(source), r = new SVF(source);
          l.set(800, 0.4, SR);
          r.set(800, 0.4, SR);
          return { l, r };
        };
        const a = make();
        const b = make();
        for (let block = 0; block < 60; block++) {
          const cut = new Float64Array(N).fill(NaN);
          if (block % 3 === 0) cut[17] = 500 + block * 90;
          if (block % 6 === 0) cut[90] = 6000 - block * 50;
          const al = signal(block + 1), ar = signal(block + 99);
          const bl = al.slice(), br = ar.slice();
          a.l.processSetAt(al, cut, 0, N, type, 0.4, SR);
          a.r.processSetAt(ar, cut, 0, N, type, 0.4, SR);
          GUARDED_RES[0] = 0.4;
          b.l.processSetAtPair(b.r, bl, br, cut, 0, N, type, SR);
          same(al, bl);
          same(ar, br);
          a.l.processBlock(al, 0, N, type);
          a.r.processBlock(ar, 0, N, type);
          b.l.processPair(b.r, bl, br, 0, N, type);
          same(al, bl);
          same(ar, br);
        }
      });
    }
  }

  it('con los lados descuadrados cae a las dos pasadas', () => {
    const make = () => {
      const l = new SVF(), r = new SVF();
      l.set(800, 0.4, SR);
      r.set(2500, 0.1, SR);
      return { l, r };
    };
    const a = make(), b = make();
    const al = signal(1), ar = signal(2), bl = al.slice(), br = ar.slice();
    a.l.processBlock(al, 0, N, 0);
    a.r.processBlock(ar, 0, N, 0);
    b.l.processPair(b.r, bl, br, 0, N, 0);
    same(al, bl);
    same(ar, br);
  });
});

describe('ADSR.fillAlive', () => {
  for (const [attack, decay, sustain, release] of [
    [0.004, 0.05, 0.6, 0.05],
    [0.0005, 0.01, 0, 0.02],
    [0.02, 0.1, 0.0004, 0.01],
    [0.001, 0.02, 1, 0.3],
  ] as const) {
    for (const holdBlocks of [1, 9, 60]) {
      it(`igual que tick a tick (a ${attack} d ${decay} s ${sustain} r ${release}, suelta en ${holdBlocks})`, () => {
        const a = new ADSR(), b = new ADSR();
        for (const e of [a, b]) {
          e.set(attack, decay, sustain, release, SR);
          e.on();
        }
        const buf = new Float64Array(N);
        for (let block = 0; block < 220; block++) {
          if (block === holdBlocks) {
            a.off();
            b.off();
          }
          const alive = b.fillAlive(buf, N);
          let expected = N;
          for (let j = 0; j < N; j++) {
            const v = a.tick();
            if (!a.active) {
              expected = j;
              break;
            }
            if (v !== buf[j]) throw new Error(`bloque ${block}, muestra ${j}: ${v} frente a ${buf[j]}`);
          }
          expect(alive).toBe(expected);
          expect(b.active).toBe(a.active);
          if (!a.active) break;
        }
      });
    }
  }
});
