/**
 * El panel del redoble: el mismo para un paso del rack y para las notas del Piano
 * Roll. Cada cambio va al proyecto al momento y suena; quien lo abre dice sobre qué
 * notas y con qué deshacer.
 */

import { useReducer, useRef } from 'react';
import { MAX_REPEAT_PITCH, REPEAT_HITS, repeatOf, tr, type Note, type RepeatChange } from '@orbit/core';
import { Segmented } from '../../kit/Segmented';
import { Slider } from '../../kit/Slider';
import { FloatingPanel } from '../../widgets/FloatingPanel';
import { STEP } from '../rack/steps';
import { isReady, pitchText, rampText, READY_ROLLS } from './rolls';
import './rolls.css';

export interface RollPanelProps {
  at: { x: number; y: number; anchor: Element };
  /** De qué paso o de cuántas notas es. */
  title: string;
  /** La que se enseña. Con varias elegidas, el cambio va a todas. */
  note: Note;
  /** Hasta dónde puede llegar, en beats. */
  room: number;
  onChange: (change: RepeatChange) => void;
  onClose: () => void;
}

const SPANS = [1, 2, 4] as const;

export function RollPanel({ at, title, note, room, onChange, onClose }: RollPanelProps) {
  const saved = repeatOf(note);
  // Las barras mandan un cambio al soltar: cambiar un redoble es quitar la nota y
  // ponerla, y uno por fotograma llenaría la sala (`note-repeat.ts`).
  const moving = useRef<Pick<RepeatChange, 'ramp' | 'pitch'> | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const move = (change: Pick<RepeatChange, 'ramp' | 'pitch'>) => {
    moving.current = change;
    redraw();
  };
  const drop = () => {
    const change = moving.current;
    moving.current = null;
    if (change) onChange(change);
    redraw();
  };
  const roll = saved && { ...saved, ...moving.current };
  const steps = note.duration / STEP;
  const span = SPANS.find((n) => Math.abs(n - steps) < 1e-3);
  const fits = (beats: number) => beats <= room + 1e-6;
  return (
    <FloatingPanel anchor={at.anchor} x={at.x} y={at.y} title={title} onClose={onClose} className="roll-panel" notEffect>
      <div className="roll-rows">
        <span className="roll-label">{tr('Golpes', 'Hits')}</span>
        <Segmented
          label={tr('Golpes', 'Hits')}
          wide
          value={String(roll?.hits ?? 1)}
          options={REPEAT_HITS.map((n) => ({ value: String(n), label: String(n) }))}
          onChange={(v) => onChange({ hits: Number(v) })}
        />
        {roll && (
          <>
            <span className="roll-label">{tr('En', 'Over')}</span>
            <Segmented
              label={tr('Lo que ocupa', 'How long it lasts')}
              wide
              value={span === undefined ? null : String(span)}
              options={SPANS.filter((n) => fits(n * STEP)).map((n) => ({
                value: String(n),
                label: n === 1 ? tr('1 paso', '1 step') : tr(`${n} pasos`, `${n} steps`),
              }))}
              onChange={(v) => onChange({ duration: Number(v) * STEP })}
            />
            <span className="roll-label">{tr('Fuerza', 'Velocity')}</span>
            <Slider label={tr('Cómo cambia la fuerza', 'How velocity changes')} value={roll.ramp} min={-1} max={1} step={0.05} factory={0} origin={0} format={rampText} onChange={(ramp) => move({ ramp })} onCommit={drop} />
            <span className="roll-label">{tr('Tono', 'Pitch')}</span>
            <Slider label={tr('Cuánto cambia el tono', 'How far pitch moves')} value={roll.pitch} min={-MAX_REPEAT_PITCH} max={MAX_REPEAT_PITCH} step={1} factory={0} origin={0} format={pitchText} onChange={(pitch) => move({ pitch })} onCommit={drop} />
          </>
        )}
      </div>
      <div className="roll-ready" role="group" aria-label={tr('Hechos', 'Ready-made')}>
        {READY_ROLLS.filter((r) => fits(r.duration)).map((r) => (
          <button
            key={r.id}
            type="button"
            className="roll-ready__one"
            aria-pressed={isReady(note, r)}
            onClick={() => onChange({ hits: r.hits, duration: r.duration, ramp: r.ramp, pitch: r.pitch })}
          >
            <RollGlyph hits={r.hits} ramp={r.ramp} pitch={r.pitch} />
            {r.name}
          </button>
        ))}
      </div>
    </FloatingPanel>
  );
}

/** Los golpes dibujados: el alto es la fuerza, y suben o bajan con el tono. */
function RollGlyph({ hits, ramp, pitch }: { hits: number; ramp: number; pitch: number }) {
  return (
    <svg viewBox="0 0 48 16" aria-hidden="true">
      {Array.from({ length: hits }, (_, i) => {
        const along = i / Math.max(1, hits - 1);
        const h = 12 * (1 - Math.abs(ramp) * (ramp > 0 ? 1 - along : along));
        const w = Math.min(6, (48 / hits) * 0.6);
        const lift = (pitch / MAX_REPEAT_PITCH) * 8 * along;
        return <rect key={i} x={(i * 48) / hits} y={Math.max(0, 14 - h - lift)} width={w} height={h} rx={1} />;
      })}
    </svg>
  );
}
