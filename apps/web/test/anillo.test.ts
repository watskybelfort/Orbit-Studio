/**
 * El anillo por dentro: que el compás salga del hueco del logo, que cada dedo
 * caiga en su paso y que un golpe del anillo sea una nota de verdad en Orbit.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createProjectFromTemplate, newId, ProjectStore } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import { EMBLEMA } from '../../../packages/ui/src/marca/trazos';
import { comandoDeGolpe, leerCompas, type Partes, partesDe } from '../src/anillo/compas';
import { angulo, BOMBO, CAJA, CINTA, distancia, enPunto, HATS, mover, PASOS, type Hueco } from '../src/anillo/geometria';
import { DURA, enReposo, Pintor, trazarCinta, type Escena, type Paleta } from '../src/anillo/pintar';
// @ts-expect-error -- guion .mjs sin tipos
import { contraste, leerColor } from '../../../tools/marca/color.mjs';
// @ts-expect-error -- guion .mjs sin tipos
import { leerTema } from '../../../tools/marca/tema.mjs';

const grados = (r: number) => (r * 180) / Math.PI;
const todos = [0, 1, 2].flatMap((carril) => Array.from({ length: PASOS }, (_, paso) => ({ carril, paso })));
const enHueco = ({ carril, paso }: Hueco): [number, number] => {
  const r = [BOMBO, CAJA, HATS][carril]!.r;
  return [Math.cos(angulo(paso + 0.5)) * r, Math.sin(angulo(paso + 0.5)) * r];
};

describe('la geometría', () => {
  it('el hueco del logo son los pasos 2 y 3: si alguien toca el emblema, aquí se nota', () => {
    const [sale, entra] = [...EMBLEMA.aro.matchAll(/([\d.]+) ([\d.]+)(?=A|$)/g)].map(([, x, y]) => grados(Math.atan2(Number(y) - 32, Number(x) - 32))).reverse();
    expect(Math.abs(sale! - grados(angulo(1)))).toBeLessThan(1);
    expect(Math.abs(entra! - grados(angulo(3)))).toBeLessThan(1);
    expect(Number(/A([\d.]+) /.exec(EMBLEMA.aro)![1])).toBe(BOMBO.r);
    expect(EMBLEMA.grosor).toBe(BOMBO.h);
  });

  it('cada punto del anillo cae en su hueco, y fuera no hay nada', () => {
    for (const h of todos) expect(enPunto(...enHueco(h))).toEqual(h);
    expect(enPunto(0, 0)).toBe('centro');
    expect(enPunto(8.5, 0)).toBe('centro');
    expect(enPunto(10.5, 0)).toBeNull();
    expect(enPunto(24, 24)).toBeNull();
    // Justo antes de las doce es el último paso; justo después, el primero.
    expect(enPunto(-0.1, -26)).toEqual({ carril: 0, paso: 15 });
    expect(enPunto(0.1, -26)).toEqual({ carril: 0, paso: 0 });
  });

  it('la grieta empieza en el hueco y corre por los dos lados a la vez', () => {
    const orden = Array.from({ length: PASOS }, (_, s) => distancia(s));
    expect([orden[1], orden[2]]).toEqual([0, 0]);
    for (let n = 3; n < 10; n++) expect(orden[n]).toBe(orden[(19 - n) % PASOS]);
    expect(Math.max(...orden)).toBe(7);
  });

  it('las flechas dan la vuelta al compás y no se salen de los carriles', () => {
    expect(mover({ carril: 1, paso: 15 }, 'ArrowRight')).toEqual({ carril: 1, paso: 0 });
    expect(mover({ carril: 1, paso: 0 }, 'ArrowLeft')).toEqual({ carril: 1, paso: 15 });
    expect(mover({ carril: 0, paso: 4 }, 'ArrowUp')).toEqual({ carril: 0, paso: 4 });
    expect(mover({ carril: 2, paso: 4 }, 'ArrowDown')).toEqual({ carril: 2, paso: 4 });
    expect(mover({ carril: 2, paso: 4 }, 'End')).toEqual({ carril: 2, paso: 15 });
    expect(mover({ carril: 2, paso: 4 }, 'a')).toBeNull();
  });
});

describe('el compás', () => {
  const dibujo = (store: ProjectStore) => leerCompas(store.project).golpes.map((f) => f.map((v) => (v ? 'x' : '.')).join(''));

  it('es la plantilla «Trap» de la app, tal cual', () => {
    const store = new ProjectStore(createProjectFromTemplate('trap'));
    expect(dibujo(store)).toEqual(['x.....x...x.....', '....x.......x...', 'xxxxxxxxxxxxxxxx']);
    expect(leerCompas(store.project).bajo.map((n) => [n.de, n.a, n.liga])).toEqual([[0, 1.5, false], [1.5, 2, true], [2, 4, false]]);
  });

  it('poner y quitar un golpe son comandos de la app: se ven y se deshacen', () => {
    const store = new ProjectStore(createProjectFromTemplate('trap'));
    const tocar = (h: Hueco, si: boolean) => {
      const c = comandoDeGolpe(store.project, partesDe(store.project), h, si, newId);
      if (c) store.dispatch(c);
      return c?.type ?? null;
    };
    expect(tocar({ carril: 0, paso: 3 }, true)).toBe('addNotes');
    expect(dibujo(store)[0]).toBe('x..x..x...x.....');
    expect(tocar({ carril: 0, paso: 3 }, true)).toBeNull();
    expect(tocar({ carril: 0, paso: 3 }, false)).toBe('removeNotes');
    expect(tocar({ carril: 1, paso: 4 }, false)).toBe('removeNotes');
    expect(dibujo(store)[1]).toBe('............x...');
    store.undo();
    expect(dibujo(store)[1]).toBe('....x.......x...');
  });

  it('un beat largo enseña el compás que suena, y un golpe puesto a mano entra en todos', () => {
    const store = new ProjectStore(createProjectFromTemplate('trap'));
    const [patron] = store.project.patternOrder;
    const [bajo, canal] = store.project.channelOrder;
    const { id, name, notes } = store.project.patterns[patron!]!;
    // El mismo patrón, de dos compases: en el segundo, el bombo va una semicorchea después.
    const segundo = (c: string, mueve: number) => notes[c]!.map((n) => ({ ...n, id: newId(), start: n.start + 4 + (n.key === 36 ? mueve : 0) }));
    store.dispatch({ type: 'patchPattern', patternId: id, patch: { name, length: 8 } });
    store.dispatch({ type: 'addNotes', patternId: id, channelId: canal!, notes: segundo(canal!, 0.25) });
    store.dispatch({ type: 'addNotes', patternId: id, channelId: bajo!, notes: segundo(bajo!, 0) });
    const partes: Partes = partesDe(store.project);
    const bombo = (cual: number) => leerCompas(store.project, partes, cual).golpes[0]!.map((v) => (v ? 'x' : '.')).join('');
    expect([bombo(0), bombo(1)]).toEqual(['x.....x...x.....', '.x.....x...x....']);
    expect(leerCompas(store.project, partes, 1).bajo).toEqual(leerCompas(store.project, partes, 0).bajo);
    const tocar = (paso: number, si: boolean) => store.dispatch(comandoDeGolpe(store.project, partes, { carril: 0, paso }, si, newId)!);
    // Donde ya había uno no se pone otro encima; donde no, sí.
    tocar(0, true);
    expect([bombo(0), bombo(1)]).toEqual(['x.....x...x.....', 'xx.....x...x....']);
    tocar(0, false);
    expect([bombo(0), bombo(1)]).toEqual(['......x...x.....', '.x.....x...x....']);
  });

  it('la cinta del 808 no se sale de su banda y va siempre hacia delante', () => {
    const compas = leerCompas(createProjectFromTemplate('trap'));
    const puntos = trazarCinta(compas, 140);
    expect(puntos.filter((p) => p.nueva)).toHaveLength(2);
    puntos.forEach((p, i) => {
      const r = Math.hypot(p.x, p.y);
      expect(r).toBeGreaterThanOrEqual(CINTA.de);
      expect(r).toBeLessThanOrEqual(CINTA.a);
      // Un slide empieza donde acaba la nota anterior: ahí el tiempo se repite.
      if (i) expect(p.t).toBeGreaterThan(puntos[i - 1]!.t - 1e-6);
    });
  });
});

describe('el dibujo', () => {
  const paleta = {
    hueco: [1, 1, 1], tiempo: [2, 2, 2], carriles: [[3, 3, 3], [4, 4, 4], [5, 5, 5]], bajo: 'bajo', orbita: 'orbita', aroDe: 'a', aroA: 'b', tinta: [6, 6, 6], texto: [7, 7, 7],
  } as unknown as Paleta;

  /** Un lienzo de mentira que solo apunta de qué color es cada relleno y cada trazo. */
  function pintar(T: number): string[] {
    const hecho: string[] = [];
    const base: Record<string, unknown> = { createLinearGradient: () => ({ addColorStop: () => undefined, toString: () => 'aro' }) };
    const g = new Proxy(base, {
      get: (o, k: string) => (k in o ? o[k] : k === 'fill' ? () => hecho.push(`relleno ${String(o.fillStyle)}`) : k === 'stroke' ? () => hecho.push(`trazo ${String(o.strokeStyle)}`) : () => undefined),
      set: (o, k: string, v) => ((o[k] = v), true),
    });
    const escena: Escena = {
      T, compas: leerCompas(createProjectFromTemplate('trap')), tempo: 140, luz: [0, 1, 2].map(() => new Float32Array(PASOS)), fraccion: 0, paso: null, niveles: new Float32Array(5), latido: 0, alto: 0, encima: null, foco: null,
    };
    new Pintor(g as unknown as CanvasRenderingContext2D).pintar(640, paleta, escena);
    return hecho;
  }

  it('cerrado es el logo y nada más: el aro de una pieza, el satélite y las ondas', () => {
    expect(pintar(0)).toEqual(['relleno aro', 'relleno #060606', 'relleno #060606']);
  });

  it('abierto ya no queda aro: 16 huecos de bombo, 16 de caja, 16 marcas, la cinta y la órbita', () => {
    const hecho = pintar(DURA);
    expect(hecho).not.toContain('relleno aro');
    expect(hecho.filter((h) => h.startsWith('relleno'))).toHaveLength(16 + 16 + 2);
    expect(hecho.filter((h) => h.startsWith('trazo'))).toHaveLength(1 + 16 + 1);
  });
});

