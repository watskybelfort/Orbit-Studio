/**
 * El delay (PLG-15): sus repeticiones sobre el compás, la izquierda arriba y la derecha
 * abajo. La primera se lleva a su división; la altura de la segunda es la realimentación.
 */

import { formatParamValue, paramLabel, tr } from '@orbit/core';
import { useProject } from '../../state/useProject';
import { DELAY_BEATS, delayRepeats, delayStep, nearestDivision } from '../curves/delay';
import { toUnit, type Axis } from '../plot/axes';
import { Plot, PlotGrid, PlotNode } from '../plot/Plot';
import type { GraphProps } from '../controls';

/** Un compás de cuatro, y un poco de aire a la izquierda para el golpe. */
const BEATS: Axis = { min: -0.15, max: 4.1 };
const MARKS = [0, 1, 2, 3, 4].flatMap((beat) => [
  { at: toUnit(BEATS, beat), label: `${beat + 1}` },
  ...(beat < 4 ? [0.25, 0.5, 0.75].map((part) => ({ at: toUnit(BEATS, beat + part) })) : []),
]);
/** Lo que ocupa una repetición entera, de la mitad de la gráfica hacia su lado. */
const TALL = 0.42;

export function DelayBody({ controls, params }: GraphProps) {
  const text = (key: string): string => formatParamValue(controls.spec(key)!, controls.get(key));
  const bpm = useProject().tempo;
  const repeats = delayRepeats(params, 4, bpm);
  const step = delayStep(params, bpm);
  const free = (params['unit'] ?? 0) >= 0.5;
  const feel = (params['triplet'] ?? 0) >= 0.5 ? 2 / 3 : 1;
  // La segunda va por la derecha si rebota.
  const sign = (params['pingpong'] ?? 1) >= 0.5 ? -1 : 1;
  const height: Axis = { min: 0, max: 1, to: (v) => 0.5 + sign * v * TALL, from: (t) => (sign * (t - 0.5)) / TALL, step: 0.01 };
  const division: Axis = {
    min: 0,
    max: 7,
    to: (v) => toUnit(BEATS, (DELAY_BEATS[Math.round(v)] ?? 0.75) * feel),
    from: (t) => nearestDivision((BEATS.min + t * (BEATS.max - BEATS.min)) / feel),
    step: 1,
  };
  const milliseconds: Axis = {
    min: 1,
    max: 1000,
    to: (v) => toUnit(BEATS, (v / 60000) * bpm),
    from: (t) => ((BEATS.min + t * (BEATS.max - BEATS.min)) * 60000) / bpm,
    step: 1,
  };
  // Cada vuelta pasa otra vez por el filtro: cuanto más cerrado, antes se oscurecen.
  const bright = Math.log((params['filter'] ?? 3500) / 200) / Math.log(60);
  return (
    <Plot label={tr('Las repeticiones, sobre el compás', 'The repeats, over the bar')}>
      {({ w, h }) => {
        const bar = (beat: number, level: number, side: 1 | -1, opacity: number, kind: string) => level > 0 && (
          <rect
            key={`${beat}${side}`}
            className={kind}
            x={toUnit(BEATS, beat) * w - 2.5}
            width={5}
            y={side > 0 ? (0.5 - level * TALL) * h : 0.5 * h}
            height={level * TALL * h}
            fillOpacity={opacity}
          />
        );
        return (
          <>
            <PlotGrid size={{ w, h }} x={MARKS} y={[{ at: 0.5, strong: true }]} />
            <g className="plot-sides" aria-hidden="true">
              <text x={w - 8} y={16}>{tr('Izq.', 'L')}</text>
              <text x={w - 8} y={h - 20}>{tr('Der.', 'R')}</text>
            </g>
            {bar(0, 1, 1, 1, 'plot-hit-dry')}
            {bar(0, 1, -1, 1, 'plot-hit-dry')}
            {repeats.map(({ beat, left, right }, i) => {
              const opacity = 0.3 + 0.7 * bright ** i;
              return [bar(beat, left, 1, opacity, 'plot-repeat'), bar(beat, right, -1, opacity, 'plot-repeat')];
            })}
            <PlotNode
              controls={controls}
              name={paramLabel('Feedback')}
              text={text('feedback')}
              y={{ key: 'feedback', axis: height, spec: controls.spec('feedback')! }}
              at={{ x: toUnit(BEATS, 2 * step) }}
              third="filter"
            />
            <PlotNode
              controls={controls}
              name={paramLabel(free ? 'Milliseconds' : 'Time')}
              text={text(free ? 'ms' : 'time')}
              x={free ? { key: 'ms', axis: milliseconds, spec: controls.spec('ms')! } : { key: 'time', axis: division, spec: controls.spec('time')! }}
              at={{ y: 0.5 + TALL }}
              third="filter"
            />
          </>
        );
      }}
    </Plot>
  );
}
