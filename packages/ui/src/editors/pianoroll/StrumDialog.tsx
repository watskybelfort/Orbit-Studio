/** Strum: abre las notas de un acorde como la mano sobre las cuerdas. */

import { formatPercent, formatSeconds, tr, type StrumOptions } from '@orbit/core';
import { Knob } from '../../widgets/Knob';
import { ToolPanel, useLiveSettings } from './ToolPanel';

interface StrumSettings {
  direction: StrumOptions['direction'];
  /** De la primera nota a la última, en segundos: una mano va igual de rápida a cualquier tempo. */
  seconds: number;
  tension: number;
}

const DEFAULTS: StrumSettings = { direction: 'up', seconds: 0.05, tension: 0 };
/** Los últimos aceptados: el acorde siguiente suele ir igual. */
let last = DEFAULTS;

const DIRECTIONS: { id: StrumOptions['direction']; label: string; hint: string }[] = [
  { id: 'up', label: tr('Hacia arriba', 'Up'), hint: tr('De la nota grave a la aguda', 'From the lowest note to the highest') },
  { id: 'down', label: tr('Hacia abajo', 'Down'), hint: tr('De la aguda a la grave', 'From the highest note to the lowest') },
];

export interface StrumDialogProps {
  tempo: number;
  count: number;
  /** Alguna empieza a la vez que otra: si no, no hay acorde que abrir. */
  hasChords: boolean;
  onPreview: (opts: StrumOptions) => void;
  onAccept: () => void;
  onCancel: () => void;
}

export function StrumDialog({ tempo, count, hasChords, onPreview, onAccept, onCancel }: StrumDialogProps) {
  const [settings, set] = useLiveSettings(last, (s: StrumSettings) =>
    onPreview({ direction: s.direction, spread: (s.seconds * tempo) / 60, tension: s.tension }),
  );
  return (
    <ToolPanel
      title="Strum"
      count={count}
      notice={hasChords ? null : tr('Abre acordes, y aquí no hay dos notas que empiecen a la vez.', 'It opens up chords, and no two notes here start together.')}
      onReset={() => set(DEFAULTS)}
      onAccept={() => {
        last = settings;
        onAccept();
      }}
      onCancel={onCancel}
    >
      <div className="pr-arp-choice" role="group" aria-label={tr('Dirección', 'Direction')}>
        {DIRECTIONS.map((d) => (
          <button
            key={d.id}
            className={`tbtn${settings.direction === d.id ? ' active' : ''}`}
            aria-pressed={settings.direction === d.id}
            title={d.hint}
            onClick={() => set({ ...settings, direction: d.id })}
          >
            {d.label}
          </button>
        ))}
      </div>
      <div className="pr-arp-knobs">
        <Knob
          value={settings.seconds}
          min={0.005}
          max={0.4}
          defaultValue={DEFAULTS.seconds}
          curve="exp"
          label={tr('Tiempo', 'Time')}
          tip={tr('Lo que tarda la mano en pasar de la primera nota a la última', 'How long the hand takes from the first note to the last')}
          size={34}
          format={formatSeconds}
          onChange={(seconds) => set({ ...settings, seconds })}
        />
        <Knob
          value={settings.tension}
          min={-1}
          max={1}
          defaultValue={0}
          label={tr('Tensión', 'Tension')}
          tip={tr('A la derecha la mano acelera y las últimas salen juntas; a la izquierda, las primeras', 'To the right the hand speeds up and the last ones come out together; to the left, the first ones')}
          size={34}
          format={(v) => formatPercent(v, { signed: true })}
          onChange={(tension) => set({ ...settings, tension })}
        />
      </div>
    </ToolPanel>
  );
}
