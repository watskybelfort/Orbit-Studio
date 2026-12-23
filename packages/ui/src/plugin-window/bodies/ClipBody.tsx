/**
 * El recorte (DSP-03): su curva, con el nivel de ahora encima, y los últimos cuatro
 * segundos contra el techo. Lo que asoma por detrás de la salida es lo que se quita.
 */

import { useMemo } from 'react';
import { formatParamValue, paramLabel, tr } from '@orbit/core';
import type { Size } from '../../widgets/floating-place';
import type { GraphProps, SlotControls } from '../controls';
import { clipOut } from '../curves/clip';
import { curvePath, fromUnit, toUnit, type Axis } from '../plot/axes';
import type { NodeSide } from '../plot/node-drag';
import { LevelDot } from '../plot/LevelDot';
import { Plot, PlotGrid, PlotNode, type Mark } from '../plot/Plot';
import { PlotHistory } from '../plot/PlotHistory';

const IN: Axis = { min: -24, max: 12 };
const OUT: Axis = { min: -24, max: 3 };
const marks = (axis: Axis): Mark[] =>
  [-18, -12, -6, 0, 6].filter((db) => db < axis.max).map((db) => ({ at: toUnit(axis, db), label: `${db}`.replace('-', '−'), strong: axis === OUT && db === 0 }));
const IN_MARKS = marks(IN);
const OUT_MARKS = marks(OUT);

const side = (controls: SlotControls, key: string, axis: Axis): NodeSide => ({ key, axis, spec: controls.spec(key)! });

export function ClipBody({ id, controls, params }: GraphProps) {
  const text = (key: string): string => formatParamValue(controls.spec(key)!, controls.get(key));
  const ceiling = params['ceiling'] ?? -0.3;
  const output = params['output'] ?? 0;
  // Empujar es acercar el techo a lo que entra: el nodo va donde la curva lo toca.
  const push: Axis = { min: 0, max: 1, to: (v) => toUnit(IN, ceiling - v), from: (t) => ceiling - fromUnit(IN, t) };
  const top: Axis = { min: 0, max: 1, to: (v) => toUnit(OUT, v + output), from: (t) => fromUnit(OUT, t) - output };
  const line = <PlotNode controls={controls} name={paramLabel('Ceiling')} text={text('ceiling')} y={side(controls, 'ceiling', top)} at={{ x: 0.94 }} shape="line" third="knee" />;
  return (
    <div className="plot-pair">
      <Plot label={tr('Curva del recorte', 'Clipping curve')}>
        {(size) => (
          <>
            <PlotGrid size={size} x={IN_MARKS} y={OUT_MARKS.map(({ at }) => ({ at }))} />
            <ClipPath size={size} params={params} />
            <LevelDot id={id} size={size} x={IN} y={OUT} level={(db) => db - (params['push'] ?? 0)} out={(db) => clipOut(params, db)} working={(db) => clipOut({ ...params, output: 0 }, db) < db + (params['push'] ?? 0) - 0.1} />
            <PlotNode
              controls={controls}
              name={paramLabel('Push')}
              text={`${text('push')} · ${paramLabel('Knee')} ${text('knee')}`}
              x={side(controls, 'push', push)}
              at={{ y: toUnit(OUT, ceiling + output) }}
              third="knee"
            />
          </>
        )}
      </Plot>
      <Plot label={tr('Los últimos cuatro segundos', 'The last four seconds')} live={<PlotHistory id={id} axis={OUT} />}>
        {(size) => (
          <>
            <PlotGrid size={size} y={OUT_MARKS} />
            {line}
          </>
        )}
      </Plot>
    </div>
  );
}

function ClipPath({ size: { w, h }, params }: { size: Size; params: Record<string, number> }) {
  const d = useMemo(() => curvePath(w, (t) => (1 - toUnit(OUT, clipOut(params, fromUnit(IN, t)))) * h), [w, h, params]);
  return <path className="plot-curve" d={d} />;
}
