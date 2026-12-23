/** La burbuja de valor: una sola en toda la app, y con sus tiempos (92 §3.5 y §11.8). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BubbleController, placeBubble, pulledInto, type BubbleOwner } from '../src/kit/bubble';

const owner = (name: string): BubbleOwner => ({ name }) as unknown as BubbleOwner;

describe('cuándo sale y cuándo se va', () => {
  let bubble: BubbleController;
  const volume = owner('volumen');
  const pan = owner('pan');

  beforeEach(() => {
    vi.useFakeTimers();
    bubble = new BubbleController();
  });
  afterEach(() => vi.useRealTimers());

  const visible = () => (/rest|live/.test(bubble.snapshot().phase) ? bubble.snapshot().owner : null);

  it('en reposo, a los 500 ms de tener el ratón encima; al salir, se va', () => {
    bubble.enter(volume);
    vi.advanceTimersByTime(499);
    expect(visible()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(visible()).toBe(volume);
    expect(bubble.snapshot().phase).toBe('rest');
    bubble.leave(volume);
    expect(visible()).toBeNull();
  });

  it('pasar de largo no enseña nada', () => {
    bubble.enter(volume);
    vi.advanceTimersByTime(300);
    bubble.leave(volume);
    vi.advanceTimersByTime(1000);
    expect(visible()).toBeNull();
  });

  it('al arrastrar, en el acto; y sigue mientras no se suelte, aunque el puntero salga', () => {
    bubble.press(volume);
    expect(visible()).toBe(volume);
    expect(bubble.snapshot().phase).toBe('live');
    bubble.leave(volume);
    vi.advanceTimersByTime(5000);
    expect(visible()).toBe(volume);
  });

  it('se va 600 ms después de soltar', () => {
    bubble.press(volume);
    bubble.release(volume);
    vi.advanceTimersByTime(599);
    expect(visible()).toBe(volume);
    vi.advanceTimersByTime(1);
    expect(visible()).toBeNull();
  });

  it('mientras se mueve no se puede pulsar; al soltar, sí', () => {
    bubble.press(volume);
    expect(bubble.snapshot().settled).toBeFalsy();
    bubble.release(volume);
    expect(bubble.snapshot()).toMatchObject({ phase: 'live', owner: volume, settled: true });
  });

  it('la rueda y las flechas la enseñan, y cada paso la alarga', () => {
    bubble.nudge(volume);
    expect(visible()).toBe(volume);
    vi.advanceTimersByTime(500);
    bubble.nudge(volume);
    vi.advanceTimersByTime(500);
    expect(visible()).toBe(volume);
    vi.advanceTimersByTime(100);
    expect(visible()).toBeNull();
  });

  it('solo hay una: la del control que se toca', () => {
    bubble.press(volume);
    bubble.release(volume);
    bubble.press(pan);
    expect(visible()).toBe(pan);
    // El adiós pendiente de la otra no se lleva a esta.
    vi.advanceTimersByTime(600);
    expect(visible()).toBe(pan);
  });

  it('arrastrando uno, pasar por encima de otro no la cambia', () => {
    bubble.press(volume);
    bubble.enter(pan);
    vi.advanceTimersByTime(2000);
    expect(visible()).toBe(volume);
  });

  it('con el ratón sobre ella no se va; al salir, tarda lo mismo que al soltar', () => {
    bubble.press(volume);
    bubble.release(volume);
    bubble.hold();
    vi.advanceTimersByTime(5000);
    expect(visible()).toBe(volume);
    bubble.unhold();
    vi.advanceTimersByTime(600);
    expect(visible()).toBeNull();
  });

  it('si el control desaparece, ella también; si era de otro, no', () => {
    bubble.press(volume);
    bubble.drop(pan);
    expect(visible()).toBe(volume);
    bubble.drop(volume);
    expect(visible()).toBeNull();
    bubble.enter(pan);
    bubble.drop(pan);
    vi.advanceTimersByTime(1000);
    expect(visible()).toBeNull();
  });

  it('cambiar el valor avisa solo si la enseña ese control', () => {
    const seen = vi.fn();
    bubble.subscribe(seen);
    bubble.press(volume);
    seen.mockClear();
    bubble.refresh(pan);
    expect(seen).not.toHaveBeenCalled();
    const before = bubble.snapshot();
    bubble.refresh(volume);
    expect(seen).toHaveBeenCalledTimes(1);
    // Quien la pinta compara la foto: si es la misma, no repinta.
    expect(bubble.snapshot()).not.toBe(before);
  });

  it('el que ya enseña su cifra no la saca al arrastrar', () => {
    const quiet = { quiet: () => true } as unknown as BubbleOwner;
    bubble.press(quiet);
    expect(visible()).toBeNull();
    bubble.release(quiet);
    bubble.nudge(quiet);
    expect(visible()).toBeNull();
  });

  describe('escribiendo', () => {
    it('se queda hasta que se acaba, pase lo que pase alrededor', () => {
      bubble.edit(volume);
      expect(bubble.snapshot()).toMatchObject({ phase: 'editing', owner: volume });
      bubble.leave(volume);
      bubble.enter(pan);
      vi.advanceTimersByTime(5000);
      expect(bubble.snapshot().phase).toBe('editing');
      bubble.done(volume);
      expect(bubble.snapshot().phase).toBe('closed');
    });

    it('empezar a teclear abre el campo con lo tecleado', () => {
      bubble.edit(volume, '-');
      expect(bubble.snapshot().draft).toBe('-');
      bubble.done(volume);
      bubble.edit(volume);
      expect(bubble.snapshot().draft).toBeUndefined();
    });

    it('también donde la cifra está a la vista', () => {
      const quiet = { quiet: () => true } as unknown as BubbleOwner;
      bubble.edit(quiet);
      expect(bubble.snapshot().phase).toBe('editing');
    });

    it('un «ya acabé» atrasado de otro no cierra el campo de este', () => {
      bubble.edit(volume);
      bubble.edit(pan);
      bubble.done(volume);
      expect(bubble.snapshot()).toMatchObject({ phase: 'editing', owner: pan });
    });
  });
});

describe('dónde sale', () => {
  const view = { w: 800, h: 600 };
  const size = { w: 60, h: 22 };

  it('centrada, a 6 px por encima', () => {
    expect(placeBubble({ left: 100, top: 200, right: 122, bottom: 222 }, size, view)).toEqual({ x: 81, y: 172 });
  });

  it('por debajo si arriba no cabe', () => {
    expect(placeBubble({ left: 100, top: 10, right: 122, bottom: 32 }, size, view)).toEqual({ x: 81, y: 38 });
  });

  it('sin salirse por los lados', () => {
    expect(placeBubble({ left: 0, top: 200, right: 22, bottom: 222 }, size, view).x).toBe(6);
    expect(placeBubble({ left: 780, top: 200, right: 802, bottom: 222 }, size, view).x).toBe(734);
  });

  it('si su control se fue al desplazar, en el lado por el que salió', () => {
    const list = { left: 450, top: 150, right: 1190, bottom: 600 };
    const at = (left: number, top: number) => ({ left, top, right: left + 100, bottom: top + 20 });
    expect(pulledInto(list, at(500, 300))).toEqual(at(500, 300));
    expect(pulledInto(list, at(-340, 300))).toEqual(at(450, 300));
    expect(pulledInto(list, at(1300, 700))).toEqual(at(1090, 580));
  });

  it('escribiendo sobre una cifra, encima de ella', () => {
    expect(placeBubble({ left: 100, top: 200, right: 140, bottom: 214 }, size, view, 'over')).toEqual({ x: 90, y: 196 });
  });
});
