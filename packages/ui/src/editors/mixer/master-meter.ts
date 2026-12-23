/**
 * El medidor estéreo del master (crítico externo C-10): pico y RMS de CADA
 * lado. El kernel emite `masterPeaks = [L, R]` (pico lineal post-fader, con el
 * mismo decaimiento visual que `peaks`) y `masterRms = [L, R]`.
 *
 * Vive en un store propio y diminuto, no en `useUiStore`: lo escribe
 * `state/app.ts` en cada cuadro de medidores (~20 Hz) y solo lo lee el
 * medidor del master. Cuatro números sueltos (no un array nuevo por cuadro), y lo
 * que baja de −100 dB es 0: con el transporte parado el `setState` no cambia nada
 * y nadie se repinta. Sin ese suelo, el residuo de los filtros seguía cambiando
 * para siempre (REN-08).
 *
 * `masterSides` es puro: se prueba en Node.
 */

import { create } from 'zustand';
import { audible } from '../../widgets/meter-ballistics';

export interface MasterSides {
  peakL: number;
  peakR: number;
  rmsL: number;
  rmsR: number;
}

export const useMasterMeter = create<MasterSides>(() => ({ peakL: 0, peakR: 0, rmsL: 0, rmsR: 0 }));

/**
 * Los dos lados de un cuadro de medidores. Sin `masterPeaks` (un kernel de
 * antes, un cuadro de mentira) los dos lados enseñan el pico combinado
 * `peaks[0]`: nunca un lado a cero que parezca un canal muerto.
 */
export function masterSides(frame: {
  peaks: ArrayLike<number>;
  masterPeaks?: ArrayLike<number>;
  masterRms: readonly [number, number] | ArrayLike<number>;
}): MasterSides {
  const both = audible(frame.peaks[0]);
  const sides = frame.masterPeaks && frame.masterPeaks.length >= 2 ? frame.masterPeaks : null;
  return {
    peakL: sides ? audible(sides[0]) : both,
    peakR: sides ? audible(sides[1]) : both,
    rmsL: audible(frame.masterRms[0]),
    rmsR: audible(frame.masterRms[1]),
  };
}

/** Escribe el cuadro en el store; solo notifica si cambió algún número. */
export function pushMasterSides(next: MasterSides): void {
  const cur = useMasterMeter.getState();
  if (cur.peakL === next.peakL && cur.peakR === next.peakR && cur.rmsL === next.rmsL && cur.rmsR === next.rmsR) return;
  useMasterMeter.setState(next);
}
