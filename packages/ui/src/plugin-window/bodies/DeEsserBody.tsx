/**
 * El de-esser (DSP-05): la banda que vigila y lo que está quitando ahora mismo, sobre lo
 * que suena. La curva es su tope; lo relleno, lo de este instante.
 */

import { useEffect, useMemo, useRef } from 'react';
import { formatParamValue, paramLabel, tr, type Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import { engine } from '../../state/app';
import type { Size } from '../../widgets/floating-place';
import type { GraphProps } from '../controls';
import { deessDb } from '../curves/deesser';
import { toDb } from '../levels';
import { curvePath, FREQ_AXIS, FREQ_MARKS, fromUnit, toUnit, type Axis } from '../plot/axes';
import { Plot, PlotGrid, PlotNode } from '../plot/Plot';
import { PlotSpectrum } from '../plot/PlotSpectrum';
import { watchSlot } from '../slot-watch';

const DB: Axis = { min: -21, max: 3 };
const MARKS = [-18, -12, -6, 0].map((db) => ({ at: toUnit(DB, db), label: `${db}`.replace('-', '−'), strong: db === 0 }));
/** El nodo cuelga: cuanto más abajo, más quita. */
const CUT: Axis = { min: 0, max: 18, to: (v) => toUnit(DB, -v), from: (t) => -fromUnit(DB, t) };

export function DeEsserBody({ id, controls, params, live }: GraphProps) {
  const text = (key: string): string => formatParamValue(controls.spec(key)!, controls.get(key));
  const freq = params['freq'] ?? 5500;
  const whole = (params['band'] ?? 0) >= 0.5;
  return (
    <Plot label={tr('Lo que baja el de-esser', 'What the de-esser turns down')} live={live && <PlotSpectrum id={id} />}>
      {(size) => (
        <>
          <rect className="plot-sweep" x={toUnit(FREQ_AXIS, freq) * size.w} y={0} width={size.w} height={size.h} />
          <PlotGrid size={size} x={FREQ_MARKS} y={MARKS} />
          <Removed id={id} size={size} freq={freq} whole={whole} />
          <Limit size={size} freq={freq} cut={params['cut'] ?? 8} whole={whole} />
          <PlotNode
            controls={controls}
            name={paramLabel('Freq')}
            text={`${text('freq')} · ${paramLabel('Max cut')} ${text('cut')} · ${paramLabel('Thresh')} ${text('threshold')}`}
            x={{ key: 'freq', axis: FREQ_AXIS, spec: controls.spec('freq')! }}
            y={{ key: 'cut', axis: CUT, spec: controls.spec('cut')! }}
            third="threshold"
          />
        </>
      )}
    </Plot>
  );
}

const shape = ({ w, h }: Size, freq: number, cut: number, whole: boolean): string =>
  curvePath(w, (t) => (1 - toUnit(DB, deessDb(freq, cut, whole, fromUnit(FREQ_AXIS, t), engine.sampleRate))) * h);

function Limit({ size, freq, cut, whole }: { size: Size; freq: number; cut: number; whole: boolean }) {
  const d = useMemo(() => shape(size, freq, cut, whole), [size, freq, cut, whole]);
  return <path className="plot-curve" d={d} />;
}

/** De 0 dB hasta lo que baja en este instante. */
function Removed({ id, size, freq, whole }: { id: Id; size: Size; freq: number; whole: boolean }) {
  const el = useRef<SVGPathElement>(null);
  const latest = useRef({ size, freq, whole });
  latest.current = { size, freq, whole };
  useEffect(() => {
    let shown = '';
    return watchSlot(id, 0, ({ points, count }) => {
      let gain = 1;
      for (let i = 0; i < count; i++) gain = Math.min(gain, points[i * SLOT_POINT_STRIDE + 2]!);
      const now = latest.current;
      const cut = (-toDb(gain)).toFixed(1);
      const key = `${cut}|${now.freq}|${now.whole}|${now.size.w}|${now.size.h}`;
      if (key === shown || !el.current) return;
      shown = key;
      const zero = (1 - toUnit(DB, 0)) * now.size.h;
      el.current.setAttribute('d', Number(cut) > 0 ? `${shape(now.size, now.freq, Number(cut), now.whole)}L${now.size.w} ${zero}L0 ${zero}Z` : '');
    });
  }, [id]);
  return <path ref={el} className="plot-removed" />;
}
