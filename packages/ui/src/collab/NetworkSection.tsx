/**
 * "Gente en la red" y "Amigos" dentro del panel de Colaboración.
 *
 * Antes, meter a alguien en una sala era dictarle un código de seis caracteres
 * y una dirección IP. Aquí salen los que tienen Orbit abierto en la misma red,
 * se guardan como amigos y se les invita de un clic — y al otro le llega un
 * aviso con el botón de entrar.
 *
 * Invitar solo se ofrece estando DENTRO de una sala: una invitación a ningún
 * sitio no es una invitación.
 */

import { tr } from '@orbit/core';
import {
  addFriend,
  forgetFriend,
  invitePerson,
  isFriend,
  setAnnouncing,
  useNetworkStore,
} from './network-state';

export interface NetworkSectionProps {
  /** Nombre con el que te anuncias (el mismo con el que entras a las salas). */
  userName: string;
  /** Sala en la que estás, o null: sin sala no se puede invitar a nada. */
  roomCode: string | null;
  /**
   * URL con la que el invitado llega a la sala. No es "la mía": si el servidor
   * escucha en una IP concreta, un localhost en la invitación es una sala a la
   * que el otro no puede entrar.
   */
  inviteUrl: string;
}

export function NetworkSection({ userName, roomCode, inviteUrl }: NetworkSectionProps) {
  const { listening, announcing, error, peers, friends, notice } = useNetworkStore();

  const canInvite = roomCode !== null && inviteUrl !== '';
  const inviteHint = canInvite
    ? tr('Le llega un aviso con el botón de entrar', 'They get a notice with a button to join')
    : tr('Primero crea una sala o entra en una', 'First create a room or join one');

  return (
    <>
      <h3 className="collab-heading">{tr('Gente en la red', 'People on the network')}</h3>

      <label className="collab-check" title={tr('Manda tu nombre a la red local para que te encuentren', 'Broadcasts your name on the local network so others can find you')}>
        <input
          type="checkbox"
          checked={announcing}
          disabled={!listening}
          onChange={(e) => void setAnnouncing(e.target.checked, userName)}
        />
        {tr('Que me vean en esta red', 'Let others see me on this network')}
      </label>
      <p className="collab-note">
        {tr(
          'Escuchar está siempre: las invitaciones te llegan aunque no te anuncies. Anunciarte manda tu nombre a la red local para que los demás puedan invitarte.',
          'Listening is always on: invites reach you even if you don’t announce yourself. Announcing sends your name to the local network so others can invite you.',
        )}
      </p>

      {error !== null && (
        <p className="collab-warn">
          {tr(
            `El descubrimiento no está disponible aquí (${error}). Las invitaciones directas pueden seguir funcionando.`,
            `Discovery is not available here (${error}). Direct invites may still work.`,
          )}
        </p>
      )}

      {peers.length === 0 ? (
        <p className="collab-note">
          {tr(
            'Nadie más por aquí. Aparecerán los que tengan Orbit abierto en esta red y hayan activado «Que me vean».',
            'Nobody else around. People with Orbit open on this network who turned on “Let others see me” will show up here.',
          )}
        </p>
      ) : (
        <ul className="net-list">
          {peers.map((peer) => (
            <li key={peer.id} className="net-row">
              <span className="net-name" title={peer.address}>
                {peer.name}
              </span>
              <span className="net-addr">{peer.address}</span>
              <button
                className="collab-btn"
                disabled={isFriend(friends, peer.id)}
                title={
                  isFriend(friends, peer.id)
                    ? tr('Ya está en tus amigos', 'Already in your friends')
                    : tr('Guardarlo para invitarle otro día sin buscarlo', 'Save them to invite another day without searching')
                }
                onClick={() =>
                  void addFriend({ id: peer.id, name: peer.name, address: peer.address })
                }
              >
                {isFriend(friends, peer.id) ? tr('Amigo ✓', 'Friend ✓') : tr('+ Amigo', '+ Friend')}
              </button>
              <button
                className="collab-btn primary"
                disabled={!canInvite}
                title={inviteHint}
                onClick={() => void invitePerson(peer, roomCode ?? '', inviteUrl)}
              >
                {tr('Invitar', 'Invite')}
              </button>
            </li>
          ))}
        </ul>
      )}

      {friends.length > 0 && (
        <>
          <h3 className="collab-heading">{tr('Amigos', 'Friends')}</h3>
          <ul className="net-list">
            {friends.map((friend) => {
              const online = peers.some((p) => p.id === friend.id);
              return (
                <li key={friend.id} className="net-row">
                  <span className="net-name" title={friend.address}>
                    <span className={`collab-dot ${online ? 'online' : ''}`} />
                    {friend.name}
                  </span>
                  <span className="net-addr">{online ? tr('en la red', 'on the network') : friend.address}</span>
                  <button
                    className="collab-btn"
                    title={tr('Quitarlo de tus amigos', 'Remove from your friends')}
                    onClick={() => void forgetFriend(friend.id)}
                  >
                    {tr('Quitar', 'Remove')}
                  </button>
                  <button
                    className="collab-btn primary"
                    disabled={!canInvite}
                    title={inviteHint}
                    onClick={() => void invitePerson(friend, roomCode ?? '', inviteUrl)}
                  >
                    {tr('Invitar', 'Invite')}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {notice !== null && <p className="collab-note net-notice">{notice}</p>}
    </>
  );
}
