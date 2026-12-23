/**
 * El estudio de la página: UN proyecto, UN motor y UN reloj.
 *
 * Todo lo que suena en la web sale de aquí, así que nunca hay dos cosas sonando
 * a la vez, y el beat que se enciende arriba es el mismo que se canta, se edita y
 * se descarga más abajo. Las secciones no tocan el motor: mandan comandos al
 * `store` y leen el reloj, la misma regla que la app.
 *
 * Otro beat no corta al que suena: espera al compás siguiente. Y no entra en el
 * `store` hasta que se oye, así que lo que se ve es siempre lo que suena.
 *
 * Se carga cuando alguien va a tocar, no antes (`islas/`).
 */

import { type Command, newId, ProjectStore } from '@orbit/core';
import { AudioEngine, type MeterFrame, type ToKernel } from '@orbit/engine';
import worklet from '../../../../packages/engine/src/worklet/kernel.worklet?worker&url';
import { COMPAS, comandoDeGolpe } from '../anillo/compas';
import type { Hueco } from '../anillo/geometria';
import { type Beat, beatDePortada, type Muestra } from './beat';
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

/** Con menos que esto hasta el final del compás, un beat nuevo espera al siguiente: el aviso podría llegar tarde al motor. */
const JUSTO_MS = 120;

export interface Estudio {
  readonly store: ProjectStore;
  readonly engine: AudioEngine;
  readonly reloj: Reloj;
  /** El beat que se oye, o el que sonará al pulsar. */
  readonly beat: Beat;
  /** Lo que se añade a cada beat que llega: la pista de voz, mientras el micro está abierto. */
  vestir: ((beat: Beat) => Beat) | null;
  /** Quien quiera leer los medidores del motor. Llegan cada 46 ms, también con el beat parado. */
  readonly medidores: Set<(cuadro: MeterFrame, ahora: number) => void>;
  /** Hay que llamarlo dentro de un clic o una tecla: el navegador no deja sonar sin un gesto. `false` si se pidió otra cosa mientras llegaba. */
  tocar(beat?: Beat): Promise<boolean>;
  /** Sonando, entra al cerrar el compás. Rechaza, y sigue el que había, si no llegan sus sonidos. */
  cambiar(beat: Beat): Promise<void>;
  parar(fundido?: number): void;
  /** Ganancia lineal, de 0 a 1. */
  volumen(ganancia: number): void;
  /** Pone o quita un golpe del compás, con el mismo comando que la app. */
  golpe(hueco: Hueco, poner: boolean): void;
  /** Una perilla mientras se arrastra: el comando, al proyecto; al motor, solo su valor, sin recompilarlo entero. */
  perilla(comando: Command, valores: readonly ToKernel[]): void;
  /** Cuánto suena cada banda, de 0 a 1, antes del volumen. Escribe en `en`. */
  bandas(en: Float32Array): void;
}

