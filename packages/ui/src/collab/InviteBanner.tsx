/**
 * Aviso de invitación entrante.
 *
 * Lo importante es lo que NO hace: no entra en la sala. Unirse reemplaza el
 * proyecto abierto por el de la sala, así que la decisión no puede tomarla un
 * paquete que llega por la red — solo se enseña quién invita y a qué, y hay un
 * botón.
 *
 * El nombre de quien invita viene de fuera y se pinta como texto (React lo
 * escapa) y ya llega saneado del main: sin controles y acotado.
 */

import { tr } from '@orbit/core';
import { formatRoomCode } from '@orbit/collab';
import { joinRoom, joinRoomWithInvite } from './collab-state';
import { dismissInvite, useNetworkStore } from './network-state';

export interface InviteBannerProps {
  /** Con qué nombre entrarías si aceptas. */
  userName: string;
}

export function InviteBanner({ userName }: InviteBannerProps) {
  const invite = useNetworkStore((s) => s.invite);
  if (invite === null) return null;

  return (
    <div className="collab-error-box net-invite">
      <p className="collab-error">
        <b>{invite.name}</b>{tr(' te invita a la sala ', ' invites you to room ')}<b>{formatRoomCode(invite.room)}</b>.
      </p>
      <p className="collab-note">
        {tr('Al entrar, el proyecto de la sala sustituye al tuyo.', 'When you join, the room’s project replaces yours.')}{' '}
        {invite.token
          ? tr('La invitación te deja entrar sin contraseña (vale una vez y caduca).', 'The invite lets you in without a password (single use, and it expires).')
          : tr('Si la sala pide contraseña, te la pedirá después.', 'If the room needs a password, you will be asked for it next.')}
      </p>
      <div className="collab-row">
        <button
          className="collab-btn primary"
          onClick={() => {
            dismissInvite();
            if (invite.token) {
              void joinRoomWithInvite(invite.room, invite.url, userName, invite.token);
            } else {
              void joinRoom(invite.room, invite.url, userName);
            }
          }}
        >
          {tr('Unirme', 'Join')}
        </button>
        <button className="collab-btn" onClick={dismissInvite}>
          {tr('Ahora no', 'Not now')}
        </button>
      </div>
      <p className="collab-note">
        {invite.url} · {tr('desde', 'from')} {invite.address}
      </p>
    </div>
  );
}
