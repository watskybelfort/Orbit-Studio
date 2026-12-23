/**
 * El filtro (PLG-15): su respuesta, con el corte y la resonancia en un nodo. La banda
 * sombreada es por donde lo pasean el LFO y la envolvente, y la raya, por dónde va ahora.
 */

import { useEffect, useMemo, useRef } from 'react';
import { formatParamValue, paramLabel, tr, type Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import { engine } from '../../state/app';
import type { Size } from '../../widgets/floating-place';
import { filterDb, filterSweep, LFO_OCTAVES, resonanceAt, resonanceDb } from '../curves/filter';
import { curvePath, FREQ_AXIS, FREQ_MARKS, fromUnit, toUnit, type Axis } from '../plot/axes';
import { Plot, PlotGrid, PlotNode } from '../plot/Plot';
import { PlotSpectrum } from '../plot/PlotSpectrum';
import { watchSlot } from '../slot-watch';
import type { GraphProps } from '../controls';

const DB: Axis = { min: -36, max: 24 };
const DB_MARKS = [-24, -12, 0, 12].map((db) => ({ at: toUnit(DB, db), label: db > 0 ? `+${db}` : `${db}`.replace('-', '−'), strong: db === 0 }));
const RESONANCE: Axis = { min: 0, max: 1, to: (v) => toUnit(DB, resonanceDb(v)), from: (t) => resonanceAt(fromUnit(DB, t)), step: 0.01 };

export function FilterBody({ id, controls, params, live }: GraphProps) {
  const cutoff = params['cutoff'] ?? 1200;
  const amount: Axis = {
    min: 0,
    max: 1,
    to: (v) => toUnit(FREQ_AXIS, cutoff * 2 ** (v * LFO_OCTAVES)),
    from: (t) => Math.log2(fromUnit(FREQ_AXIS, t) / cutoff) / LFO_OCTAVES,
    step: 0.01,
  };
  const text = (key: string): string => formatParamValue(controls.spec(key)!, controls.get(key));
  const [from, to] = filterSweep(params).map((f) => Math.min(1, Math.max(0, toUnit(FREQ_AXIS, f)))) as [number, number];
  return (
    <Plot label={tr('Curva del filtro', 'Filter curve')} live={live && <PlotSpectrum id={id} />}>
      {(size) => (
        <>
          {to > from && <rect className="plot-sweep" x={from * size.w} width={(to - from) * size.w} y={0} height={size.h} />}
          <PlotGrid size={size} x={FREQ_MARKS} y={DB_MARKS} />
          <FilterCurve size={size} params={params} />
          {live && <CutoffNow id={id} size={size} />}
          <PlotNode
            controls={controls}
            name={paramLabel('LFO Amt')}
            text={text('lfoAmount')}
            x={{ key: 'lfoAmount', axis: amount, spec: controls.spec('lfoAmount')! }}
            at={{ y: 0.12 }}
            third="lfoRate"
            off={(params['lfoAmount'] ?? 0) === 0}
          />
          <PlotNode
            controls={controls}
            name={paramLabel('Cutoff')}
            text={`${text('cutoff')} · ${paramLabel('Reso')} ${text('resonance')}`}
            x={{ key: 'cutoff', axis: FREQ_AXIS, spec: controls.spec('cutoff')! }}
            y={{ key: 'resonance', axis: RESONANCE, spec: controls.spec('resonance')! }}
            third="envAmount"
          />
        </>
      )}
    </Plot>
  );
}

function FilterCurve({ size: { w, h }, params }: { size: Size; params: Record<string, number> }) {
  const sr = engine.sampleRate;
  const d = useMemo(
    () => curvePath(w, (t) => (1 - toUnit(DB, Math.max(-90, filterDb(params['type'] ?? 0, params['cutoff'] ?? 1200, params['resonance'] ?? 0.4, fromUnit(FREQ_AXIS, t), sr)))) * h),
    [w, h, params, sr],
  );
  return <path className="plot-curve" d={d} />;
}

/** El corte de ahora mismo, con su LFO y su envolvente. */
function CutoffNow({ id, size }: { id: Id; size: Size }) {
  const el = useRef<SVGLineElement>(null);
  const width = useRef(size.w);
  width.current = size.w;
  useEffect(() => watchSlot(id, 0, ({ points, count }) => {
    const hz = count > 0 ? points[(count - 1) * SLOT_POINT_STRIDE + 3]! : 0;
    if (!el.current || !(hz > 0)) return;
    el.current.style.display = '';
    el.current.style.transform = `translateX(${toUnit(FREQ_AXIS, hz) * width.current}px)`;
  }), [id]);
  return <line ref={el} className="plot-now" y1={0} y2={size.h} style={{ display: 'none' }} />;
}
