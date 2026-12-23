import { chainOwner } from '../../editors/fx-chain/chain-owner';
import type { SlotAddress } from '../../editors/fx-chain/chain-address';
import { ChannelPluginView, EffectPluginView } from '../../plugins/PluginView';
import { defaultPluginParams } from '../../state/plugin-parse';
import { usePluginsStore, type PluginInfo } from '../../state/plugins';
import { useProject } from '../../state/useProject';

/**
 * La vista que dibuja el propio plugin, si declara `createView`. Su código no se
 * ejecuta aquí: viaja como texto al worker de la vista.
 */
export function PluginOwnView({ at, plugin }: { at: SlotAddress; plugin: PluginInfo }) {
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
