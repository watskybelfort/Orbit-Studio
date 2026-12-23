/** Editor en línea de un efecto del Mixer: sus perillas, desde EFFECT_PARAMS. */

import { EFFECT_PARAMS, tr, type EffectSlot, type MixerTrack } from '@orbit/core';
import { store } from '../../state/app';
import { defaultPluginParams } from '../../state/plugin-parse';
import { usePluginsStore } from '../../state/plugins';
import { EffectPluginView } from '../../plugins/PluginView';
import { Knob } from '../../widgets/Knob';
import { channelParamOption } from '../channel/param-labels';
import { EqAnalyzer } from './Analyzers';
import { slotMergeKey, slotParamCommand, type MixerChain } from './input-chain';
import { formatParam, paramLabel } from './mixer-format';

export function EffectEditor({
  trackIndex,
  slotIndex,
  slot,
  mixer,
  chain = 'insert',
}: {
  trackIndex: number;
  slotIndex: number;
  slot: EffectSlot;
  mixer: MixerTrack[];
  /**
   * Cadena del slot. Los de ENTRADA no se automatizan (no se reproducen: se
   * graban) y no tienen analizador de EQ ni vista de plugin, que leen inserts.
   */
  chain?: MixerChain;
}) {
  const input = chain === 'input';
  // Los plugins JS declaran sus perillas en su archivo: specs del registro.
  const plugins = usePluginsStore((s) => s.plugins);
  const sources = usePluginsStore((s) => s.sources);
  const plugin = slot.kind === 'plugin' ? plugins.find((p) => p.id === slot.pluginId) : undefined;
  const specs = slot.kind === 'plugin' ? (plugin?.params ?? []) : EFFECT_PARAMS[slot.kind];
  const pluginMissing = slot.kind === 'plugin' && !plugin;
  // Vista propia del plugin: solo si el archivo declara `createView`. El
  // código NO se ejecuta aquí — viaja como texto al worker de la vista.
  const pluginSource = plugin?.view ? sources.get(plugin.id) : undefined;

  return (
    <div className="fx-editor">
      {slot.kind === 'eq' && !input && <EqAnalyzer trackIndex={trackIndex} slotIndex={slotIndex} />}
      {plugin?.view && pluginSource && !input && (
        <EffectPluginView
          pluginId={plugin.id}
          source={pluginSource}
          view={plugin.view}
          paramKeys={plugin.params.map((p) => p.key)}
          defaults={defaultPluginParams(plugin.params)}
          trackIndex={trackIndex}
          slotIndex={slotIndex}
        />
      )}
      {pluginMissing && (
        <div className="fx-warn">
          {tr('Plugin no encontrado:', 'Plugin not found:')} {slot.pluginId ?? tr('(sin id)', '(no id)')}
        </div>
      )}
      {specs.length === 0 && slot.kind !== 'compressor' && !pluginMissing && (
        <div className="fx-empty">{tr('Sin parámetros.', 'No parameters.')}</div>
      )}
      {specs.map((spec) =>
        spec.options ? (
          <div className="fx-opt" key={spec.key}>
            <select
              className="mixer-select"
              value={Math.min(
                spec.options.length - 1,
                Math.max(0, Math.round(slot.params[spec.key] ?? spec.default)),
              )}
              onChange={(e) =>
                store.dispatch(
                  slotParamCommand(chain, trackIndex, slotIndex, spec.key, Number(e.target.value)),
                  { label: tr(`Efecto: ${paramLabel(spec.label)}`, `Effect: ${paramLabel(spec.label)}`) },
                )
              }
            >
              {spec.options.map((opt, oi) => (
                <option key={opt} value={oi}>
                  {channelParamOption(opt)}
                </option>
              ))}
            </select>
            <span className="knob-label">{paramLabel(spec.label)}</span>
          </div>
        ) : (
          <Knob
            key={spec.key}
            value={slot.params[spec.key] ?? spec.default}
            min={spec.min}
            max={spec.max}
            defaultValue={spec.default}
            curve={spec.curve}
            label={paramLabel(spec.label)}
            size={30}
            format={(v) => formatParam(spec, v)}
            onChange={(v) =>
              store.dispatch(
                slotParamCommand(chain, trackIndex, slotIndex, spec.key, v),
                { mergeKey: slotMergeKey(chain, trackIndex, slotIndex, spec.key), label: paramLabel(spec.label) },
              )
            }
            // Los plugins JS declaran sus rangos fuera del registro de params:
            // sin spec, automatización y LFO no sabrían desnormalizar. Y la
            // entrada no se automatiza: no hay ParamRef de un slot de entrada.
            paramRef={
              slot.kind === 'plugin' || input
                ? undefined
                : { kind: 'effect', trackIndex, slotIndex, param: spec.key }
            }
          />
        ),
      )}
      {slot.kind === 'compressor' && !input && (
        <label className="fx-side">
          <span>Sidechain</span>
          <select
            className="mixer-select"
            value={slot.sidechainSource ?? -1}
            onChange={(e) => {
              const v = Number(e.target.value);
              store.dispatch(
                {
                  type: 'patchEffect',
                  trackIndex,
                  slotIndex,
                  patch: { sidechainSource: v < 0 ? undefined : v },
                },
                { label: 'Sidechain' },
              );
            }}
          >
            <option value={-1}>{tr('Ninguno', 'None')}</option>
            {mixer.map((t, ti) =>
              ti === 0 ? null : (
                <option key={t.id} value={ti}>
                  {ti} — {t.name}
                </option>
              ),
            )}
          </select>
        </label>
      )}
    </div>
  );
}