/** Con `vacio`, sin una nota: la página perdida se llena a mano. */
export function crearEstudio(vacio = false, engine = new AudioEngine()): Estudio {
  let beat = beatDePortada(vacio);
  const store = new ProjectStore(beat.proyecto);
  const reloj = new Reloj();
  let salida: GainNode | null = null;
  let oido: AnalyserNode | null = null;
  let espectro = new Float32Array(0);
  let volumen = VOLUMEN_INICIAL;
  let sonando = false;
  /** Cuenta los play y los stop: el último que se pidió es el que vale. */
  let turno = 0;
  /** Lo mismo con los beats: si llegan antes los sonidos de uno que ya no se quiere, no entra. */
  let pedido = 0;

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

  /* ── El beat que espera su compás ──────────────────────────────────────── */

  let proximo: Beat | null = null;
  /** El motor ya lo toca. Se espera lo que tarda la mezcla en llegar al altavoz, y entonces entra también aquí. */
  let entrando: ReturnType<typeof setTimeout> | undefined;
  let espera: ReturnType<typeof setTimeout> | undefined;
  /** En qué punto del beat que suena entra el que espera. Infinito, si el motor aún no lo tiene. */
  let cierra = Infinity;
  /** El motor ya sabe este cambio: porque ya suena otro beat, o porque va por su cuenta. */
  let sabido = false;
  /** Por dónde iba el motor en su último aviso, y cuándo llegó. */
  let motor = { beat: 0, ahora: 0 };
  const subidas = new Set<string>();

  const posicion = () => motor.beat + (performance.now() - motor.ahora) * (store.project.tempo / 60000);
  /** El motor ya ha cambiado de beat, y aquí todavía se ve el de antes. */
  const yaCambio = () => proximo !== null && (entrando !== undefined || posicion() >= cierra);

  store.subscribe(() => {
    if (sabido) return;
    // Un cambio en el beat que el motor acaba de dejar: ya no hay a quién mandárselo.
    if (yaCambio()) return entrar();
    engine.syncProject(store.project);
    // Un proyecto que llega de golpe le hace olvidar al motor el que tenía esperando.
    if (proximo) encolar();
  });

  /** El beat pasa a ser el de la página: su proyecto, su reloj y todo lo que se pinta de él. */
  function poner(nuevo: Beat): void {
    clearTimeout(entrando);
    clearTimeout(espera);
    entrando = undefined;
    cierra = Infinity;
    proximo = null;
    beat = nuevo;
    engine.playMode = nuevo.modo;
    sabido = true;
    store.replaceProject(nuevo.proyecto);
    sabido = false;
  }

  /** El que esperaba ya se oye, desde el instante `cuando`. */
  function entrar(cuando = performance.now()): void {
    const nuevo = proximo!;
    poner(nuevo);
    reloj.parar();
    reloj.aviso(0, cuando, nuevo.proyecto.tempo, nuevo.largo);
  }

  /** Cierra el bucle en el compás que suena: justo ahí el motor cambia de beat, sin perder una muestra. */
  function encolar(): void {
    clearTimeout(espera);
    if (!proximo) return;
    const va = posicion();
    const fin = (Math.floor(va / COMPAS) + 1) * COMPAS;
    if (((fin - va) * 60000) / store.project.tempo < JUSTO_MS) {
      espera = setTimeout(encolar, JUSTO_MS * 1.5);
      return;
    }
    cierra = fin;
    engine.setLoop(fin - COMPAS, fin, true);
    engine.queueSnapshot(proximo.proyecto, proximo.modo);
  }

  /** Los sonidos que el motor aún no tiene. */
  async function subir(muestras: readonly Muestra[]): Promise<void> {
    await Promise.all(muestras.filter((m) => !subidas.has(m.id)).map(async ({ id, url }) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`No llega ${url}: ${r.status}`);
      await engine.loadSample(id, await r.arrayBuffer());
      subidas.add(id);
    }));
  }

  const medidores: Estudio['medidores'] = new Set();

  engine.onMeters = (cuadro) => {
    const ahora = performance.now();
    for (const m of medidores) m(cuadro, ahora);
    if (!sonando || !cuadro.playing) return;
    const va = cuadro.positionBeats;
    const salta = va < motor.beat;
    motor = { beat: va, ahora };
    // Se dibuja lo que se OYE: el motor va por delante lo que tarda la mezcla y el aparato en sonar.
    const segundos = (engine.outputLatencySeconds() ?? 0) + engine.mixLatencySeconds();
    // Solo si ya está encolado: el que aún espera su sitio ve pasar la vuelta del que suena.
    if (proximo && salta && cierra < Infinity && !entrando) {
      const falta = Math.max(0, segundos * 1000 - (va * 60000) / proximo.proyecto.tempo);
      entrando = setTimeout(entrar, falta, ahora + falta);
    }
    if (entrando) return;
    const bpm = store.project.tempo;
    const retraso = segundos * (bpm / 60);
    if (va >= retraso) reloj.aviso(va - retraso, ahora, bpm, beat.largo);
  };

  const vestido = (b: Beat) => estudio.vestir?.(b) ?? b;

  const estudio: Estudio = {
    store,
    engine,
    reloj,
    medidores,
    vestir: null,
    get beat() {
      return beat;
    },

    async tocar(otro) {
      const mio = ++turno;
      if (otro) pedido++;
      await engine.init();
      if (otro) await subir(otro.muestras);
      if (mio !== turno) return false;
      if (otro) poner(vestido(otro));
      engine.playMode = beat.modo;
      engine.syncProject(store.project);
      // Sin la región que dejó el último cambio de beat, si la hubo.
      engine.setLoop(0, 0, true);
      fundir(volumen, SEMICORCHEA);
      reloj.parar();
      motor = { beat: 0, ahora: performance.now() };
      sonando = true;
      engine.play(0);
      return true;
    },

    async cambiar(otro) {
      const mio = ++pedido;
      await subir(otro.muestras);
      if (mio !== pedido) return;
      if (!sonando) return poner(vestido(otro));
      if (yaCambio()) entrar();
      proximo = vestido(otro);
      encolar();
    },

    parar(fundido = SEMICORCHEA) {
      const mio = ++turno;
      if (!sonando) return;
      sonando = false;
      reloj.parar();
      fundir(0, fundido);
      // El que esperaba su compás es ya el de la página: es el que sonará al volver a pulsar.
      if (proximo) poner(proximo);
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

    golpe(hueco, ponerlo) {
      // El que ya está sonando en el motor es el que se edita.
      if (yaCambio()) entrar();
      const comando = comandoDeGolpe(store.project, beat.partes, hueco, ponerlo, newId);
      if (comando) store.dispatch(comando);
    },

    perilla(comando, valores) {
      if (yaCambio()) entrar();
      sabido = true;
      store.dispatch(comando);
      sabido = false;
      for (const v of valores) engine.send(v);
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
  return estudio;
}
