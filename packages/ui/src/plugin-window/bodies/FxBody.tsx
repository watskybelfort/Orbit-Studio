/**
 * Lo de en medio de la ventana. Un efecto con gráfica pone la suya; los demás, su
 * perilla principal en grande y sus opciones a la vista (91 §PLG-15).
 */

import type { ComponentType } from 'react';
import { hearsSidechain, isKnownEffect, tr, type EffectKind, type ParamSpec } from '@orbit/core';
import { AutotunePanel } from '../../editors/autotune';
import { TrackSpectrum } from '../../editors/mixer/Analyzers';
import type { GraphProps, SlotControls } from '../controls';
import type { EqBand } from '../curves/eq-bands';
import type { RenderParam } from '../PluginWindow';
import type { SlotKind, SlotView } from '../use-slot';
import { ClipBody } from './ClipBody';
import { DeEsserBody } from './DeEsserBody';
import { DelayBody } from './DelayBody';
import { DynamicsBody, LimiterBody } from './DynamicsBody';
import { EqBody } from './EqBody';
import { FilterBody } from './FilterBody';
import { Option } from './Option';
import { PluginOwnView } from './PluginOwnView';
import { PumpBody } from './PumpBody';
import { ReverbBody } from './ReverbBody';
import { NoteSource, Sidechain } from './Sidechain';
import { TimeBody } from './TimeBody';

/** Los que tienen gráfica. El EQ va aparte: sus perillas del pie son las de la banda elegida. */
const GRAPHS: Partial<Record<EffectKind, ComponentType<GraphProps>>> = {
  compressor: (props) => <DynamicsBody {...props} kind="compressor" />,
  gate: (props) => <DynamicsBody {...props} kind="gate" />,
  limiter: LimiterBody,
  clipper: ClipBody,
  deesser: DeEsserBody,
  autofilter: FilterBody,
  delay: DelayBody,
  reverb: ReverbBody,
  pump: PumpBody,
  timefx: TimeBody,
};

export interface BodyProps {
  view: SlotView;
  kind: SlotKind;
  /** Los parámetros a la vista: todos, o sin los que esperan detrás de «Más». */
  specs: readonly ParamSpec[];
  hero?: string;
  param: RenderParam;
  controls: SlotControls;
  params: Record<string, number>;
  /** Las bandas del EQ y la que se está tocando. */
  bands: readonly EqBand[];
  band: EqBand | undefined;
  onBand: (id: string) => void;
}

export function FxBody({ view, kind, specs, hero, param, controls, params, bands, band, onBand }: BodyProps) {
  const { slot, at, track } = view;
  // La entrada no se reproduce, se graba: ni espectro de lo que suena, ni vista de
  // plugin, ni otra pista que la mande.
  const plays = at.chain !== 'input';
  const options = specs.filter((s) => s.options);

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
  const Graph = GRAPHS[slot.kind];
  // Un Bombeo escucha según su «Disparo»: con el tempo, a nadie.
  const trigger = slot.kind === 'pump' ? Math.round(params['trigger'] ?? 0) : null;
  const listens = plays && hearsSidechain(slot.kind) && (trigger === null || trigger === 2);
  const notes = plays && trigger === 1;
  return (
    <>
      {Graph && <Graph id={slot.id} controls={controls} params={params} live={plays} />}
      {slot.kind === 'analyzer' && plays && <TrackSpectrum trackIndex={track} />}
      {kind.plugin && plays && <PluginOwnView at={at} plugin={kind.plugin} />}
      {hero && <div className="fxw-hero">{param(hero, 88)}</div>}
      {(options.length > 0 || listens || notes) && (
        <div className="fxw-options">
          {options.map((spec) => <Option key={spec.key} spec={spec} controls={controls} />)}
          {notes && <NoteSource at={at} source={slot.midiSource} />}
          {listens && <Sidechain at={at} source={slot.sidechainSource} />}
        </div>
      )}
    </>
  );
}
