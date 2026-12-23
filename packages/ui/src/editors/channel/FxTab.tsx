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
  const used = (channel.fx ?? []).filter(Boolean).length;
  return (
    <div className="chan-tab">
      <p className="chan-note">
        {tr(`Estos ${CHANNEL_SLOTS} efectos son solo de `, `These ${CHANNEL_SLOTS} effects belong only to `)}
        <b>{channel.name}</b>
        {tr(
          `: van antes de su pista de mixer, así que no tocan a los demás canales que salgan por ahí. ${used}/${CHANNEL_SLOTS} en uso.`,
          `: they come before its mixer track, so they don't touch the other channels routed there. ${used}/${CHANNEL_SLOTS} in use.`,
        )}
      </p>
      <FxChain at={{ chain: 'channel', channelId: channel.id }} />
    </div>
  );
}
