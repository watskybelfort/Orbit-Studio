/**
 * La reverb (PLG-15): cómo cae la cola. Su principio es el pre-delay, su final el tamaño,
 * y dentro va la de los agudos, que acorta la amortiguación. El tiempo no va recto: los
 * primeros milisegundos y los diez segundos caben en la misma gráfica.
 */

import { formatParamValue, formatSeconds, paramLabel, tr } from '@orbit/core';
import { engine } from '../../state/app';
import { dampForTail, reverbTail, sizeForTail, trebleTail } from '../curves/reverb';
import { curvePath, type Axis } from '../plot/axes';
import { Plot, PlotGrid, PlotNode } from '../plot/Plot';
import type { GraphProps } from '../controls';

const LONGEST_S = 12;
const place = (seconds: number): number => Math.sqrt(Math.max(0, seconds) / LONGEST_S);
const seconds = (t: number): number => LONGEST_S * Math.max(0, t) ** 2;
// La de medio segundo, sin cifra: no cabe junto a la de uno.
const MARKS = [0.1, 0.5, 1, 2, 5, 10].map((s) => ({ at: place(s), ...(s === 0.5 ? null : { label: formatSeconds(s) }) }));
const LEVELS = [-20, -40].map((db) => ({ at: 1 + db / 60, label: `${db}`.replace('-', '−') }));
/** A qué altura va el nodo de los agudos: más abajo se tapaba con el del final. */
const TREBLE_AT = 0.4;

export function ReverbBody({ controls, params }: GraphProps) {
  const sr = engine.sampleRate;
  const size = params['size'] ?? 0.6;
  const pre = params['predelay'] ?? 0.02;
  const tail = reverbTail(size);
  const treble = trebleTail(size, params['damp'] ?? 0.4, sr);
  const text = (key: string): string => formatParamValue(controls.spec(key)!, controls.get(key));
  const axes: Record<'size' | 'damp' | 'predelay', Axis> = {
    size: { min: 0, max: 1, to: (v) => place(pre + reverbTail(v)), from: (t) => sizeForTail(seconds(t) - pre), step: 0.01 },
    damp: {
      min: 0,
      max: 1,
      to: (v) => place(pre + trebleTail(size, v, sr) * (1 - TREBLE_AT)),
      from: (t) => dampForTail(size, (seconds(t) - pre) / (1 - TREBLE_AT), sr),
      step: 0.01,
    },
    predelay: { min: 0, max: 0.2, to: place, from: seconds, step: 0.001 },
  };
  const side = (key: keyof typeof axes) => ({ key, axis: axes[key], spec: controls.spec(key)! });
  return (
    <Plot label={tr('La caída de la cola', 'How the tail decays')}>
      {({ w, h }) => {
        const start = place(pre) * w;
        const fall = (length: number): string =>
          `${curvePath(w - start, (t) => {
            const past = seconds((start + t * (w - start)) / w) - pre;
            return Math.min(h + 4, (Math.max(0, past) / length) * h);
          })}`;
        const area = (length: number): string => `${fall(length)}L${w - start} ${h + 4}L0 ${h + 4}Z`;
        return (
          <>
            <PlotGrid size={{ w, h }} x={MARKS} y={LEVELS} />
            <rect className="plot-hit-dry" x={0} width={4} y={0} height={h} />
            <g transform={`translate(${start} 0)`}>
              <path className="plot-area" d={area(tail)} />
              <path className="plot-area" d={area(treble)} />
              <path className="plot-curve is-second" d={fall(treble)} />
              <path className="plot-curve" d={fall(tail)} />
            </g>
            <PlotNode controls={controls} name={paramLabel('PreDelay')} text={text('predelay')} x={side('predelay')} at={{ y: 1 }} off={pre === 0} />
            <PlotNode
              controls={controls}
              name={paramLabel('Damp')}
              text={`${text('damp')} · ${tr('agudos', 'highs')} ${formatSeconds(treble)}`}
              x={side('damp')}
              at={{ y: TREBLE_AT }}
            />
            <PlotNode
              controls={controls}
              name={paramLabel('Size')}
              text={`${text('size')} · ${formatSeconds(tail)} · ${paramLabel('Anchura')} ${text('width')}`}
              x={side('size')}
              at={{ y: 0 }}
              third="width"
            />
          </>
        );
      }}
    </Plot>
  );
}
