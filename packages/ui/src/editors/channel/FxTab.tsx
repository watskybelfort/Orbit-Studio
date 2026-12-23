/**
 * Pestaña "Efectos": los cuatro inserts PROPIOS del canal (`Channel.fx`).
 *
 * Suenan entre las voces y la pista de mixer, y el volumen/pan del canal va
 * después de la cadena. Eso es lo que permite bajarle el reverb a UN sonido
 * sin gastar un insert del mixer ni arrastrar a los demás canales que
 * compartan pista.
 *
 * La lista es la misma que la del Mixer (`fx-chain/FxChain.tsx`): aquí solo se
 * dice de quién son estos efectos.
 */

import { CHANNEL_SLOTS, tr, type Channel } from '@orbit/core';
import { FxChain } from '../fx-chain/FxChain';

export function FxTab({ channel }: { channel: Channel }) {
  return (
    <div className="chan-tab">
      <p className="chan-note">
        {tr('Los efectos de aquí son solo de ', 'The effects here belong only to ')}
        <b>{channel.name}</b>
        {tr(
          `: van antes de su pista del Mixer y no tocan a los demás canales que salgan por ahí. Caben ${CHANNEL_SLOTS}.`,
          `: they come before its Mixer track and don't touch the other channels routed there. Up to ${CHANNEL_SLOTS} fit.`,
        )}
      </p>
      <FxChain at={{ chain: 'channel', channelId: channel.id }} />
    </div>
  );
}
