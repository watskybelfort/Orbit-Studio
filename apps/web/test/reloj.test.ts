import { describe, expect, it } from 'vitest';
import { Reloj } from '../src/estudio/reloj';

const BPM = 140;
const beats = (ms: number) => (ms / 60000) * BPM;
/** La diferencia entre dos posiciones de un compás de 4, por el camino corto. */
const corta = (d: number) => ((((d + 2) % 4) + 4) % 4) - 2;

describe('reloj: el cabezal entre un aviso del motor y el siguiente', () => {
  it('parado, está en el primer paso', () => {
    const r = new Reloj();
    expect(r.leer(1234)).toBe(0);
    r.aviso(2, 0, BPM, 4);
    r.parar();
    expect(r.leer(1234)).toBe(0);
  });

  it('entre avisos avanza con el tempo y da la vuelta al compás', () => {
    const r = new Reloj();
    r.aviso(3.9, 1000, BPM, 4);
    expect(r.leer(1000)).toBeCloseTo(3.9);
    expect(r.leer(1046)).toBeCloseTo((3.9 + beats(46)) % 4);
  });

  it('con avisos que llegan a destiempo no retrocede ni se queda atrás', () => {
    const r = new Reloj();
    // El motor cuenta exacto; el mensaje llega entre 0 y 9 ms tarde.
    const tarde = [0, 7, 2, 9, 1, 5, 0, 8, 3, 6];
    const llega = (k: number) => k * 46 + tarde[k % tarde.length]!;
    let peor = 0;
    let atras = 0;
    let anterior = 0;
    for (let k = 0; k < 200; k++) {
      r.aviso(beats(k * 46) % 4, llega(k), BPM, 4);
      for (let ahora = llega(k); ahora < llega(k + 1); ahora += 4) {
        const leido = r.leer(ahora);
        // Los primeros avisos centran el reloj; se juzga desde ahí.
        if (k > 20) {
          atras = Math.min(atras, corta(leido - anterior));
          peor = Math.max(peor, Math.abs(corta(leido - beats(ahora))));
        }
        anterior = leido;
      }
    }
    // Un milisegundo atrás no se ve: son 0,2 grados de aro.
    expect(atras).toBeGreaterThan(-beats(1));
    // El error es el del propio retraso del mensaje, menos de un fotograma a 60 Hz.
    expect(peor).toBeLessThan(beats(9));
  });

  it('un beat de cuatro compases da la vuelta al cuarto, no al primero', () => {
    const r = new Reloj();
    r.aviso(3.9, 0, BPM, 16);
    expect(r.leer(100)).toBeCloseTo(3.9 + beats(100));
    r.aviso(15.9, 46, BPM, 16);
    expect(r.leer(146)).toBeCloseTo(15.9 + beats(100) - 16);
  });

  it('un salto de verdad se toma tal cual', () => {
    const r = new Reloj();
    r.aviso(0.1, 0, BPM, 4);
    r.aviso(2.5, 46, BPM, 4);
    expect(r.leer(46)).toBeCloseTo(2.5);
  });
});
