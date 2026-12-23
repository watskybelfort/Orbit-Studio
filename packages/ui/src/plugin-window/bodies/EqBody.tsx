/**
 * El EQ que se arrastra (PLG-12): su curva, un nodo por banda y detrás lo que suena. La
 * banda elegida enseña sus perillas al pie; la tira de abajo las nombra todas, también
 * las que aún no hacen nada.
 */

import { useMemo, useState } from 'react';
import { tr } from '@orbit/core';
import { eqStages, stagesDb } from '../../editors/mixer/eq-response';
import { Segmented } from '../../kit';
import { engine } from '../../state/app';
import type { Size } from '../../widgets/floating-place';
import type { SlotControls } from '../controls';
import { bandOn, bandText, type EqBand } from '../curves/eq-bands';
import { curvePath, FREQ_AXIS, fromUnit, toUnit, type Axis } from '../plot/axes';
import type { NodeSide } from '../plot/node-drag';
import { Plot, PlotGrid, PlotNode, type Mark } from '../plot/Plot';
import { PlotSpectrum } from '../plot/PlotSpectrum';
import { Option } from './Option';

const SCALES = [6, 12, 18] as const;
type Scale = (typeof SCALES)[number];

const FREQS: readonly Mark[] = [[50], [100, '100'], [200], [500], [1000, '1k'], [2000], [5000], [10000, '10k']].map(([f, label]) => ({
  at: toUnit(FREQ_AXIS, f as number),
  ...(label ? { label: label as string } : null),
}));

export interface EqBodyProps {
  controls: SlotControls;
  params: Record<string, number>;
  bands: readonly EqBand[];
  band: EqBand;
  onBand: (id: string) => void;
  /** La pista que suena, para el espectro; en la entrada no hay. */
  track: number | null;
}

export function EqBody({ controls, params, bands, band, onBand, track }: EqBodyProps) {
  // De entrada, la más ajustada en la que caben todas las ganancias.
  const [scale, setScale] = useState<Scale>(() => {
    const most = Math.max(...bands.map((b) => Math.abs(b.gain ? (params[b.gain] ?? 0) : 0)));
    return SCALES.find((s) => s >= 12 && s > most) ?? 18;
  });
  const gains: Axis = { min: -scale, max: scale };
  const marks: Mark[] = [-2, -1, 0, 1, 2].map((i) => {
    const db = (i * scale) / 3;
    return { at: toUnit(gains, db), label: db > 0 ? `+${db}` : `${db}`.replace('-', '−'), strong: i === 0 };
  });

  const third = band.third === undefined ? undefined : controls.spec(band.third);
  const slope = third?.options ? third : undefined;

  return (
    <>
      <Plot label={tr('Curva del ecualizador', 'Equalizer curve')} live={track !== null && <PlotSpectrum trackIndex={track} />}>
        {(size) => (
          <>
            <PlotGrid size={size} x={FREQS} y={marks} />
            <Curve size={size} params={params} scale={scale} />
            {bands.map((b) => (
              <PlotNode
                key={b.id}
                controls={controls}
                name={b.name}
                badge={b.badge}
                text={bandText(b, params, controls.specs)}
                x={side(controls, b.freq, FREQ_AXIS)}
                {...(b.gain ? { y: { ...side(controls, b.gain, gains), neutral: 0 } } : null)}
                {...(b.third ? { third: b.third } : null)}
                off={!bandOn(b, params)}
                selected={b === band}
                onSelect={() => onBand(b.id)}
              />
            ))}
          </>
        )}
      </Plot>
      <div className="plot-bar">
        <Segmented
          label={tr('Banda', 'Band')}
          value={band.id}
          options={bands.map((b) => ({ value: b.id, label: b.badge, title: b.name }))}
          onChange={onBand}
        />
        <span className="plot-bar-name">{band.name}</span>
        {slope && <Option spec={slope} controls={controls} />}
        <span className="fxw-gap" />
        <Segmented
          label={tr('Escala', 'Scale')}
          value={String(scale)}
          options={SCALES.map((s) => ({ value: String(s), label: `±${s}`, title: tr(`Escala de ±${s} dB`, `±${s} dB scale`) }))}
          onChange={(v) => setScale(Number(v) as Scale)}
        />
      </div>
    </>
  );
}

const side = (controls: SlotControls, key: string, axis: Axis): NodeSide => ({ key, axis, spec: controls.spec(key)! });

function Curve({ size: { w, h }, params, scale }: { size: Size; params: Record<string, number>; scale: number }) {
  const sr = engine.sampleRate;
  const d = useMemo(() => {
    const stages = eqStages(params, sr);
    // Fuera de la escala sigue: la recorta el marco, y no una raya plana que miente.
    return curvePath(w, (t) => h / 2 - (Math.max(-90, stagesDb(stages, fromUnit(FREQ_AXIS, t), sr)) / scale) * (h / 2));
  }, [w, h, params, scale, sr]);
  return (
    <>
      <path className="plot-area" d={`${d}L${w} ${h / 2}L0 ${h / 2}Z`} />
      <path className="plot-curve" d={d} />
    </>
  );
}
