/**
 * LUFS del master EN VIVO: integrado, short-term (3 s) y true-peak, para que
 * el usuario vea que va camino a -14 LUFS (el objetivo de streaming del
 * proyecto) ANTES de exportar, no después. `run-export.ts`/`ExportPanel.tsx`
 * ya miden esto con `analyzeMix` sobre el archivo terminado; esto es lo
 * mismo, corriendo mientras suena, sobre el mismo tap que ya usa el Orbit
 * Scope (`scopeFrame`, mono L+R/2 — ver `state/scope-track.ts`).
 *
 * Va al paso de los cuadros del motor, no de la pantalla (REN-08): antes tenía su propio
 * bucle, que con la canción parada daba 60 vueltas por segundo para nada y, minimizada la
 * ventana, se saltaba audio. Parado, mide el silencio hasta que pasa la ventana del corto
 * plazo y se queda quieto hasta la siguiente señal.
 *
 * Preasignado: la instancia de `LiveLoudnessMeter` es de módulo, y el
 * `snapshot()` (el único cálculo que recorre todo el historial de bloques) se
 * throttlea: a esa cadencia sobra para leer un número y no hace falta rehacer
 * el gating en cada cuadro.
 */

import type { MeterFrame } from '@orbit/engine';
import { audible } from '../widgets/meter-ballistics';
import { engine, store } from './app';
import { isMeasuredLoudness } from './loudness-gate';
import { LiveLoudnessMeter, SHORT_TERM_SEC } from './loudness-meter';
import { onMeterFrame } from './meter-feed';
import { acquireScopeTracked, isScopeTrackActive, MASTER_TRACK, useScopeTrack } from './scope-track';
import { create } from 'zustand';

const SNAPSHOT_INTERVAL_MS = 150;
/** Silencio que se mide antes de descansar: hasta vaciar la ventana del corto plazo. */
const SILENCE_SEC = SHORT_TERM_SEC + 0.5;

interface LiveLoudnessState {
  integrated: number | null;
  shortTerm: number | null;
  truePeak: number;
  /**
   * El tap está sirviendo AHORA MISMO otra pista (alguien abrió su espectro):
   * los números de arriba son la última lectura válida del master, congelada,
   * no lo que suena en este instante.
   */
  stale: boolean;
  /** Al menos un consumidor pidió el medidor (útil para no pintar "-∞" antes de tiempo). */
  active: boolean;
  /**
   * La última lectura VÁLIDA del master (integrado y true-peak), que NO se
   * borra al soltar el medidor. Es lo que enseña Exportar antes de renderizar:
   * si sonó la canción con el Mixer abierto y luego se cerró, el número sigue
   * sirviendo para avisar de que el master está lejos de -14 LUFS.
   *
   * `epoch` es el `store.historyEpoch` del proyecto que sonó: abrir otro
   * proyecto (o una plantilla, o recuperar) lo cambia, y una medida de la
   * canción anterior no puede presentarse como la del master actual. Quien la
   * lea compara con `store.historyEpoch` (ver `measurementFor` en
   * `export/export-presets.ts`).
   */
  lastMeasured: { integrated: number; truePeak: number; epoch: number } | null;
}

export const useLiveLoudness = create<LiveLoudnessState>(() => ({
  integrated: null,
  shortTerm: null,
  truePeak: -Infinity,
  stale: false,
  active: false,
  lastMeasured: null,
}));

const meter = new LiveLoudnessMeter();
let lastSnapshotAt = 0;
let refCount = 0;
let release: (() => void)[] = [];
/** Proyecto que está integrando el medidor: si cambia, se empieza de cero. */
let meterEpoch = -1;
/** Segundos seguidos de silencio en el master. */
let silence = 0;
/** Lo que se enseña no está al día con lo medido. */
let pending = false;

function ingest(frame: MeterFrame): void {
  const owns = isScopeTrackActive(MASTER_TRACK);
  // Otro proyecto: el integrado de la canción anterior no se mezcla con esta.
  if (store.historyEpoch !== meterEpoch) {
    meterEpoch = store.historyEpoch;
    meter.reset();
    pending = true;
  }
  if (owns && frame.scope) {
    silence = audible(frame.peaks[MASTER_TRACK]) > 0 ? 0 : silence + frame.scope.length / engine.sampleRate;
    if (silence <= SILENCE_SEC) {
      meter.configure(engine.sampleRate);
      meter.pushMono(frame.scope);
      pending = true;
    }
  }
  const now = performance.now();
  if (!pending || now - lastSnapshotAt < SNAPSHOT_INTERVAL_MS) return;
  lastSnapshotAt = now;
  pending = false;
  const snap = meter.snapshot();
  const prevLast = useLiveLoudness.getState().lastMeasured;
  const lastMeasured =
    // Solo una lectura con audio por encima de la puerta absoluta (−70 LUFS)
    // es «la última medida»: con la canción parada el integrado es el suelo
    // del silencio (≈ −120,7), y guardarlo pisaba la medida buena de antes.
    owns && isMeasuredLoudness(snap.integrated)
      ? prevLast &&
        prevLast.epoch === meterEpoch &&
        prevLast.integrated === snap.integrated &&
        prevLast.truePeak === snap.truePeak
        ? prevLast
        : { integrated: snap.integrated, truePeak: snap.truePeak, epoch: meterEpoch }
      : prevLast;
  useLiveLoudness.setState({
    integrated: snap.integrated,
    shortTerm: snap.shortTerm,
    truePeak: snap.truePeak,
    lastMeasured,
  });
}

/**
 * Empieza a medir el master en vivo. Préstamo con recuento, como el Scope:
 * varias vistas pueden pedirlo a la vez y el tap del kernel solo se suelta
 * cuando la última lo libera. Devuelve la función de soltarlo (pensada para
 * `useEffect`).
 */
export function acquireLiveLoudness(): () => void {
  refCount++;
  if (refCount === 1) {
    lastSnapshotAt = 0;
    silence = 0;
    pending = false;
    const watchTap = () => useLiveLoudness.setState({ stale: !isScopeTrackActive(MASTER_TRACK) });
    release = [acquireScopeTracked(MASTER_TRACK), onMeterFrame(ingest), useScopeTrack.subscribe(watchTap)];
    useLiveLoudness.setState({ active: true, stale: !isScopeTrackActive(MASTER_TRACK) });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    refCount--;
    if (refCount === 0) {
      for (const undo of release.reverse()) undo();
      release = [];
      meter.reset();
      useLiveLoudness.setState({
        integrated: null,
        shortTerm: null,
        truePeak: -Infinity,
        stale: false,
        active: false,
      });
    }
  };
}
