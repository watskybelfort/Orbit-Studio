/** Un solo beat para toda la página: quién lo pide, qué pasa si se arrepiente y qué pasa si el motor no llega. */

import { describe, expect, it } from 'vitest';
import type { Beat } from '../src/estudio/beat';
import type { Estudio } from '../src/estudio/estudio';
import { crearSesion } from '../src/islas/sesion';

/** Una sesión con un estudio de mentira: `tocar` contesta lo que se le diga. */
function nueva(tocar: () => Promise<boolean> = () => Promise.resolve(true)) {
  const cuenta = { traidos: 0, paradas: 0, vacia: false };
  const sesion = crearSesion((vacia) => {
    cuenta.traidos++;
    cuenta.vacia = vacia;
    return Promise.resolve({ tocar, parar: () => void cuenta.paradas++ } as unknown as Estudio);
  });
  const pasos: string[] = [];
  sesion.alCambiar((e) => pasos.push(e));
  return { sesion, pasos, cuenta };
}

describe('la sesión', () => {
  it('se abre en el momento y suena cuando llega el motor; hay un solo estudio', async () => {
    const { sesion, pasos, cuenta } = nueva();
    void sesion.preparar();
    const p = sesion.tocar();
    expect(pasos).toEqual(['abriendo']);
    await Promise.all([p, sesion.tocar(), sesion.preparar()]);
    expect(pasos).toEqual(['abriendo', 'sonando']);
    expect(cuenta.traidos).toBe(1);
  });

  it('si se para mientras llega el motor, se queda parada', async () => {
    // El estudio de verdad contesta `false` a un play que se quedó viejo.
    const { sesion, pasos } = nueva(() => Promise.resolve(false));
    const p = sesion.tocar();
    sesion.parar();
    await p;
    expect(pasos).toEqual(['abriendo', 'parado']);
    expect(sesion.estado).toBe('parado');
  });

  it('si este navegador no puede con el motor, vuelve a parado y lo dice', async () => {
    const { sesion, pasos } = nueva(() => Promise.reject(new Error('sin AudioWorklet')));
    await expect(sesion.tocar()).rejects.toThrow('sin AudioWorklet');
    expect(pasos).toEqual(['abriendo', 'parado']);
  });

  it('si la red falla, el siguiente intento lo vuelve a pedir', async () => {
    let intentos = 0;
    const sesion = crearSesion(() => (++intentos === 1 ? Promise.reject(new Error('sin red')) : Promise.resolve({ tocar: () => Promise.resolve(true) } as unknown as Estudio)));
    await expect(sesion.tocar()).rejects.toThrow('sin red');
    await sesion.tocar();
    expect(sesion.estado).toBe('sonando');
    expect(intentos).toBe(2);
  });

  it('sonando, otro beat se cambia sin volver a encender; encendiéndose, manda el último que se pidió', async () => {
    const pedidos: (string | undefined)[] = [];
    const cambios: string[] = [];
    const soltar: ((suena: boolean) => void)[] = [];
    const estudio = {
      tocar: (b?: Beat) => { pedidos.push(b?.nombre); return new Promise<boolean>((listo) => soltar.push(listo)); },
      cambiar: (b: Beat) => { cambios.push(b.nombre); return Promise.resolve(); },
    };
    const sesion = crearSesion(() => Promise.resolve(estudio as unknown as Estudio));
    const techno = { nombre: 'Techno' } as Beat;
    const rave = { nombre: 'Rave' } as Beat;
    const uno = sesion.tocar(techno);
    const dos = sesion.tocar(rave);
    await sesion.tocar();
    await Promise.resolve();
    expect(pedidos).toEqual(['Techno', 'Rave']);
    // El estudio contesta `false` al que se quedó viejo.
    soltar[0]!(false);
    await uno;
    expect(sesion.estado).toBe('abriendo');
    soltar[1]!(true);
    await dos;
    expect(sesion.estado).toBe('sonando');
    await sesion.tocar(techno);
    expect(cambios).toEqual(['Techno']);
    expect(pedidos).toHaveLength(2);
  });

  it('la página perdida pide el compás vacío, y pedirlo tarde no pasa callado', async () => {
    const { sesion, cuenta } = nueva();
    sesion.empezarVacia();
    await sesion.tocar();
    expect(cuenta.vacia).toBe(true);
    const tarde = nueva().sesion;
    void tarde.preparar();
    expect(() => tarde.empezarVacia()).toThrow(/de camino/);
  });

  it('quien pulsa antes de que llegue el beat de un enlace, lo espera; si no llega, suena el de la portada', async () => {
    for (const llega of [true, false]) {
      const pasos: string[] = [];
      const sesion = crearSesion(() => Promise.resolve({
        tocar: () => { pasos.push('toca'); return Promise.resolve(true); },
        cambiar: (b: Beat) => { pasos.push(b.nombre); return Promise.resolve(); },
      } as unknown as Estudio));
      let soltar!: () => void;
      sesion.empezarCon(new Promise((si, no) => { soltar = () => (llega ? si({ nombre: 'Techno' } as Beat) : no(new Error('roto'))); }));
      const p = sesion.tocar();
      await new Promise((r) => setTimeout(r));
      expect(pasos).toEqual([]);
      soltar();
      await p;
      expect(pasos).toEqual(llega ? ['Techno', 'toca'] : ['toca']);
    }
  });
});