describe('los colores', () => {
  const lee = (f: string) => readFileSync(resolve(import.meta.dirname, '../src/estilo', f), 'utf8');

  it.each(['dark', 'light'])('en %s se distinguen los huecos, los golpes en reposo y la cinta', (cual) => {
    const t = leerTema([lee('tokens.css'), lee('anillo.css')], { tema: cual });
    const fondo = t.color('--bg');
    const mezcla = (a: number[], b: number[], k: number) => a.map((v, i) => v + (b[i]! - v) * k);
    // Un hueco vacío se ve sin competir; el que cae en el tiempo, un poco más.
    expect(contraste(t.color('--an-hueco'), fondo)).toBeGreaterThan(1.45);
    expect(contraste(t.color('--an-tiempo'), fondo)).toBeGreaterThan(1.85);
    // Un golpe puesto y en silencio ya cumple los 3 a 1 de un dibujo. La fuerza más floja de la plantilla es 0,45, la de los hats.
    for (const [nombre, fuerza] of [['bombo', 0.85], ['caja', 0.85], ['hats', 0.45]] as const) {
      const reposo = mezcla(leerColor(t.texto('--an-hueco')), leerColor(t.texto(`--an-${nombre}`)), enReposo(fuerza));
      expect(contraste(reposo, fondo), nombre).toBeGreaterThanOrEqual(3);
    }
    expect(contraste(t.color('--an-bajo'), fondo)).toBeGreaterThanOrEqual(3);
  });
});
