/**
 * El tamaño de la interfaz. Se aplica al soltar: hacerlo mientras se arrastra movía el
 * propio deslizador debajo del puntero.
 */

import { formatPercent, tr } from '@orbit/core';
import { useRef, useState } from 'react';
import { Slider } from '../kit';
import { UI_SCALE_DEFAULT, UI_SCALE_MAX, UI_SCALE_MIN } from '../theme/ui-scale';

export function ScaleSlider({ scale, onChange }: { scale: number; onChange: (scale: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const latest = useRef(scale);
  return (
    <Slider
      label={tr('Tamaño de interfaz', 'Interface size')}
      min={UI_SCALE_MIN}
      max={UI_SCALE_MAX}
      step={0.05}
      factory={UI_SCALE_DEFAULT}
      value={draft ?? scale}
      format={(v) => formatPercent(v)}
      onChange={(v) => {
        latest.current = v;
        setDraft(v);
      }}
      onCommit={() => {
        setDraft(null);
        onChange(latest.current);
      }}
      classic={{ after: <span className="set-value">{formatPercent(scale)}</span> }}
    />
  );
}
