import { describe, expect, it } from 'vitest';
import { takeCutsNotice } from '../src/state/record-cuts';

// A 120 BPM un beat dura medio segundo y un compás de 4/4, dos.
const FOUR = { num: 4, den: 4 };
const said = (seconds: number[], pieces: { start: number; length: number; audioOffset: number }[]) =>
  takeCutsNotice(seconds.map((second) => ({ second, times: 1 })), pieces, 120, FOUR);

describe('lo que se dice de los cortes de una toma', () => {
  it('sin cortes no se dice nada', () => {
    expect(said([], [{ start: 0, length: 32, audioOffset: 0 }])).toBeNull();
  });

  it('un corte dice en qué compás fue, y se escucha desde el compás de antes', () => {
    // La toma entra en el compás 5 (beat 16) y el corte cae 9 s después: beat 34.
    const notice = said([9], [{ start: 16, length: 64, audioOffset: 0 }])!;
    expect(notice.text).toBe('Hubo un corte de sonido en el compás 9, beat 3. Escúchalo antes de seguir.');
    expect(notice.listenFrom).toBe(28);
  });

  it('nunca se empieza a escuchar antes que la toma', () => {
    expect(said([0.5], [{ start: 16, length: 64, audioOffset: 0 }])!.listenFrom).toBe(16);
  });

  it('varios se cuentan y se dice el primero', () => {
    const notice = takeCutsNotice([{ second: 2, times: 1 }, { second: 6, times: 3 }], [{ start: 0, length: 64, audioOffset: 0 }], 120, FOUR)!;
    expect(notice.text).toBe('Hubo 4 cortes de sonido, el primero en el compás 2. Escúchalos antes de seguir.');
  });

  it('la cuenta atrás se graba pero no se usa: un corte ahí no importa', () => {
    // Dos segundos de cuenta delante del clip.
    const piece = { start: 8, length: 16, audioOffset: 2 };
    expect(said([1], [piece])).toBeNull();
    expect(said([4], [piece])!.text).toContain('compás 4');
    // Ni en la cola de silencio que se recorta al guardar.
    expect(said([11], [piece])).toBeNull();
  });

  it('dando vueltas dice en cuál, y solo ofrece escuchar la que suena', () => {
    // Tres vueltas de dos compases a la misma región (compases 5 y 6).
    const passes = [0, 4, 8].map((audioOffset) => ({ start: 16, length: 8, audioOffset }));
    const second = said([6], passes)!;
    expect(second.text).toBe('Hubo un corte de sonido en la vuelta 2, compás 6. Escúchalo antes de seguir.');
    expect(second.listenFrom).toBeNull();
    const last = said([10], passes)!;
    expect(last.text).toContain('vuelta 3, compás 6');
    expect(last.listenFrom).toBe(16);
  });

  it('en 6/8 el compás mide tres beats', () => {
    const notice = takeCutsNotice([{ second: 3.5, times: 1 }], [{ start: 0, length: 60, audioOffset: 0 }], 120, { num: 6, den: 8 })!;
    expect(notice.text).toContain('compás 3');
    expect(notice.listenFrom).toBe(3);
  });
});
