/** Trocear: parte las notas a un paso, con la fuerza subiendo o bajando por el camino. */

import { formatPercent, tr, type ChopOptions } from '@orbit/core';
import { Knob } from '../../widgets/Knob';
import { stepBeats, StepField, ToolPanel, useLiveSettings } from './ToolPanel';

interface ChopSettings {
  stepIdx: number;
  ramp: number;
}

const DEFAULTS: ChopSettings = { stepIdx: 0, ramp: 0 };
/** Los últimos aceptados: la nota siguiente suele ir igual. */
let last = DEFAULTS;

export interface ChopDialogProps {
  /** Paso de la rejilla del editor, para la opción «Rejilla». */
  gridStep: number;
  count: number;
  /** Lo que dura la más larga, en beats: por debajo del paso no hay nada que partir. */
  longest: number;
  onPreview: (opts: ChopOptions) => void;
  onAccept: () => void;
  onCancel: () => void;
}

export function ChopDialog({ gridStep, count, longest, onPreview, onAccept, onCancel }: ChopDialogProps) {
  const [settings, set] = useLiveSettings(last, (s: ChopSettings) => onPreview({ grid: stepBeats(s.stepIdx, gridStep), ramp: s.ramp }));
  const cuts = longest > stepBeats(settings.stepIdx, gridStep) + 1e-6;
  return (
    <ToolPanel
      title={tr('Trocear', 'Chop')}
      count={count}
      notice={cuts ? null : tr('Ninguna nota es más larga que el paso: elige uno más corto.', 'No note is longer than the step: pick a shorter one.')}
      onReset={() => set(DEFAULTS)}
      onAccept={() => {
        last = settings;
        onAccept();
      }}
      onCancel={onCancel}
    >
      <div className="pr-arp-rows">
        <StepField value={settings.stepIdx} title={tr('Lo que dura cada trozo', 'How long each piece is')} onChange={(stepIdx) => set({ ...settings, stepIdx })} />
      </div>
      <div className="pr-arp-knobs">
        <Knob
          value={settings.ramp}
          min={-1}
          max={1}
          defaultValue={0}
          label={tr('Fuerza', 'Velocity')}
          tip={tr('A la derecha los trozos van subiendo hasta la fuerza de la nota; a la izquierda, bajando desde ella', 'To the right the pieces build up to the note’s velocity; to the left, they fall away from it')}
          size={34}
          format={(v) => formatPercent(v, { signed: true })}
          onChange={(ramp) => set({ ...settings, ramp })}
        />
      </div>
    </ToolPanel>
  );
}
