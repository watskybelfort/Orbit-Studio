/**
 * El medidor estéreo del master (crítico externo C-10): pico y RMS de CADA
 * lado. El kernel emite `masterPeaks = [L, R]` (pico lineal post-fader, con el
 * mismo decaimiento visual que `peaks`) y `masterRms = [L, R]`.
 *
 * Vive en un store propio y diminuto, no en `useUiStore`: lo escribe
 * `state/app.ts` en cada cuadro de medidores (~20 Hz) y solo lo lee el
 * medidor del master. Cuatro números sueltos (no un array nuevo por cuadro),
 * así que con el transporte parado y el pico ya caído a 0 el `setState` no
 * cambia nada y nadie re-renderiza.
 *
 * `masterSides` es puro: se prueba en Node.
 */

import { create } from 'zustand';

export interface MasterSides {
  peakL: number;
  peakR: number;
  rmsL: number;
  rmsR: number;
}

export const useMasterMeter = create<MasterSides>(() => ({ peakL: 0, peakR: 0, rmsL: 0, rmsR: 0 }));

const finite = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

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
  const both = finite(frame.peaks[0]);
  const sides = frame.masterPeaks && frame.masterPeaks.length >= 2 ? frame.masterPeaks : null;
  return {
    peakL: sides ? finite(sides[0]) : both,
    peakR: sides ? finite(sides[1]) : both,
    rmsL: finite(frame.masterRms[0]),
    rmsR: finite(frame.masterRms[1]),
  };
}

/** Escribe el cuadro en el store; solo notifica si cambió algún número. */
export function pushMasterSides(next: MasterSides): void {
  const cur = useMasterMeter.getState();
  if (cur.peakL === next.peakL && cur.peakR === next.peakR && cur.rmsL === next.rmsL && cur.rmsR === next.rmsR) return;
  useMasterMeter.setState(next);
}
