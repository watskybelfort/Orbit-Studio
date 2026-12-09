/**
 * Ajustes → Grabación: dónde cae la toma y cómo empieza.
 *
 * Son las preferencias del grabador (`state/recorder.ts`), que se guardan
 * solas en settings.json al cambiarlas. Las mismas que tocará el menú del
 * botón Rec; aquí están todas juntas y con su explicación.
 */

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
      <h3 className="set-heading">Dónde cae la toma</h3>
      <div className="set-row">
        <span className="set-label">Modo de grabación</span>
        <select
          className="set-select"
          aria-label="Modo de grabación"
          value={mode}
          onChange={(e) => setRecordMode(e.target.value as RecordMode)}
        >
          {RECORD_MODES.map((id) => (
            <option key={id} value={id}>{RECORD_MODE_LABELS[id].label}</option>
          ))}
        </select>
        <span className="set-value">{RECORD_MODE_LABELS[mode].hint}</span>
      </div>
      <div className="set-row">
        <span className="set-label">Ajustar el inicio a</span>
        <select
          className="set-select"
          aria-label="Rejilla del inicio de la toma"
          value={grid}
          onChange={(e) => setRecordGrid(e.target.value as RecordGrid)}
        >
          {RECORD_GRIDS.map((id) => (
            <option key={id} value={id}>{RECORD_GRID_LABELS[id]}</option>
          ))}
        </select>
        <span className="set-value">{gridHint(grid)}</span>
      </div>

      <h3 className="set-heading">Antes y después de la toma</h3>
      <div className="set-row">
        <span className="set-label">Cuenta atrás</span>
        <select
          className="set-select"
          aria-label="Compases de cuenta atrás"
          value={countInBars}
          onChange={(e) => setCountInBars(Number(e.target.value))}
        >
          {COUNT_IN_OPTIONS.map((option) => (
            <option key={option.bars} value={option.bars}>{option.label}</option>
          ))}
        </select>
        <span className="set-value">Lo que cantes durante la cuenta atrás también se graba (para entrar antes del 1).</span>
      </div>
      <div className="set-row">
        <span className="set-label">Clic en la cuenta atrás</span>
        <button
          className={`set-toggle${clickInCountIn ? ' on' : ''}`}
          role="switch"
          aria-label="Clic en la cuenta atrás"
          aria-checked={clickInCountIn}
          disabled={countInBars === 0}
          onClick={() => setClickInCountIn(!clickInCountIn)}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">{clickInCountInHint(clickInCountIn, countInBars)}</span>
      </div>
      <div className="set-row">
        <span className="set-label">Recortar silencio final</span>
        <button
          className={`set-toggle${trimSilence ? ' on' : ''}`}
          role="switch"
          aria-label="Recortar silencio final"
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
