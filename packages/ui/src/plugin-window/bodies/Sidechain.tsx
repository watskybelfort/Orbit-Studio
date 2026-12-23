import { UNSET, isKickName, tr, type Id } from '@orbit/core';
import { midiSourceCommand } from '../../editors/autotune/autotune-actions';
import type { SlotAddress } from '../../editors/fx-chain/chain-address';
import { PopupButton } from '../../kit';
import { store } from '../../state/app';
import { useProject } from '../../state/useProject';
import { sidechainSources } from '../sidechain-sources';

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

/** De qué canal son las notas que disparan un Bombeo, con el bombo arriba. */
export function NoteSource({ at, source }: { at: SlotAddress; source: Id | undefined }) {
  const project = useProject();
  if (at.chain === 'input') return null;
  const label = tr('Canal', 'Channel');
  const options = project.channelOrder
    .flatMap((id) => project.channels[id] ?? [])
    .filter((c) => at.chain !== 'channel' || c.id !== at.channelId)
    .map(({ id, name }) => ({ value: id, label: name, kick: isKickName(name) }))
    .sort((a, b) => Number(b.kick) - Number(a.kick));
  return (
    <div className="fxw-option">
      <span className="fxw-option-name">{label}</span>
      <PopupButton
        label={label}
        search={tr('Buscar canal', 'Search channels')}
        title={tr('Baja con cada nota de este canal, suene fuerte o flojo', 'Drops on every note of this channel, loud or soft')}
        value={source !== undefined && project.channels[source] ? source : ''}
        options={[{ value: '', label: tr('Elige un canal', 'Choose a channel') }, ...options]}
        onChange={(id) => store.dispatch(midiSourceCommand(at, id === '' ? null : id), { label: tr('Bombeo: canal que dispara', 'Bombeo: trigger channel') })}
      />
    </div>
  );
}
