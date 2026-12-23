import { paramLabel, paramOptionLabel, type ParamSpec } from '@orbit/core';
import { PopupButton, Segmented } from '../../kit';
import type { SlotControls } from '../controls';

/** Pocas y cortas, todas a la vista; si no, una lista. */
const SEGMENTS = 4;

/** Una opción (LP / HP / BP, ping-pong…): se elige, no se gira. */
export function Option({ spec, controls }: { spec: ParamSpec; controls: SlotControls }) {
  const labels = (spec.options ?? []).map(paramOptionLabel);
  const value = Math.min(labels.length - 1, Math.max(0, Math.round(controls.get(spec.key))));
  const label = paramLabel(spec.label);
  const choose = (v: number): void => controls.set({ [spec.key]: v }, label);
  return (
    <div className="fxw-option">
      <span className="fxw-option-name">{label}</span>
      {labels.length <= SEGMENTS ? (
        <Segmented label={label} value={String(value)} options={labels.map((l, i) => ({ value: String(i), label: l }))} onChange={(v) => choose(Number(v))} />
      ) : (
        <PopupButton label={label} value={value} options={labels.map((l, i) => ({ value: i, label: l }))} onChange={choose} />
      )}
    </div>
  );
}
