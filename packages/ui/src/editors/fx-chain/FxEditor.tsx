/**
 * Las perillas de un efecto, desplegadas bajo su fila. Las mismas en las tres
 * cadenas: salen del tipo de efecto, o del propio archivo si es un plugin.
 */

import { UNSET, effectSpecs, isKnownEffect, paramLabel, slotParamRef, tr, type EffectSlot } from '@orbit/core';
import { store } from '../../state/app';
import { defaultPluginParams } from '../../state/plugin-parse';
import { usePluginsStore, type PluginInfo } from '../../state/plugins';
import { useProject } from '../../state/useProject';
import { ChannelPluginView, EffectPluginView } from '../../plugins/PluginView';
import { ParamControl } from '../channel/ParamControl';
import { EqAnalyzer } from '../mixer/Analyzers';
import { chainOwner } from './chain-owner';
import { paramCommand, slotMergeKey, type SlotAddress } from './chain-address';

export function FxEditor({ at, slot }: { at: SlotAddress; slot: EffectSlot }) {
  const plugins = usePluginsStore((s) => s.plugins);
  const plugin = slot.kind === 'plugin' ? plugins.find((p) => p.id === slot.pluginId) : undefined;
  const missing = slot.kind === 'plugin' && !plugin;
  const specs = plugin ? plugin.params : effectSpecs(slot.kind);
  const unknown = !isKnownEffect(slot.kind);
  // La entrada no se reproduce, se graba: ni curva sobre lo que suena, ni vista
  // de plugin, ni otra pista que la mande.
  const plays = at.chain !== 'input';

  return (
    <div className="fxc-editor">
      {slot.kind === 'eq' && at.chain === 'insert' && <EqAnalyzer trackIndex={at.trackIndex} slotIndex={at.slotIndex} />}
      {plugin && plays && <PluginOwnView at={at} plugin={plugin} />}
      {missing && (
        <p className="fxc-note warn">
          {tr('Plugin no encontrado:', 'Plugin not found:')} {slot.pluginId ?? tr('(sin id)', '(no id)')}
        </p>
      )}
      {unknown && (
        <p className="fxc-note warn">
          {tr(
            'Esta versión de Orbit no lo conoce: el sonido pasa sin cambios y al guardar no se pierde. Para usarlo, actualiza Orbit.',
            'This version of Orbit doesn’t know it: the sound passes through unchanged and saving keeps it. To use it, update Orbit.',
          )}
        </p>
      )}
      {specs.length === 0 && !missing && !unknown && <p className="fxc-note">{tr('Sin parámetros.', 'No parameters.')}</p>}
      {specs.length > 0 && (
        <div className="fxc-params">
          {specs.map((spec) => (
            <ParamControl
              key={spec.key}
              spec={spec}
              value={slot.params[spec.key] ?? spec.default}
              // La columna del Mixer es estrecha: a 30 caben cuatro por fila.
              size={at.chain === 'channel' ? 34 : 30}
              onChange={(v) =>
                store.dispatch(paramCommand(at, spec.key, v), {
                  mergeKey: slotMergeKey(at, spec.key),
                  label: paramLabel(spec.label),
                })
              }
              // Un plugin declara sus rangos fuera del registro: sin spec, la
              // automatización y el LFO no sabrían entre qué valores moverse.
              paramRef={slot.kind === 'plugin' ? undefined : (slotParamRef({ ...at, slot }, spec.key) ?? undefined)}
            />
          ))}
        </div>
      )}
      {slot.kind === 'compressor' && plays && <Sidechain at={at} source={slot.sidechainSource} />}
    </div>
  );
}

/**
 * La vista que dibuja el propio plugin, si declara `createView`. Su código no se
 * ejecuta aquí: viaja como texto al worker de la vista.
 */
function PluginOwnView({ at, plugin }: { at: SlotAddress; plugin: PluginInfo }) {
  const project = useProject();
  const source = usePluginsStore((s) => s.sources).get(plugin.id);
  if (!plugin.view || !source || at.chain === 'input') return null;
  const common = {
    pluginId: plugin.id,
    source,
    view: plugin.view,
    paramKeys: plugin.params.map((p) => p.key),
    defaults: defaultPluginParams(plugin.params),
    slotIndex: at.slotIndex,
    trackIndex: chainOwner(project, at).track,
  };
  return at.chain === 'channel' ? <ChannelPluginView {...common} channelId={at.channelId} /> : <EffectPluginView {...common} />;
}

/** Qué pista manda en el compresor. */
function Sidechain({ at, source }: { at: SlotAddress; source: number | undefined }) {
  const { mixer } = useProject();
  if (at.chain === 'input') return null;
  const own = at.chain === 'insert' ? at.trackIndex : -1;
  const choose = (value: number): void => {
    // Quitarlo lleva la marca y no `undefined`: en una sala, el JSON tira lo
    // que vale `undefined` y a los demás no les llegaba el cambio.
    const sidechainSource = value < 0 ? (UNSET as unknown as number) : value;
    store.dispatch(
      at.chain === 'channel'
        ? { type: 'patchChannelEffect', channelId: at.channelId, slotIndex: at.slotIndex, patch: { sidechainSource } }
        : { type: 'patchEffect', trackIndex: at.trackIndex, slotIndex: at.slotIndex, patch: { sidechainSource } },
      { label: 'Sidechain' },
    );
  };
  return (
    <label className="fxc-side">
      <span>Sidechain</span>
      <select className="chan-select" value={source ?? -1} onChange={(e) => choose(Number(e.target.value))}>
        <option value={-1}>{tr('Ninguno', 'None')}</option>
        {mixer.map((track, i) =>
          // Ni el Master ni la propia pista, salvo que el proyecto ya la tuviera.
          i === 0 || (i === own && i !== source) ? null : (
            <option key={track.id} value={i}>
              {i} — {track.name}
            </option>
          ),
        )}
      </select>
    </label>
  );
}
