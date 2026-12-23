/**
 * El compresor, el limitador y la puerta (PLG-14): los últimos cuatro segundos, con su
 * umbral y su techo encima, que se arrastran. El compresor lleva además su curva, con un
 * punto que dice por dónde va el nivel.
 */

import { useMemo } from 'react';
import { formatParamValue, paramLabel, tr } from '@orbit/core';
import type { Size } from '../../widgets/floating-place';
import type { GraphProps, SlotControls } from '../controls';
import { compMakeup, compOut, compReduction, ratioFor } from '../curves/dynamics';
import { curvePath, fromUnit, toUnit, type Axis } from '../plot/axes';
import type { NodeSide } from '../plot/node-drag';
import { LevelDot } from '../plot/LevelDot';
import { Plot, PlotGrid, PlotNode, type Mark } from '../plot/Plot';
import { PlotHistory } from '../plot/PlotHistory';

const LEVELS: Axis = { min: -60, max: 0 };
/** Al limitador solo le importa lo de arriba. */
const PEAKS: Axis = { min: -30, max: 3 };

const marks = (axis: Axis, step: number): Mark[] => {
  const out: Mark[] = [];
  for (let db = Math.ceil(axis.min / step) * step; db <= axis.max; db += step) {
    if (db > axis.min) out.push({ at: toUnit(axis, db), label: `${db}`.replace('-', '−'), strong: db === 0 });
  }
  return out;
};
const LEVEL_MARKS = marks(LEVELS, 12);
const PEAK_MARKS = marks(PEAKS, 6);


const textOf = (controls: SlotControls, key: string): string => formatParamValue(controls.spec(key)!, controls.get(key));
const side = (controls: SlotControls, key: string, axis: Axis): NodeSide => ({ key, axis, spec: controls.spec(key)! });

export function DynamicsBody({ kind, id, controls, params }: GraphProps & { kind: 'compressor' | 'gate' }) {
  const history = (
    <Plot label={tr('Los últimos cuatro segundos', 'The last four seconds')} live={<PlotHistory id={id} axis={LEVELS} />}>
      {(size) => (
        <>
          <PlotGrid size={size} y={LEVEL_MARKS} />
          <PlotNode
            controls={controls}
            name={paramLabel('Thresh')}
            text={textOf(controls, 'threshold')}
            y={side(controls, 'threshold', LEVELS)}
            at={{ x: 0.94 }}
            shape="line"
            {...(kind === 'compressor' ? { third: 'knee' } : { third: 'release' })}
          />
        </>
      )}
    </Plot>
  );
  if (kind === 'gate') return history;
  return (
    <div className="plot-pair">
      <CompCurve id={id} controls={controls} params={params} />
      {history}
    </div>
  );
}

/** Lo que entra abajo, lo que sale a la izquierda. */
function CompCurve({ id, controls, params }: Omit<GraphProps, 'live'>) {
  const makeup = compMakeup(params);
  // El ratio se lleva desde donde acaba la curva: ahí, lo que sale con 0 dB a la entrada.
  const ratio: Axis = {
    min: 0,
    max: 1,
    to: (v) => toUnit(LEVELS, compOut({ ...params, ratio: v }, 0)),
    from: (t) => ratioFor(params, fromUnit(LEVELS, t)),
  };
  const manual = params['makeup'] ?? 0;
  const lift: Axis = {
    min: 0,
    max: 1,
    to: (v) => toUnit(LEVELS, LOW + makeup - manual + v),
    from: (t) => fromUnit(LEVELS, t) - LOW - (makeup - manual),
  };
  return (
    <Plot label={tr('Curva del compresor', 'Compressor curve')}>
      {(size) => (
        <>
          <PlotGrid size={size} x={LEVEL_MARKS.map((m) => ({ ...m, strong: false }))} y={LEVEL_MARKS.map(({ at }) => ({ at }))} />
          <line className="plot-diagonal" x1={0} y1={size.h} x2={size.w} y2={0} />
          <CompPath size={size} params={params} />
          <LevelDot id={id} size={size} x={LEVELS} y={LEVELS} out={(db) => compOut(params, db)} working={(db) => compReduction(params, db) < -0.1} />
          <PlotNode controls={controls} name={paramLabel('Makeup')} text={textOf(controls, 'makeup')} y={side(controls, 'makeup', lift)} at={{ x: toUnit(LEVELS, LOW) }} off={manual === 0} />
          <PlotNode
            controls={controls}
            name={paramLabel('Thresh')}
            text={`${textOf(controls, 'threshold')} · ${paramLabel('Knee')} ${textOf(controls, 'knee')}`}
            x={side(controls, 'threshold', LEVELS)}
            at={{ y: toUnit(LEVELS, compOut(params, params['threshold'] ?? -18)) }}
            third="knee"
          />
          <PlotNode controls={controls} name={paramLabel('Ratio')} text={textOf(controls, 'ratio')} y={side(controls, 'ratio', ratio)} at={{ x: 1 }} />
        </>
      )}
    </Plot>
  );
}

/** Donde va el nodo que sube la curva entera: abajo, donde casi nunca comprime. */
const LOW = -52;

function CompPath({ size: { w, h }, params }: { size: Size; params: Record<string, number> }) {
  const d = useMemo(() => curvePath(w, (t) => (1 - toUnit(LEVELS, compOut(params, fromUnit(LEVELS, t)))) * h), [w, h, params]);
  return <path className="plot-curve" d={d} />;
}

/** El techo, y hasta dónde llega lo que entra antes de tocarlo: bajar esa línea es empujar más. */
export function LimiterBody({ id, controls, params }: GraphProps) {
  const ceiling = params['ceiling'] ?? -0.3;
  const push: Axis = {
    min: 0,
    max: 1,
    to: (gain) => toUnit(PEAKS, ceiling - gain),
    from: (t) => ceiling - fromUnit(PEAKS, t),
  };
  return (
    <Plot label={tr('Los últimos cuatro segundos', 'The last four seconds')} live={<PlotHistory id={id} axis={PEAKS} />}>
      {(size) => (
        <>
          <PlotGrid size={size} y={PEAK_MARKS} />
          <PlotNode controls={controls} name={paramLabel('Gain')} text={textOf(controls, 'gain')} y={side(controls, 'gain', push)} at={{ x: 0.86 }} shape="line" third="release" off={(params['gain'] ?? 0) === 0} />
          <PlotNode controls={controls} name={paramLabel('Ceiling')} text={textOf(controls, 'ceiling')} y={side(controls, 'ceiling', PEAKS)} at={{ x: 0.95 }} shape="line" third="release" />
        </>
      )}
    </Plot>
  );
}
