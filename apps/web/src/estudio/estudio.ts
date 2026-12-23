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

import { createProjectFromTemplate, newId, ProjectStore } from '@orbit/core';
import { AudioEngine } from '@orbit/engine';
import worklet from '../../../../packages/engine/src/worklet/kernel.worklet?worker&url';
import { comandoDeGolpe } from '../anillo/compas';
import type { Hueco } from '../anillo/geometria';
import { Reloj } from './reloj';

/** Con qué volumen entra: -12 dB. Bajo a propósito: nadie sabe cómo tiene puestos los altavoces quien visita. */
const VOLUMEN_INICIAL = 0.25;

/**
 * Las cinco ondas del emblema, cuando suena: una banda cada una, con la más
 * grave en el centro, que es la más alta. De qué frecuencia a cuál (Hz), y entre
 * qué niveles se mueve en este beat (dB, medidos): así las cinco bailan.
 */
const BANDAS = [
  [1100, 4200, -60, -35],
  [90, 280, -40, -25],
  [30, 90, -36, -16],
  [280, 1100, -48, -31],
  [4200, 14000, -52, -34],
] as const;

/** A 140 BPM, en segundos: lo que tarda en entrar y en irse. */
const SEMICORCHEA = 60 / 140 / 4;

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
  /** Pone o quita un golpe del compás, con el mismo comando que la app. */
  golpe(hueco: Hueco, poner: boolean): void;
  /** Cuánto suena cada banda, de 0 a 1, antes del volumen. Escribe en `en`. */
  bandas(en: Float32Array): void;
}

/** Con `vacio`, el mismo kit y el mismo tempo pero sin una nota: se llena a mano. */
export function crearEstudio(vacio = false): Estudio {
  const store = new ProjectStore(createProjectFromTemplate('trap'));
  if (vacio) {
    const patternId = store.project.patternOrder[0]!;
    for (const [channelId, notas] of Object.entries(store.project.patterns[patternId]!.notes)) {
      if (notas.length) store.dispatch({ type: 'removeNotes', patternId, channelId, noteIds: notas.map((n) => n.id) });
    }
  }
  const engine = new AudioEngine();
  const reloj = new Reloj();
  let salida: GainNode | null = null;
  let oido: AnalyserNode | null = null;
  let espectro = new Float32Array(0);
  let volumen = VOLUMEN_INICIAL;
  let sonando = false;
  /** Cuenta los play y los stop: el último que se pidió es el que vale. */
  let turno = 0;

  engine.output = (ctx) => {
    salida = ctx.createGain();
    salida.gain.value = 0;
    salida.connect(ctx.destination);
    oido = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0.5 });
    oido.connect(salida);
    espectro = new Float32Array(oido.frequencyBinCount);
    return oido;
  };
  // El kernel son dos tercios de la descarga: que venga ya, para que el primer clic no lo espere.
  void fetch(worklet).catch(() => undefined);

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

    golpe(hueco, poner) {
      const comando = comandoDeGolpe(store.project, hueco, poner, newId);
      if (comando) store.dispatch(comando);
    },

    bandas(en) {
      if (!oido) return void en.fill(0);
      oido.getFloatFrequencyData(espectro);
      const porHz = oido.fftSize / oido.context.sampleRate;
      BANDAS.forEach(([de, a, suelo, techo], i) => {
        let pico = -Infinity;
        for (let j = Math.max(1, Math.round(de * porHz)); j < a * porHz; j++) pico = Math.max(pico, espectro[j]!);
        en[i] = Math.max(0, Math.min(1, (pico - suelo) / (techo - suelo)));
      });
    },
  };
}
