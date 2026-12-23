/**
 * Lo de en medio de la ventana. Un efecto con gráfica pone la suya; los demás, su
 * perilla principal en grande y sus opciones a la vista (91 §PLG-15).
 */

import { isKnownEffect, tr } from '@orbit/core';
import { AutotunePanel } from '../../editors/autotune';
import { TrackSpectrum } from '../../editors/mixer/Analyzers';
import type { SlotControls } from '../controls';
import type { EqBand } from '../curves/eq-bands';
import type { RenderParam } from '../PluginWindow';
import type { SlotKind, SlotView } from '../use-slot';
import { DynamicsBody } from './DynamicsBody';
import { EqBody } from './EqBody';
import { Option } from './Option';
import { PluginOwnView } from './PluginOwnView';
import { LISTENS, Sidechain } from './Sidechain';

export interface BodyProps {
  view: SlotView;
  kind: SlotKind;
  hero?: string;
  param: RenderParam;
  controls: SlotControls;
  params: Record<string, number>;
  /** Las bandas del EQ y la que se está tocando. */
  bands: readonly EqBand[];
  band: EqBand | undefined;
  onBand: (id: string) => void;
}

export function FxBody({ view, kind, hero, param, controls, params, bands, band, onBand }: BodyProps) {
  const { slot, at, track } = view;
  // La entrada no se reproduce, se graba: ni espectro de lo que suena, ni vista de
  // plugin, ni otra pista que la mande.
  const plays = at.chain !== 'input';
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
  if (band) return <EqBody controls={controls} params={params} bands={bands} band={band} onBand={onBand} live={plays ? slot.id : null} />;
  const dynamics = slot.kind === 'compressor' || slot.kind === 'limiter' || slot.kind === 'gate' ? slot.kind : null;
  const listens = plays && LISTENS.has(slot.kind);
  return (
    <>
      {dynamics && <DynamicsBody kind={dynamics} id={slot.id} controls={controls} params={params} />}
      {slot.kind === 'analyzer' && plays && <TrackSpectrum trackIndex={track} />}
      {kind.plugin && plays && <PluginOwnView at={at} plugin={kind.plugin} />}
      {hero && <div className="fxw-hero">{param(hero, 88)}</div>}
      {(options.length > 0 || listens) && (
        <div className="fxw-options">
          {options.map((spec) => <Option key={spec.key} spec={spec} controls={controls} />)}
          {listens && <Sidechain at={at} source={slot.sidechainSource} />}
        </div>
      )}
    </>
  );
}
