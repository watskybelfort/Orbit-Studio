import { UNSET, tr } from '@orbit/core';
import type { SlotAddress } from '../../editors/fx-chain/chain-address';
import { PopupButton } from '../../kit';
import { store } from '../../state/app';
import { useProject } from '../../state/useProject';
import { sidechainSources } from '../sidechain-sources';

/** Los que escuchan a otra pista para saber cuándo actuar. */
export const LISTENS: ReadonlySet<string> = new Set(['compressor']);

const NONE = -1;

/** Qué pista manda en él: las que suenan, con el bombo arriba (PLG-27). */
export function Sidechain({ at, source }: { at: SlotAddress; source: number | undefined }) {
  const project = useProject();
  if (at.chain === 'input') return null;
  const own = at.chain === 'insert' ? at.trackIndex : NONE;
  const choose = (value: number): void => {
    // Quitarlo lleva la marca y no `undefined`: en una sala, el JSON tira lo
    // que vale `undefined` y a los demás no les llegaba el cambio.
    const sidechainSource = value === NONE ? (UNSET as unknown as number) : value;
    store.dispatch(
      at.chain === 'channel'
        ? { type: 'patchChannelEffect', channelId: at.channelId, slotIndex: at.slotIndex, patch: { sidechainSource } }
        : { type: 'patchEffect', trackIndex: at.trackIndex, slotIndex: at.slotIndex, patch: { sidechainSource } },
      { label: 'Sidechain' },
    );
  };
  const options = sidechainSources(project, own, source).map(({ track, name, kick }) => ({
    value: track,
    label: kick ? tr(`Bombo · ${track} — ${name}`, `Kick · ${track} — ${name}`) : `${track} — ${name}`,
  }));
  return (
    <div className="fxw-option">
      <span className="fxw-option-name">Sidechain</span>
      <PopupButton
        label="Sidechain"
        search={tr('Buscar pista', 'Search tracks')}
        title={tr('Qué pista manda: cuando suena, este efecto actúa', 'Which track drives it: when it plays, this effect acts')}
        value={source ?? NONE}
        options={[{ value: NONE, label: tr('Ninguno', 'None') }, ...options]}
        onChange={choose}
      />
    </div>
  );
}
