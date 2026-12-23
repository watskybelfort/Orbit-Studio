/** Un aviso se va solo, pero no mientras se está leyendo ni camino de su botón. */
import { describe, expect, it } from 'vitest';
import { NOTICE_GRACE_MS, NOTICE_MS, NoticeClock } from '../src/kit/notice-clock';

describe('cuánto le queda a un aviso', () => {
  it('sin tocarlo, dura lo suyo', () => {
    expect(new NoticeClock(NOTICE_MS).run(1000)).toBe(4000);
  });

  it('con el puntero encima no corre: al salir quedan los que quedaban', () => {
    const clock = new NoticeClock(NOTICE_MS);
    clock.run(0);
    clock.hold(1000);
    expect(clock.run(60_000)).toBe(3000);
  });

  it('entrar en el último instante no lo deja irse en la cara', () => {
    const clock = new NoticeClock(NOTICE_MS);
    clock.run(0);
    clock.hold(3990);
    expect(clock.run(9000)).toBe(NOTICE_GRACE_MS);
  });

  it('entrar y salir varias veces no le suma tiempo de más', () => {
    const clock = new NoticeClock(NOTICE_MS);
    clock.run(0);
    clock.hold(500);
    clock.hold(900);
    clock.run(1000);
    clock.hold(1500);
    expect(clock.run(2000)).toBe(3000);
  });
});
