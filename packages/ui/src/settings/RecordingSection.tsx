/**
 * Ajustes → Grabación: dónde cae la toma y cómo empieza.
 *
 * Son las preferencias del grabador (`state/recorder.ts`), que se guardan
 * solas en settings.json al cambiarlas. Las mismas que tocará el menú del
 * botón Rec; aquí están todas juntas y con su explicación.
 */

import { tr } from '@orbit/core';
import { PopupButton } from '../kit';
import {
  setClickInCountIn,
  setCountInBars,
  setRecordGrid,
  setRecordMode,
  setTrimSilence,
  useRecorderStore,
} from '../state/recorder';
import { RECORD_GRID_LABELS, RECORD_GRIDS, RECORD_MODE_LABELS, RECORD_MODES, type RecordGrid, type RecordMode } from '../state/record-plan';
import { clickInCountInHint, COUNT_IN_OPTIONS, gridHint, trimSilenceHint } from './recording-settings';

export function RecordingSection() {
  const mode = useRecorderStore((s) => s.mode);
  const grid = useRecorderStore((s) => s.grid);
  const countInBars = useRecorderStore((s) => s.countInBars);
  const clickInCountIn = useRecorderStore((s) => s.clickInCountIn);
  const trimSilence = useRecorderStore((s) => s.trimSilence);

  return (
    <>
      <h3 className="set-heading">{tr('Dónde cae la toma', 'Where the take lands')}</h3>
      <div className="set-row">
        <span className="set-label">{tr('Modo de grabación', 'Recording mode')}</span>
        <PopupButton
          label={tr('Modo de grabación', 'Recording mode')}
          classic="set-select"
          value={mode}
          options={RECORD_MODES.map((id) => ({ value: id, label: RECORD_MODE_LABELS[id].label }))}
          onChange={setRecordMode}
        />
        <span className="set-value">{RECORD_MODE_LABELS[mode].hint}</span>
      </div>
      <div className="set-row">
        <span className="set-label">{tr('Ajustar el inicio a', 'Snap the start to')}</span>
        <PopupButton
          label={tr('Rejilla del inicio de la toma', 'Take start grid')}
          classic="set-select"
          value={grid}
          options={RECORD_GRIDS.map((id) => ({ value: id, label: RECORD_GRID_LABELS[id] }))}
          onChange={setRecordGrid}
        />
        <span className="set-value">{gridHint(grid)}</span>
      </div>

      <h3 className="set-heading">{tr('Antes y después de la toma', 'Before and after the take')}</h3>
      <div className="set-row">
        <span className="set-label">{tr('Cuenta atrás', 'Count-in')}</span>
        <PopupButton
          label={tr('Compases de cuenta atrás', 'Count-in bars')}
          classic="set-select"
          value={countInBars}
          options={COUNT_IN_OPTIONS.map(({ bars, label }) => ({ value: bars, label }))}
          onChange={setCountInBars}
        />
        <span className="set-value">
          {tr(
            'Lo que cantes durante la cuenta atrás también se graba (para entrar antes del 1).',
            'Whatever you sing during the count-in is recorded too (so you can come in before the 1).',
          )}
        </span>
      </div>
      <div className="set-row">
        <span className="set-label">{tr('Clic en la cuenta atrás', 'Click during count-in')}</span>
        <button
          className={`set-toggle${clickInCountIn ? ' on' : ''}`}
          role="switch"
          aria-label={tr('Clic en la cuenta atrás', 'Click during count-in')}
          aria-checked={clickInCountIn}
          disabled={countInBars === 0}
          onClick={() => setClickInCountIn(!clickInCountIn)}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">{clickInCountInHint(clickInCountIn, countInBars)}</span>
      </div>
      <div className="set-row">
        <span className="set-label">{tr('Recortar silencio final', 'Trim trailing silence')}</span>
        <button
          className={`set-toggle${trimSilence ? ' on' : ''}`}
          role="switch"
          aria-label={tr('Recortar silencio final', 'Trim trailing silence')}
          aria-checked={trimSilence}
          onClick={() => setTrimSilence(!trimSilence)}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">{trimSilenceHint(trimSilence)}</span>
      </div>
    </>
  );
}
