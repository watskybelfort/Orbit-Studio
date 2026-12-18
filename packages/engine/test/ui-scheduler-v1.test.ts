/**
 * 00-H6 (verificación v3.22): con la ventana minimizada, el planificador de
 * stretch se reprogramaba con `setTimeout(run, 0)` y Chromium estrangula esos
 * temporizadores a uno por segundo: calculaba ~6 ms de cada 1000. Ahora el
 * trabajo a trozos del hilo de la UI (planes de stretch e IR del Convolver)
 * se programa con un mensaje a uno mismo (`MessageChannel`), que no es un
 * temporizador y no se estrangula.
 *
 * El estrangulado en sí solo existe en un Chromium con la página oculta; aquí
 * se comprueba que el mecanismo funciona y que `engine.ts` lo usa de verdad.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { scheduleUnthrottled } from '../src/render/ui-scheduler';

describe('ui-scheduler-v1', () => {
  it('ejecuta las tareas, una por mensaje y en orden', async () => {
    const seen: number[] = [];
    await new Promise<void>((done) => {
      for (let i = 0; i < 5; i++) {
        scheduleUnthrottled(() => {
          seen.push(i);
          if (i === 4) done();
        });
      }
    });
    expect(seen).toEqual([0, 1, 2, 3, 4]);
  });

  it('una tarea puede reprogramarse a sí misma (así trabaja el planificador a trozos)', async () => {
    let n = 0;
    await new Promise<void>((done) => {
      const step = (): void => {
        if (++n === 50) done();
        else scheduleUnthrottled(step);
      };
      scheduleUnthrottled(step);
    });
    expect(n).toBe(50);
  });

  it('engine.ts programa el planificador de stretch y el de IR con él, no con setTimeout', () => {
    const src = readFileSync(new URL('../src/engine.ts', import.meta.url), 'utf8');
    const planner = /new StretchPlanner\(([\s\S]*?)\n\s{2}\);/.exec(src)?.[1] ?? '';
    expect(planner).toContain('scheduleUnthrottled');
    const ir = /new ConvolverIrBuilder\(([\s\S]*?)\n\s{2}\);/.exec(src)?.[1] ?? '';
    expect(ir).toContain('scheduleUnthrottled');
    expect(src).not.toMatch(/setTimeout\(/);
  });
});
