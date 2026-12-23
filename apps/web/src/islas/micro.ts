/**
 * El micro de quien visita, por la pista de voz del beat. Lo afina el motor, en
 * este equipo y en memoria: aquí no se graba nada y nada sale de la página.
 *
 * Abrir y cerrar no hace ruido: el fader de la pista está abajo cuando la voz
 * entra y cuando se va.
 */

import { COMPAS } from '../anillo/compas';
import type { Estudio } from '../estudio/estudio';
import { Nivel } from '../voz/nivel';
import { pistaDeVoz, quitarVoz } from '../estudio/beat';
import { AFINADOR, type Ajuste, comandoDeAjuste, conVoz, ponerVoz } from '../voz/pista';

export type Fallo = 'permiso' | 'falta' | 'ocupado' | 'acople' | 'motor' | 'red';

/** Lo que cuenta el navegador, dicho como lo que hay que hacer. */
export function falloDe(error: unknown): Fallo {
  switch (error instanceof DOMException ? error.name : '') {
    case 'NotAllowedError': case 'SecurityError': return 'permiso';
    case 'NotFoundError': case 'OverconstrainedError': return 'falta';
    case 'NotReadableError': case 'AbortError': return 'ocupado';
    default: return 'AudioWorkletNode' in window ? 'red' : 'motor';
  }
}

/** Tal como entra: el navegador, si se le deja, borra la música y aplana la voz. */
export const pedirMicro = () =>
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });

export const soltar = (corriente: MediaStream | null) => corriente?.getTracks().forEach((t) => t.stop());

/** La toma grabada, como si la cantara alguien: empieza en el compás siguiente, por el mismo camino que un micro. */
export async function pedirToma(estudio: Estudio, url: string, alAcabar: () => void): Promise<MediaStream> {
  const ctx = estudio.engine.audioContext!;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`No llega ${url}: ${r.status}`);
  const fuente = new AudioBufferSourceNode(ctx, { buffer: await ctx.decodeAudioData(await r.arrayBuffer()) });
  const destino = new MediaStreamAudioDestinationNode(ctx, { channelCount: 1 });
  fuente.connect(destino);
  fuente.onended = alAcabar;
  const { reloj, store } = estudio;
  const falta = COMPAS - (reloj.leer(performance.now()) % COMPAS);
  // El reloj va con lo que se oye; la toma tiene que entrar en lo que el motor está preparando.
  const adelanto = (estudio.engine.outputLatencySeconds() ?? 0) + estudio.engine.mixLatencySeconds();
  fuente.start(ctx.currentTime + Math.max(0, (falta * 60) / store.project.tempo - adelanto));
  return destino.stream;
}

/** Cada cuánto se mueve el fader al abrir y al cerrar, y en cuántos pasos. Dentro de cada paso, el motor ya hace rampa. */
const PASO_MS = 20;
const PASOS_DEL_FADER = 4;
/** Lo que tarda en morir la reverb de la voz. Hasta entonces la pista sigue puesta, callada. */
const COLA_MS = 2500;

export interface VozAbierta {
  ajustar(ajuste: Ajuste): void;
  /** Termina cuando el micro ya está suelto. */
  cerrar(): Promise<void>;
}

/** Quien quita la pista de la última voz, si aún no ha llegado su hora. */
let quitando: ReturnType<typeof setTimeout> | undefined;

/** `alCaer`: la voz se ha ido sola, porque se acoplaba o porque han desenchufado el micro. */
export function abrirVoz(estudio: Estudio, corriente: MediaStream, ajuste: Ajuste, alCaer: (fallo: Fallo) => void): VozAbierta {
  const { engine, store, medidores } = estudio;
  const pista = pistaDeVoz(store.project);
  const volumen = store.project.mixer[pista]!.volume;
  const nivel = new Nivel();
  let mandada = nivel.ganancia;
  let ultimo = performance.now();
  let fader: ReturnType<typeof setInterval> | undefined;

  const aVolumen = (v: number) => engine.send({ type: 'mixerParam', trackIndex: pista, key: 'volume', value: v });
  const escuchar = (si: boolean) => engine.setLiveInput(si, si, pista, nivel.ganancia);
  /** De un extremo al otro, y al llegar, `luego`. */
  function mover(sube: boolean, luego?: () => void): void {
    clearInterval(fader);
    let i = 0;
    fader = setInterval(() => {
      const x = ++i / PASOS_DEL_FADER;
      aVolumen(volumen * (sube ? x : 1 - x) ** 2);
      if (i < PASOS_DEL_FADER) return;
      clearInterval(fader);
      luego?.();
    }, PASO_MS);
  }

  function oir({ inputPeak }: { inputPeak: number }, ahora: number): void {
    const bien = nivel.oir(inputPeak, Math.min(0.2, (ahora - ultimo) / 1000));
    ultimo = ahora;
    if (!bien) return alCaer('acople');
    if (Math.abs(nivel.ganancia / mandada - 1) < 0.03) return;
    mandada = nivel.ganancia;
    escuchar(true);
  }

  clearTimeout(quitando);
  estudio.vestir = (beat) => conVoz(beat, ajuste);
  store.dispatch(ponerVoz(store.project, ajuste));
  aVolumen(0);
  const entrada = engine.connectInput(corriente, 1)!;
  escuchar(true);
  engine.watchTune(AFINADOR);
  medidores.add(oir);
  mover(true);
  const [canal] = corriente.getAudioTracks();
  const seFue = () => alCaer('falta');
  canal?.addEventListener('ended', seFue);

  return {
    ajustar(nuevo) {
      ajuste = nuevo;
      const { comando, valores } = comandoDeAjuste(store.project, nuevo);
      estudio.perilla(comando, valores);
    },

    cerrar() {
      canal?.removeEventListener('ended', seFue);
      medidores.delete(oir);
      estudio.vestir = null;
      quitando = setTimeout(() => store.dispatch(quitarVoz(store.project)), COLA_MS);
      return new Promise((listo) => {
        mover(false, () => {
          engine.setLiveInput(false, false, pista, 1);
          engine.watchTune(null);
          entrada.disconnect();
          soltar(corriente);
          listo();
        });
      });
    },
  };
}
