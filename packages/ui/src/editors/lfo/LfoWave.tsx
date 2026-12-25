/**
 * La onda de un LFO, con su recorrido y su fase, y el punto por donde va mientras
 * suena. Es la misma función que mueve el parámetro en el motor.
 */

import { liveSlot } from '../canvas/sleepy-loop';
import { useEffect, useRef } from 'react';
import { LFO_SHAPES, type Lfo } from '@orbit/core';
import { lfoWave } from '@orbit/engine';
import { useUiStore } from '../../state/ui';
import { WAVE_H, WAVE_W, wavePath, waveSpan } from './lfo-wave';

export function LfoWave({ lfo }: { lfo: Lfo }) {
  const line = useRef<SVGPathElement>(null);
  const dot = useRef<SVGCircleElement>(null);
  const playing = useUiStore((s) => s.playing) && lfo.enabled;
  const shape = Math.max(0, LFO_SHAPES.indexOf(lfo.shape));
  const { rateBeats, phase, amount } = lfo;
  const at = (cycles: number) => amount * lfoWave(shape, cycles + phase);

  useEffect(() => {
    if (!playing) return;
    const span = waveSpan(shape);
    let raf = 0;
    let shown = 0;
    let slot = -1;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (liveSlot(now) === slot) return;
      slot = liveSlot(now);
      const cycles = useUiStore.getState().positionBeats / rateBeats;
      const from = Math.floor(cycles / span) * span;
      const value = (c: number) => amount * lfoWave(shape, c + phase);
      if (from !== shown) line.current?.setAttribute('d', wavePath(value, from, span));
      shown = from;
      dot.current?.setAttribute('cx', String(((cycles - from) / span) * WAVE_W));
      dot.current?.setAttribute('cy', String(WAVE_H / 2 - value(cycles) * (WAVE_H / 2 - 3)));
    };
    loop(performance.now());
    return () => cancelAnimationFrame(raf);
  }, [playing, shape, rateBeats, phase, amount]);

  return (
    <svg className="lfo-wave" viewBox={`0 0 ${WAVE_W} ${WAVE_H}`} width={WAVE_W} height={WAVE_H} aria-hidden="true">
      <path className="lfo-wave-axis" d={`M0 ${WAVE_H / 2} H${WAVE_W}`} />
      <path ref={line} d={wavePath(at, 0, waveSpan(shape))} />
      {playing && <circle ref={dot} r="3.5" />}
    </svg>
  );
}
