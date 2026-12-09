import { describe, expect, it } from 'vitest';
import { voicedEndFrames, voicedOnsetFrame } from '../src/state/take-trim';

const RATE = 8000;

function sine(seconds: number, amp = 0.5, freq = 220): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / RATE);
  return out;
}

function noise(seconds: number, db: number): Float32Array {
  const amp = Math.pow(10, db / 20) * Math.SQRT2;
  const out = new Float32Array(Math.round(seconds * RATE));
  let seed = 7;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 16807) % 2147483647;
    out[i] = amp * ((seed / 2147483647) * 2 - 1) * 0.9;
  }
  return out;
}

function join(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe('voicedEndFrames: la cola de silencio hasta Stop no es toma', () => {
  it('2 s de voz y 3 s de ceros: acaba en 2 s más el release (200 ms)', () => {
    const take = join(sine(2), new Float32Array(3 * RATE));
    const end = voicedEndFrames(take, take, RATE);
    expect(end / RATE).toBeCloseTo(2.2, 2);
  });

  it('el ruido de fondo a -60 dB cuenta como silencio', () => {
    const take = join(sine(1), noise(2, -60));
    expect(voicedEndFrames(take, take, RATE) / RATE).toBeCloseTo(1.2, 2);
  });

  it('una toma muda entera no se recorta a 0: se queda intacta', () => {
    const take = noise(3, -70);
    expect(voicedEndFrames(take, take, RATE)).toBe(take.length);
    expect(voicedEndFrames(new Float32Array(0), new Float32Array(0), RATE)).toBe(0);
  });

  it('una cola más corta que el hold no merece recorte', () => {
    const take = join(sine(1), new Float32Array(0.1 * RATE));
    expect(voicedEndFrames(take, take, RATE)).toBe(take.length);
  });

  it('estéreo con un solo canal activo: se detecta por el canal que suena', () => {
    const left = join(sine(1.5), new Float32Array(2 * RATE));
    const right = new Float32Array(left.length);
    expect(voicedEndFrames(left, right, RATE) / RATE).toBeCloseTo(1.7, 2);
    expect(voicedEndFrames(right, left, RATE) / RATE).toBeCloseTo(1.7, 2);
  });
});

describe('voicedOnsetFrame: la anacrusa cantada en el pre-roll', () => {
  it('silencio y luego voz que llega al downbeat: el inicio de esa voz', () => {
    // Ventana de 0.5 s: silencio 0.25 s, voz 0.25 s hasta el target.
    const take = join(new Float32Array(0.25 * RATE), sine(0.25), sine(1));
    const onset = voicedOnsetFrame(take, take, RATE, 0, 0.5 * RATE);
    expect(onset! / RATE).toBeCloseTo(0.25, 2);
  });

  it('silencio justo antes del downbeat: no hay anacrusa', () => {
    const take = join(sine(0.2), new Float32Array(0.3 * RATE), sine(1));
    expect(voicedOnsetFrame(take, take, RATE, 0, 0.5 * RATE)).toBeNull();
  });

  it('voz (o el beat sangrando) en toda la ventana: no es un ataque', () => {
    const take = sine(2);
    expect(voicedOnsetFrame(take, take, RATE, 0.5 * RATE, RATE)).toBeNull();
  });

  it('un hueco corto entre consonantes no corta la anacrusa («y-yo»)', () => {
    const take = join(new Float32Array(0.2 * RATE), sine(0.1), new Float32Array(0.03 * RATE), sine(0.17), sine(1));
    const onset = voicedOnsetFrame(take, take, RATE, 0, 0.5 * RATE);
    expect(onset! / RATE).toBeCloseTo(0.2, 2);
  });
});
