/** Un solo beat para toda la página: quién lo pide, qué pasa si se arrepiente y qué pasa si el motor no llega. */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const falso = vi.hoisted(() => ({ creados: 0, arranca: () => Promise.resolve(true), parado: 0 }));
vi.mock('../src/estudio/estudio', () => ({
  crearEstudio: () => {
    falso.creados++;
    return { tocar: () => falso.arranca(), parar: () => falso.parado++ };
  },
}));

async function nueva() {
  vi.resetModules();
  const { sesion } = await import('../src/islas/sesion');
  const pasos: string[] = [];
  sesion.alCambiar((e) => pasos.push(e));
  return { sesion, pasos };
}

beforeEach(() => {
  Object.assign(falso, { creados: 0, parado: 0, arranca: () => Promise.resolve(true) });
});

describe('la sesión', () => {
  it('se abre en el momento y suena cuando llega el motor; hay un solo estudio', async () => {
    const { sesion, pasos } = await nueva();
    void sesion.preparar();
    const p = sesion.tocar();
    expect(pasos).toEqual(['abriendo']);
    await Promise.all([p, sesion.tocar(), sesion.preparar()]);
    expect(pasos).toEqual(['abriendo', 'sonando']);
    expect(falso.creados).toBe(1);
  });

  it('si se para mientras llega el motor, se queda parada', async () => {
    const { sesion, pasos } = await nueva();
    // El estudio de verdad contesta `false` a un play que se quedó viejo.
    falso.arranca = () => Promise.resolve(false);
    const p = sesion.tocar();
    sesion.parar();
    await p;
    expect(pasos).toEqual(['abriendo', 'parado']);
    expect(sesion.estado).toBe('parado');
  });

  it('si este navegador no puede con el motor, vuelve a parado y lo dice', async () => {
    const { sesion, pasos } = await nueva();
    falso.arranca = () => Promise.reject(new Error('sin AudioWorklet'));
    await expect(sesion.tocar()).rejects.toThrow('sin AudioWorklet');
    expect(pasos).toEqual(['abriendo', 'parado']);
  });
});
