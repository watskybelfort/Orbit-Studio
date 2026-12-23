/**
 * Los dos botones de la toma en marcha (PRO-08): grandes, para acertar de pie y con los
 * cascos puestos.
 */

import { tr } from '@orbit/core';
import { recordAgainFromUi, toggleRecordFromUi } from '../../state/record-gesture';
import type { RecorderPhase } from '../../state/recorder';
import './take-buttons.css';

export function TakeButtons({ phase }: { phase: RecorderPhase }) {
  if (phase === 'idle') return null;
  const saving = phase === 'saving';
  return (
    <div className="take-buttons popup" role="group" aria-label={tr('Toma en marcha', 'Take in progress')}>
      <button
        type="button"
        disabled={saving}
        onClick={recordAgainFromUi}
        title={tr('Vuelve a donde empezó y graba encima; esta queda debajo, callada (Shift+Alt+R)', 'Goes back to where it started and records on top; this one stays underneath, muted (Shift+Alt+R)')}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8a4.8 4.8 0 1 0 1.6-3.6M3 2.2v3h3" /></svg>
        {tr('Otra vez', 'Again')}
      </button>
      <button
        type="button"
        className="is-stop"
        disabled={saving}
        onClick={toggleRecordFromUi}
        title={phase === 'countin' ? tr('Cancelar la cuenta atrás (Alt+R)', 'Cancel the count-in (Alt+R)') : tr('Parar y guardar la toma (Alt+R)', 'Stop and save the take (Alt+R)')}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5" /></svg>
        {tr('Parar', 'Stop')}
      </button>
    </div>
  );
}
