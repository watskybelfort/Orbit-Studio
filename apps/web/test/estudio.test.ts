/** Cambiar de beat con la música sonando: cuándo entra, qué se ve mientras y que el corte no se oiga. */

import { createProjectFromTemplate, ProjectStore } from '@orbit/core';
import { type AudioEngine, compileProject, KernelCore, type MeterFrame } from '@orbit/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { partesDe } from '../src/anillo/compas';
import { type Beat, beatDePortada, mesaComun } from '../src/estudio/beat';
import { crearEstudio } from '../src/estudio/estudio';

/** Otro beat: la plantilla de reggaetón de la app, a su tempo. */
function otro(plantilla = 'reggaeton'): Beat {
  const proyecto = mesaComun(createProjectFromTemplate(plantilla));
  const patternId = proyecto.patternOrder[0]!;
  return { nombre: plantilla, proyecto, modo: { mode: 'pattern', patternId }, largo: proyecto.patterns[patternId]!.length, partes: partesDe(proyecto), muestras: [] };
}

describe('el beat que espera su compás', () => {
  /** Lo que tarda en oírse lo que el motor ya ha hecho. */
  const RETRASO = 0.05;

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Un motor de mentira que apunta lo que se le manda. */
  function montar() {
    const hecho: string[] = [];
    const engine = {
      audioContext: null, playMode: null, onMeters: null as null | ((c: MeterFrame) => void),
      init: () => Promise.resolve(), play: () => hecho.push('play'), stop: () => hecho.push('stop'),
      syncProject: (p: Beat['proyecto']) => hecho.push(`sync ${p.tempo}`), queueSnapshot: (p: Beat['proyecto']) => hecho.push(`cola ${p.tempo}`),
      setLoop: (de: number, a: number) => hecho.push(`bucle ${de}-${a}`),
      outputLatencySeconds: () => RETRASO, mixLatencySeconds: () => 0,
    };
    const estudio = crearEstudio(false, engine as unknown as AudioEngine);
    const suena = (beat: number) => engine.onMeters!({ playing: true, positionBeats: beat } as MeterFrame);
    return { hecho, estudio, suena };
  }

  it('entra al cerrar el compás, y no se ve hasta que se oye', async () => {
    const { hecho, estudio, suena } = montar();
    await estudio.tocar();
    suena(1.5);
    hecho.length = 0;
    const nuevo = otro();
    await estudio.cambiar(nuevo);
    expect(hecho).toEqual(['bucle 0-4', `cola ${nuevo.proyecto.tempo}`]);
    expect(estudio.beat.nombre).toBe('Trap');
    // El motor ya ha dado la vuelta; en el altavoz todavía suena el de antes.
    suena(3.98);
    suena(0.02);
    expect(estudio.store.project.tempo).toBe(140);
    vi.advanceTimersByTime(RETRASO * 1000);
    expect(estudio.beat).toBe(nuevo);
    expect(estudio.store.project).toBe(nuevo.proyecto);
    expect(estudio.reloj.leer(performance.now())).toBeLessThan(0.05);
    // Ya lo tiene el motor: mandárselo otra vez lo volvería a compilar para nada.
    expect(hecho).toHaveLength(2);
  });

  it('con el compás a punto de acabar, espera al siguiente', async () => {
    const { hecho, estudio, suena } = montar();
    await estudio.tocar();
    suena(3.9);
    hecho.length = 0;
    await estudio.cambiar(otro());
    expect(hecho).toEqual([]);
    // La vuelta del beat que suena no es la entrada del nuevo.
    vi.advanceTimersByTime(60);
    suena(0.05);
    vi.advanceTimersByTime(100);
    expect(estudio.beat.nombre).toBe('Trap');
    vi.advanceTimersByTime(100);
    expect(hecho[0]).toBe('bucle 0-4');
  });

  it('tocar un golpe mientras espera no le quita el sitio', async () => {
    const { hecho, estudio, suena } = montar();
    await estudio.tocar();
    suena(1);
    await estudio.cambiar(otro());
    hecho.length = 0;
    estudio.golpe({ carril: 0, paso: 3 }, true);
    expect(hecho.map((h) => h.split(' ')[0])).toEqual(['sync', 'bucle', 'cola']);
  });

  it('el último que se pide es el que entra, y al parar ya es el de la página', async () => {
    const { hecho, estudio, suena } = montar();
    await estudio.tocar();
    suena(1);
    await Promise.all([estudio.cambiar(otro()), estudio.cambiar(otro('boombap'))]);
    expect(hecho.filter((h) => h.startsWith('cola'))).toHaveLength(1);
    estudio.parar();
    expect(estudio.beat.nombre).toBe('boombap');
  });

  it('parado, se queda puesto y se toca desde el principio', async () => {
    const { hecho, estudio } = montar();
    await estudio.cambiar(otro());
    expect(hecho).toEqual([]);
    await estudio.tocar();
    expect(hecho).toEqual([`sync ${otro().proyecto.tempo}`, 'bucle 0-0', 'play']);
  });
});

