import { UNSET, tr } from '@orbit/core';
import type { SlotAddress } from '../../editors/fx-chain/chain-address';
import { PopupButton } from '../../kit';
import { store } from '../../state/app';
import { useProject } from '../../state/useProject';

/** Qué pista manda en el compresor. */
export function Sidechain({ at, source }: { at: SlotAddress; source: number | undefined }) {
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
