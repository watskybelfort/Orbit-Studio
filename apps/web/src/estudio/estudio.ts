/**
 * El estudio de la página: UN proyecto, UN motor y UN reloj.
 *
 * Todo lo que suena en la web sale de aquí, así que nunca hay dos cosas sonando
 * a la vez, y el beat que se enciende arriba es el mismo que se canta, se edita y
 * se descarga más abajo. Las secciones no tocan el motor: mandan comandos al
 * `store` y leen el reloj, la misma regla que la app.
 *
 * Se carga cuando alguien va a tocar, no antes (`islas/`).
 */

import { createProjectFromTemplate, ProjectStore } from '@orbit/core';
import { AudioEngine } from '@orbit/engine';
import { Reloj } from './reloj';

/** Con qué volumen entra. Bajo a propósito: nadie sabe cómo tiene puestos los altavoces quien visita. */
const VOLUMEN_INICIAL = 10 ** (-12 / 20);

/** Figuras del beat de portada, en segundos: a 140 BPM, una semicorchea y una corchea. */
const SEMICORCHEA = 60 / 140 / 4;
const CORCHEA = SEMICORCHEA * 2;

/** Lo que tarda en callar la cola de la reverb tras parar. Hasta entonces el motor sigue, en silencio. */
const COLA_MS = 2500;

export interface Estudio {
  readonly store: ProjectStore;
  readonly engine: AudioEngine;
  readonly reloj: Reloj;
  /** Hay que llamarlo dentro de un clic o una tecla: el navegador no deja sonar sin un gesto. */
  tocar(): Promise<boolean>;
  parar(fundido?: number): void;
  /** Ganancia lineal, de 0 a 1. */
  volumen(ganancia: number): void;
}

export function crearEstudio(): Estudio {
  const store = new ProjectStore(createProjectFromTemplate('trap'));
  const engine = new AudioEngine();
  const reloj = new Reloj();
  let salida: GainNode | null = null;
  let volumen = VOLUMEN_INICIAL;
  let sonando = false;
  /** Cuenta los play y los stop: el último que se pidió es el que vale. */
  let turno = 0;

  engine.output = (ctx) => {
    salida = ctx.createGain();
    salida.gain.value = 0;
    salida.connect(ctx.destination);
    return salida;
  };

  /** Lleva la salida a `meta` en `segundos`, desde donde esté. */
  function fundir(meta: number, segundos: number): void {
    const ctx = engine.audioContext;
    if (!salida || !ctx) return;
    salida.gain.cancelAndHoldAtTime?.(ctx.currentTime);
    salida.gain.setValueAtTime(salida.gain.value, ctx.currentTime);
    salida.gain.linearRampToValueAtTime(meta, ctx.currentTime + segundos);
  }

  store.subscribe(() => engine.syncProject(store.project));

  engine.onMeters = (cuadro) => {
    if (!sonando || !cuadro.playing) return;
    // Se dibuja lo que se OYE: el motor va por delante lo que tarda la mezcla y el aparato en sonar.
    const bpm = store.project.tempo;
    const retraso = ((engine.outputLatencySeconds() ?? 0) + engine.mixLatencySeconds()) * (bpm / 60);
    if (cuadro.positionBeats >= retraso) reloj.aviso(cuadro.positionBeats - retraso, performance.now(), bpm, 4);
  };

  return {
    store,
    engine,
    reloj,

    async tocar() {
      const mio = ++turno;
      await engine.init();
      if (mio !== turno) return false;
      engine.playMode = { mode: 'pattern', patternId: store.project.patternOrder[0]! };
      engine.syncProject(store.project);
      fundir(volumen, SEMICORCHEA);
      reloj.parar();
      sonando = true;
      engine.play(0);
      return true;
    },

    parar(fundido = SEMICORCHEA) {
      const mio = ++turno;
      if (!sonando) return;
      sonando = false;
      reloj.parar();
      fundir(0, fundido);
      setTimeout(() => {
        if (mio !== turno) return;
        engine.stop();
        // Sin contexto en marcha no se gasta procesador ni batería.
        setTimeout(() => { if (mio === turno) void engine.audioContext?.suspend(); }, COLA_MS);
      }, fundido * 1000);
    },

    volumen(ganancia) {
      volumen = Math.max(0, Math.min(1, ganancia));
      if (sonando) fundir(volumen, 0.03);
    },
  };
}

export { CORCHEA };
