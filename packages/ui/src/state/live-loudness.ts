/**
 * LUFS del master EN VIVO: integrado, short-term (3 s) y true-peak, para que
 * el usuario vea que va camino a -14 LUFS (el objetivo de streaming del
 * proyecto) ANTES de exportar, no después. `run-export.ts`/`ExportPanel.tsx`
 * ya miden esto con `analyzeMix` sobre el archivo terminado; esto es lo
 * mismo, corriendo mientras suena, sobre el mismo tap que ya usa el Orbit
 * Scope (`scopeFrame`, mono L+R/2 — ver `state/scope-track.ts`).
 *
 * Preasignado: la instancia de `LiveLoudnessMeter` es de módulo, y el
 * `snapshot()` (el único cálculo que recorre todo el historial de bloques) se
 * throttlea a ~6-7 Hz en vez de correr a 60 fps — a esa cadencia sobra para
 * leer un número y no hace falta rehacer el gating en cada frame de pintado.
 */

import { engine, store } from './app';
import { isMeasuredLoudness } from './loudness-gate';
import { LiveLoudnessMeter } from './loudness-meter';
import { acquireScopeTracked, isScopeTrackActive, MASTER_TRACK } from './scope-track';
import { useUiStore } from './ui';
import { create } from 'zustand';

const SNAPSHOT_INTERVAL_MS = 150;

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
let lastFrame: Float32Array | null = null;
let lastSnapshotAt = 0;
let raf = 0;
let refCount = 0;
let releaseTap: (() => void) | null = null;
/** Proyecto que está integrando el medidor: si cambia, se empieza de cero. */
let meterEpoch = -1;

function tick(): void {
  raf = requestAnimationFrame(tick);
  const owns = isScopeTrackActive(MASTER_TRACK);
  // Otro proyecto: el integrado de la canción anterior no se mezcla con esta.
  if (store.historyEpoch !== meterEpoch) {
    meterEpoch = store.historyEpoch;
    meter.reset();
  }
  if (owns) {
    const frame = useUiStore.getState().scopeFrame;
    if (frame && frame !== lastFrame) {
      lastFrame = frame;
      meter.configure(engine.sampleRate);
      meter.pushMono(frame);
    }
  }
  const now = performance.now();
  if (now - lastSnapshotAt < SNAPSHOT_INTERVAL_MS) return;
  lastSnapshotAt = now;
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
    stale: !owns,
    active: true,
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
    releaseTap = acquireScopeTracked(MASTER_TRACK);
    lastFrame = null;
    lastSnapshotAt = 0;
    raf = requestAnimationFrame(tick);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    refCount--;
    if (refCount === 0) {
      cancelAnimationFrame(raf);
      releaseTap?.();
      releaseTap = null;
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
