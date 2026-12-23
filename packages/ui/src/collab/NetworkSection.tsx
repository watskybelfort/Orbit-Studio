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

import type { CSSProperties } from 'react';
import { tr } from '@orbit/core';
import { Button, ListGroup, ListRow, SwitchRow } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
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
  const soft = useUiStyle() === 'soft';

  const canInvite = roomCode !== null && inviteUrl !== '';
  const inviteHint = canInvite
    ? tr('Le llega un aviso con el botón de entrar', 'They get a notice with a button to join')
    : tr('Primero crea una sala o entra en una', 'First create a room or join one');

  const heading = { title: 'collab-heading', note: 'collab-note' };
  const invite = (who: Parameters<typeof invitePerson>[0]) => (
    <Button
      look="tint"
      size={soft ? 'sm' : undefined}
      classic="collab-btn primary"
      disabled={!canInvite}
      title={inviteHint}
      onClick={() => void invitePerson(who, roomCode ?? '', inviteUrl)}
    >
      {tr('Invitar', 'Invite')}
    </Button>
  );
  const nobody = tr(
    'Nadie más por aquí. Aparecerán los que tengan Orbit abierto en esta red y hayan activado «Que me vean».',
    'Nobody else around. People with Orbit open on this network who turned on “Let others see me” will show up here.',
  );
  const about = tr(
    'Escuchar está siempre: las invitaciones te llegan aunque no te anuncies. Anunciarte manda tu nombre a la red local para que los demás puedan invitarte.',
    'Listening is always on: invites reach you even if you don’t announce yourself. Announcing sends your name to the local network so others can invite you.',
  );
  const unavailable =
    error !== null
      ? tr(
          `El descubrimiento no está disponible aquí (${error}). Las invitaciones directas pueden seguir funcionando.`,
          `Discovery is not available here (${error}). Direct invites may still work.`,
        )
      : null;

  const nearby = peers.map((peer) => {
    const known = isFriend(friends, peer.id);
    const befriend = (
      <Button
        size={soft ? 'sm' : undefined}
        classic="collab-btn"
        disabled={known}
        title={known ? tr('Ya está en tus amigos', 'Already in your friends') : tr('Guardarlo para invitarle otro día sin buscarlo', 'Save them to invite another day without searching')}
        onClick={() => void addFriend({ id: peer.id, name: peer.name, address: peer.address })}
      >
        {known ? tr('Amigo ✓', 'Friend ✓') : tr('+ Amigo', '+ Friend')}
      </Button>
    );
    return soft ? (
      <ListRow key={peer.id} tile={<Face name={peer.name} />} label={peer.name} detail={peer.address}>
        {befriend}
        {invite(peer)}
      </ListRow>
    ) : (
      <li key={peer.id} className="net-row">
        <span className="net-name" title={peer.address}>{peer.name}</span>
        <span className="net-addr">{peer.address}</span>
        {befriend}
        {invite(peer)}
      </li>
    );
  });
  const saved = friends.map((friend) => {
    const online = peers.some((p) => p.id === friend.id);
    const where = online ? tr('en la red', 'on the network') : friend.address;
    const forget = (
      <Button size={soft ? 'sm' : undefined} classic="collab-btn" title={tr('Quitarlo de tus amigos', 'Remove from your friends')} onClick={() => void forgetFriend(friend.id)}>
        {tr('Quitar', 'Remove')}
      </Button>
    );
    return soft ? (
      <ListRow key={friend.id} tile={<Face name={friend.name} on={online} />} label={friend.name} detail={where}>
        {forget}
        {invite(friend)}
      </ListRow>
    ) : (
      <li key={friend.id} className="net-row">
        <span className="net-name" title={friend.address}>
          <span className={`collab-dot ${online ? 'online' : ''}`} />
          {friend.name}
        </span>
        <span className="net-addr">{where}</span>
        {forget}
        {invite(friend)}
      </li>
    );
  });

  return (
    <>
      <ListGroup
        title={tr('Gente en la red', 'People on the network')}
        classic={{ title: 'collab-heading' }}
        note={
          <>
            {peers.length === 0 && nobody} {about}
          </>
        }
        error={soft ? unavailable : undefined}
      >
        <SwitchRow
          label={tr('Que me vean en esta red', 'Let others see me on this network')}
          checked={announcing}
          disabled={!listening}
          title={tr('Manda tu nombre a la red local para que te encuentren', 'Broadcasts your name on the local network so others can find you')}
          onChange={(on) => void setAnnouncing(on, userName)}
          classic={{ row: 'collab-check' }}
        />
        {soft ? (
          nearby
        ) : (
          <>
            <p className="collab-note">{about}</p>
            {unavailable && <p className="collab-warn">{unavailable}</p>}
            {peers.length === 0 ? <p className="collab-note">{nobody}</p> : <ul className="net-list">{nearby}</ul>}
          </>
        )}
      </ListGroup>

      {friends.length > 0 && (
        <ListGroup title={tr('Amigos', 'Friends')} classic={heading}>
          {soft ? saved : <ul className="net-list">{saved}</ul>}
        </ListGroup>
      )}

      {notice !== null && (
        <p className={soft ? 'o-say' : 'collab-note net-notice'} role="status">
          {notice}
        </p>
      )}
    </>
  );
}

/** Una persona: su inicial sobre su color. `on`: está conectada. */
export function Face({ name, color, on }: { name: string; color?: string; on?: boolean }) {
  return (
    <span className="collab-face" style={color ? ({ '--who': color } as CSSProperties) : undefined} data-on={on || undefined} aria-hidden="true">
      {[...name.trim()][0]?.toUpperCase() ?? '?'}
    </span>
  );
}
