/**
 * Lo de en medio de la ventana. Un efecto con gráfica pone la suya; los demás, su
 * perilla principal en grande y sus opciones a la vista (91 §PLG-15).
 */

import { isKnownEffect, paramLabel, paramOptionLabel, tr, type ParamSpec } from '@orbit/core';
import { AutotunePanel } from '../../editors/autotune';
import { EqAnalyzer, TrackSpectrum } from '../../editors/mixer/Analyzers';
import { PopupButton, Segmented } from '../../kit';
import { store } from '../../state/app';
import { paramCommand } from '../../editors/fx-chain/chain-address';
import type { RenderParam } from '../PluginWindow';
import type { SlotKind, SlotView } from '../use-slot';
import { PluginOwnView } from './PluginOwnView';
import { Sidechain } from './Sidechain';

export interface BodyProps {
  view: SlotView;
  kind: SlotKind;
  hero?: string;
  param: RenderParam;
}

export function FxBody({ view, kind, hero, param }: BodyProps) {
  const { slot, at, track } = view;
  // La entrada no se reproduce, se graba: ni espectro de lo que suena, ni vista de
  // plugin, ni otra pista que la mande.
  const plays = at.chain !== 'input';
  const main = kind.specs.find((s) => s.key === hero);
  const options = kind.specs.filter((s) => s.options);

  if (slot.kind === 'autotune') return <AutotunePanel {...at} framed />;
  if (!isKnownEffect(slot.kind)) {
    return (
      <p className="fxw-note">
        {tr(
          'Esta versión de Orbit no lo conoce: el sonido pasa sin cambios y al guardar no se pierde. Para usarlo, actualiza Orbit.',
          'This version of Orbit doesn’t know it: the sound passes through unchanged and saving keeps it. To use it, update Orbit.',
        )}
      </p>
    );
  }
  if (kind.missing) {
    return (
      <p className="fxw-note">
        {tr('Plugin no encontrado:', 'Plugin not found:')} {slot.pluginId ?? tr('(sin id)', '(no id)')}
      </p>
    );
  }
  return (
    <>
      {slot.kind === 'eq' && at.chain === 'insert' && <EqAnalyzer trackIndex={at.trackIndex} slotIndex={at.slotIndex} />}
      {slot.kind === 'analyzer' && plays && <TrackSpectrum trackIndex={track} />}
      {kind.plugin && plays && <PluginOwnView at={at} plugin={kind.plugin} />}
      {main && <div className="fxw-hero">{param(main, 88)}</div>}
      {(options.length > 0 || slot.kind === 'compressor') && (
        <div className="fxw-options">
          {options.map((spec) => <Option key={spec.key} spec={spec} view={view} name={kind.name} />)}
          {slot.kind === 'compressor' && plays && <Sidechain at={at} source={slot.sidechainSource} />}
        </div>
      )}
    </>
  );
}

/** Pocas y cortas, todas a la vista; si no, una lista. */
const SEGMENTS = 4;

/** Una opción (LP / HP / BP, ping-pong…): se elige, no se gira. */
export function Option({ spec, view: { slot, at }, name }: { spec: ParamSpec; view: SlotView; name: string }) {
  const labels = (spec.options ?? []).map(paramOptionLabel);
  const value = Math.min(labels.length - 1, Math.max(0, Math.round(slot.params[spec.key] ?? spec.default)));
  const label = paramLabel(spec.label);
  const choose = (v: number): void => void store.dispatch(paramCommand(at, spec.key, v), { label: `${name}: ${label}` });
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
