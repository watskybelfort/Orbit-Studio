/**
 * Dónde lee Orbit Tiempo (DSP-01): de izquierda a derecha, el compás; de abajo arriba, el momento
 * que se oye. La diagonal es el tema tal cual; una raya vertical es un salto.
 */

import { useEffect, useMemo, useRef } from 'react';
import { tr, type Id } from '@orbit/core';
import { SLOT_POINT_STRIDE } from '@orbit/engine';
import { currentBeat } from '../../state/app';
import { useProject } from '../../state/useProject';
import type { Size } from '../../widgets/floating-place';
import type { GraphProps } from '../controls';
import { timeHeard, timeView, type TimeView } from '../curves/time';
import { toUnit, type Axis } from '../plot/axes';
import { Plot, PlotGrid } from '../plot/Plot';
import { watchSlot } from '../slot-watch';

const axes = (view: TimeView): { x: Axis; y: Axis } => ({ x: { min: view.from, max: view.to }, y: { min: view.low, max: view.to } });

export function TimePlot({ id, params, live }: Omit<GraphProps, 'controls'>) {
  const bar = useProject().timeSig.num;
  const view = useMemo(() => timeView(params, bar), [params, bar]);
  const { x, y } = axes(view);
  const every = view.to - view.from > 8 ? bar : 1;
  const beats = Array.from({ length: Math.ceil((view.to - view.from) / every) }, (_, i) => view.from + i * every);
  const label = (beat: number): string => (every > 1 || view.start > 0 ? `${Math.floor(beat / bar) + 1}.${Math.round(beat % bar) + 1}` : `${beat + 1}`);
  return (
    <Plot label={tr('Qué momento se oye en cada pulso', 'Which moment is heard at each beat')}>
      {(size) => (
        <>
          {view.start > view.from && <rect className="plot-sweep" x={toUnit(x, view.start) * size.w} width={size.w} y={0} height={size.h} />}
          <PlotGrid size={size} x={beats.map((b) => ({ at: toUnit(x, b), label: label(b) }))} />
          <line className="plot-diagonal" x1={0} y1={(1 - toUnit(y, view.from)) * size.h} x2={size.w} y2={0} />
          <HeardPath size={size} params={params} view={view} />
          {live && Math.round(params['when'] ?? 0) === 0 && <HeardNow id={id} size={size} view={view} />}
        </>
      )}
    </Plot>
  );
}

interface Drawn {
  size: Size;
  view: TimeView;
}

function HeardPath({ size: { w, h }, params, view }: Drawn & { params: Record<string, number> }) {
  const d = useMemo(() => {
    const { x, y } = axes(view);
    let path = '';
    let last: number | null = null;
    // A medio píxel: el trozo más corto en cuatro compases mide dos.
    const n = Math.round(w * 2);
    for (let i = 0; i < n; i++) {
      const beat = view.from + ((i + 0.5) / n) * (view.to - view.from);
      const { beat: heard, piece, silent } = timeHeard(params, view, beat);
      if (!silent) path += `${last === piece ? 'L' : 'M'}${(toUnit(x, beat) * w).toFixed(1)} ${((1 - toUnit(y, heard)) * h).toFixed(1)}`;
      last = silent ? null : piece;
    }
    return path;
  }, [w, h, params, view]);
  return <path className="plot-curve" d={d} />;
}

/** Lo que se oye ahora: cuánto por detrás va lo dice el efecto. */
function HeardNow({ id, size, view }: Drawn & { id: Id }) {
  const el = useRef<SVGCircleElement>(null);
  const latest = useRef({ size, view });
  latest.current = { size, view };
  useEffect(() => watchSlot(id, 0, ({ points, count }) => {
    if (count === 0 || !el.current) return;
    const now = latest.current;
    const { x, y } = axes(now.view);
    const beat = currentBeat() % now.view.to;
    const heard = beat - points[(count - 1) * SLOT_POINT_STRIDE + 3]!;
    el.current.style.opacity = heard >= y.min ? '1' : '0';
    el.current.style.transform = `translate(${toUnit(x, beat) * now.size.w}px, ${(1 - toUnit(y, heard)) * now.size.h}px)`;
  }), [id]);
  return <circle ref={el} className="plot-level is-working" r={4.5} style={{ opacity: 0 }} />;
}
