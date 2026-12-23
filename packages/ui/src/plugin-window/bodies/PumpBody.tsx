/**
 * El bombeo (DSP-02): lo que baja el volumen y cómo vuelve, sobre los pulsos. Con el reloj se
 * repite por el compás; con notas o con audio es un golpe, el que llegue.
 */

import { useEffect, useMemo, useRef } from 'react';
import { formatParamValue, paramLabel, tr, type Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import { useProject } from '../../state/useProject';
import type { GraphProps } from '../controls';
import { curveAt, pumpBeats, pumpGain, pumpHighs } from '../curves/pump';
import { curvePath, fromUnit, toUnit, type Axis } from '../plot/axes';
import { Plot, PlotGrid, PlotNode } from '../plot/Plot';
import { watchSlot } from '../slot-watch';

const GAIN: Axis = { min: -0.04, max: 1.12 };
const MARKS = [0, -3, -6, -12].map((db) => ({ at: toUnit(GAIN, 10 ** (db / 20)), label: `${db}`.replace('-', '−'), strong: db === 0 }));

export function PumpBody({ id, controls, params, live }: GraphProps) {
  const bar = useProject().timeSig.num;
  const text = (key: string): string => formatParamValue(controls.spec(key)!, controls.get(key));
  const beats = pumpBeats(params, bar);
  // Los cortos se ven de cerca: en un compás entero no se podrían coger.
  const shown = beats < 1 ? 2 : Math.max(bar, beats);
  const clock = Math.round(params['trigger'] ?? 0) === 0;
  const hold = params['hold'] ?? 0.05;
  const middle = (hold + 1) / 2;
  const amountAxis: Axis = { min: 0, max: 1, to: (v) => toUnit(GAIN, 1 - v), from: (t) => 1 - fromUnit(GAIN, t), step: 0.01 };
  const holdAxis: Axis = { min: 0, max: 1, to: (v) => (v * beats) / shown, from: (t) => (t * shown) / beats, step: 0.01 };
  const curveAxis: Axis = { min: -1, max: 1, to: (v) => toUnit(GAIN, pumpGain({ ...params, curve: v }, middle)), from: (t) => curveAt(params, fromUnit(GAIN, t)), step: 0.01 };
  const marks = Array.from({ length: Math.ceil(shown) * 4 }, (_, i) => ({ at: i / 4 / shown, ...(i % 4 ? null : { label: `${i / 4 + 1}` }) }));
  const paths = useMemo(() => {
    const at = (t: number): number => {
      const turns = (t * shown) / beats;
      return pumpGain(params, clock ? turns % 1 : Math.min(1, turns));
    };
    return { all: at, highs: (t: number) => pumpHighs(params, at(t)) };
  }, [params, beats, shown, clock]);
  return (
    <Plot label={tr('Lo que baja el volumen en cada golpe', 'How far each hit pulls the volume down')}>
      {({ w, h }) => {
        const path = (gain: (t: number) => number): string => curvePath(w, (t) => (1 - toUnit(GAIN, gain(t))) * h);
        const zero = (1 - toUnit(GAIN, 1)) * h;
        return (
          <>
            <PlotGrid size={{ w, h }} x={marks} y={MARKS} />
            <path className="plot-removed" d={`${path(paths.all)}L${w} ${zero}L0 ${zero}Z`} />
            {(params['highs'] ?? 1) < 1 && <path className="plot-curve is-second" d={path(paths.highs)} />}
            <path className="plot-curve" d={path(paths.all)} />
            {live && <PumpNow id={id} place={(phase, gain) => [((phase * beats) / shown) * w, (1 - toUnit(GAIN, gain)) * h]} />}
            <PlotNode
              controls={controls}
              name={paramLabel('Curve')}
              text={text('curve')}
              y={{ key: 'curve', axis: curveAxis, spec: controls.spec('curve')! }}
              at={{ x: (middle * beats) / shown }}
              off={(params['amount'] ?? 0) === 0}
            />
            <PlotNode
              controls={controls}
              name={paramLabel('Cantidad')}
              text={`${text('amount')} · ${paramLabel('Hold')} ${text('hold')} · ${paramLabel('Agudos')} ${text('highs')}`}
              x={{ key: 'hold', axis: holdAxis, spec: controls.spec('hold')! }}
              y={{ key: 'amount', axis: amountAxis, spec: controls.spec('amount')! }}
              third="highs"
            />
          </>
        );
      }}
    </Plot>
  );
}

/** Por dónde va la vuelta ahora mismo. */
function PumpNow({ id, place }: { id: Id; place: (phase: number, gain: number) => [number, number] }) {
  const el = useRef<SVGCircleElement>(null);
  const latest = useRef(place);
  latest.current = place;
  useEffect(() => watchSlot(id, 0, ({ points, count }) => {
    if (count === 0 || !el.current) return;
    const at = (count - 1) * SLOT_POINT_STRIDE;
    const phase = points[at + 3]!;
    const [x, y] = latest.current(phase, points[at + 2]!);
    el.current.style.opacity = phase < 1 ? '1' : '0';
    el.current.style.transform = `translate(${x}px, ${y}px)`;
  }), [id]);
  return <circle ref={el} className="plot-level is-working" r={4.5} style={{ opacity: 0 }} />;
}