describe('el corte', () => {
  it('nada más del proyecto nombra las pistas por el id que se les cambia', () => {
    for (const plantilla of ['trap', 'reggaeton', 'boombap']) {
      const proyecto = createProjectFromTemplate(plantilla);
      const ids = proyecto.mixer.map((t) => t.id);
      const texto = JSON.stringify(mesaComun(proyecto));
      expect(ids.filter((id) => texto.includes(id))).toEqual([]);
    }
  });

  it('el motor cambia en la muestra justa, sin un escalón en la onda', () => {
    const hz = 48000;
    const { proyecto, modo } = beatDePortada();
    const mudo = new ProjectStore(otro().proyecto);
    const [patternId] = mudo.project.patternOrder;
    for (const [channelId, notas] of Object.entries(mudo.project.patterns[patternId!]!.notes)) mudo.dispatch({ type: 'removeNotes', patternId: patternId!, channelId, noteIds: notas.map((n) => n.id) });

    /** Dos compases y medio de la portada. Con `cambia`, al cerrar el segundo entra un beat sin notas: solo se oye el corte. */
    const tocar = (cambia: boolean) => {
      const k = new KernelCore(hz);
      k.handleMessage({ type: 'snapshot', project: compileProject(proyecto, modo) });
      k.handleMessage({ type: 'play', fromBeat: 0 });
      const bloques = Math.ceil((10 * 60 * hz) / proyecto.tempo / 128);
      const [l, r] = [new Float32Array(bloques * 128), new Float32Array(bloques * 128)];
      for (let i = 0; i < bloques; i++) {
        if (cambia && i === Math.floor(bloques * 0.55)) {
          k.handleMessage({ type: 'setLoop', start: 0, end: 4, enabled: true });
          k.handleMessage({ type: 'queueSnapshot', project: compileProject(mudo.project, { mode: 'pattern', patternId: patternId! }) });
        }
        k.process(l.subarray(i * 128, (i + 1) * 128), r.subarray(i * 128, (i + 1) * 128), 128);
      }
      return l;
    };
    const [sigue, corta] = [tocar(false), tocar(true)];
    const fin = Math.round((8 * 60 * hz) / proyecto.tempo);
    // Hasta el bloque del cierre (128 muestras, 2,7 ms), ni una distinta. Desde ahí, otro beat.
    const primera = sigue.findIndex((v, i) => v !== corta[i]);
    expect(primera).toBeGreaterThan(fin - 128);
    expect(primera).toBeLessThan(fin + 128);
    // Un clic es un salto que la onda no traía: la segunda diferencia en el corte no supera la que ya hacía la música.
    const salto = (de: number, a: number) => {
      let peor = 0;
      for (let i = de; i < a; i++) peor = Math.max(peor, Math.abs(corta[i]! - 2 * corta[i - 1]! + corta[i - 2]!));
      return peor;
    };
    expect(salto(primera, fin + 300)).toBeLessThanOrEqual(salto(primera - 400, primera));
  });
});
