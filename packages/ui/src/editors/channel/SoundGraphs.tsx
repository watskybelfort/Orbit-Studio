/** Las gráficas del sonido de un canal: envolvente, filtro y LFO, con sus nodos. */

import { formatParamValue, paramLabel, tr } from '@orbit/core';
import { engine } from '../../state/app';
import type { SlotControls } from '../../plugin-window/controls';
import { FILTER_DB, FILTER_DB_MARKS, RESONANCE_AXIS } from '../../plugin-window/curves/filter';
import { curvePath, FREQ_AXIS, FREQ_MARKS, fromUnit, toUnit, type Axis } from '../../plugin-window/plot/axes';
import { Plot, PlotGrid, PlotNode } from '../../plugin-window/plot/Plot';
import { envelopeAt, envelopeAxes, LFO_SECONDS, voiceFilterDb, voiceLfo } from './sound-curves';

const LEVEL: Axis = { min: 0, max: 1, to: (v) => 0.06 + v * 0.8, from: (t) => (t - 0.06) / 0.8, step: 0.01 };
/** El LFO va arriba y abajo del centro. */
const SWING: Axis = { min: 0, max: 1, to: (v) => 0.5 + v * 0.42, from: (t) => (t - 0.5) / 0.42, step: 0.01 };

const say = (c: SlotControls, key: string): string => `${paramLabel(c.spec(key)!.label)} ${formatParamValue(c.spec(key)!, c.get(key))}`;

/** `mod` para la segunda envolvente: `modAttack`, `modDecay`… */
export function EnvelopeGraph({ controls: c, prefix = '' }: { controls: SlotControls; prefix?: '' | 'mod' }) {
  const key = (name: string): string => (prefix ? `${prefix}${name[0]!.toUpperCase()}${name.slice(1)}` : name);
  const [a, d, s, r] = ['attack', 'decay', 'sustain', 'release'].map(key) as [string, string, string, string];
  const specs = { attack: c.spec(a)!, decay: c.spec(d), sustain: c.spec(s), release: c.spec(r)! };
  const axes = envelopeAxes(specs, c.get(a));
  // «No cae» en el tope del sampler: se queda arriba.
  const falls = specs.decay !== undefined && !(specs.decay.off === 'max' && c.get(d) >= specs.decay.max);
  const at = envelopeAt(falls ? axes : { attack: axes.attack, release: axes.release }, {
    attack: c.get(a),
    ...(falls ? { decay: c.get(d) } : null),
    sustain: specs.sustain ? c.get(s) : falls ? 0 : 1,
    release: c.get(r),
  });
  return (
    <Plot label={prefix ? tr('Envolvente de modulación', 'Mod envelope') : tr('Envolvente', 'Envelope')}>
      {({ w, h }) => {
        const line = curvePath(w, (t) => (1 - toUnit(LEVEL, at(t))) * h);
        const floor = (1 - toUnit(LEVEL, 0)) * h;
        return (
          <>
            <path className="plot-area" d={`${line}L${w} ${floor}L0 ${floor}Z`} />
            <path className="plot-curve" d={line} />
            <PlotNode controls={c} name={paramLabel(specs.attack.label)} text={say(c, a)} x={{ key: a, axis: axes.attack, spec: specs.attack }} at={{ y: toUnit(LEVEL, 1) }} />
            {axes.decay && specs.decay && (
              <PlotNode
                controls={c}
                name={paramLabel(specs.decay.label)}
                text={specs.sustain ? `${say(c, d)} · ${say(c, s)}` : say(c, d)}
                x={{ key: d, axis: axes.decay, spec: specs.decay }}
                {...(specs.sustain ? { y: { key: s, axis: LEVEL, spec: specs.sustain } } : { at: { y: toUnit(LEVEL, falls ? 0 : 1) } })}
              />
            )}
            <PlotNode controls={c} name={paramLabel(specs.release.label)} text={say(c, r)} x={{ key: r, axis: axes.release, spec: specs.release }} at={{ y: toUnit(LEVEL, 0) }} />
          </>
        );
      }}
    </Plot>
  );
}

export function FilterGraph({ controls: c }: { controls: SlotControls }) {
  const cutoff = c.spec('cutoff')!;
  const resonance = c.spec('resonance');
  const type = c.spec('filterType') ? c.get('filterType') : 0;
  // El Supersaw lo lleva fijo.
  const reso = resonance ? c.get('resonance') : 0.1;
  const env = c.spec('filterEnv') ? 'filterEnv' : c.spec('envAmount') ? 'envAmount' : undefined;
  return (
    <Plot label={tr('Curva del filtro', 'Filter curve')}>
      {(size) => (
        <>
          <PlotGrid size={size} x={FREQ_MARKS} y={FILTER_DB_MARKS} />
          <path
            className="plot-curve"
            d={curvePath(size.w, (t) => (1 - toUnit(FILTER_DB, Math.max(-90, voiceFilterDb(type, c.get('cutoff'), reso, fromUnit(FREQ_AXIS, t), engine.sampleRate)))) * size.h)}
          />
          <PlotNode
            controls={c}
            name={paramLabel(cutoff.label)}
            text={resonance ? `${formatParamValue(cutoff, c.get('cutoff'))} · ${say(c, 'resonance')}` : formatParamValue(cutoff, c.get('cutoff'))}
            x={{ key: 'cutoff', axis: FREQ_AXIS, spec: cutoff }}
            {...(resonance ? { y: { key: 'resonance', axis: RESONANCE_AXIS, spec: resonance } } : { at: { y: toUnit(FILTER_DB, 0) } })}
            {...(env ? { third: env } : null)}
          />
        </>
      )}
    </Plot>
  );
}

export function LfoGraph({ controls: c }: { controls: SlotControls }) {
  const amount = c.spec('lfoAmount')!;
  const off = c.get('lfoAmount') === 0;
  // Apagado se enseña igual la forma, floja: es lo que se va a oír al subirlo.
  const wave = voiceLfo(c.get('lfoShape'), c.get('lfoRate'), off ? 0.25 : c.get('lfoAmount'), c.get('lfoDelay'));
  return (
    <Plot label={tr('Onda del LFO', 'LFO wave')}>
      {(size) => (
        <g className={off ? 'is-off' : undefined}>
          <PlotGrid size={size} x={[{ at: 0.5, label: '1 s' }]} y={[{ at: 0.5, strong: true }]} />
          <path className="plot-curve" d={curvePath(size.w * 2, (t) => (0.5 - wave(t * LFO_SECONDS) * 0.42) * size.h)} transform="scale(0.5 1)" vectorEffect="non-scaling-stroke" />
          <PlotNode
            controls={c}
            name={paramLabel(amount.label)}
            text={`${formatParamValue(amount, c.get('lfoAmount'))} · ${say(c, 'lfoRate')}`}
            y={{ key: 'lfoAmount', axis: SWING, spec: amount }}
            at={{ x: 0.94 }}
            third="lfoRate"
            off={off}
          />
        </g>
      )}
    </Plot>
  );
}
