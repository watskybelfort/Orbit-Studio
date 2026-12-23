/**
 * Invitaciones caducables, dentro de "Puerta de la sala".
 *
 * La contraseña cierra la puerta pero compartirla es para siempre; esto es la
 * forma de dejar entrar a alguien SIN dársela: vale un rato, vale un número de
 * veces y se revoca.
 *
 * El token se enseña UNA vez. No es un capricho de la interfaz: el servidor
 * guarda su hash, así que no existe nadie —tampoco él— que lo pueda volver a
 * mostrar. Si se pierde, se revoca y se hace otra.
 */

import { tr, trCount } from '@orbit/core';
import { useEffect, useState } from 'react';
import { Button, Field, ListGroup, ListRow, PopupButton } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import {
  clearFreshInvite,
  createRoomInvite,
  revokeRoomInvite,
  useCollabStore,
} from './collab-state';

const MINUTE = 60_000;

const TTLS: { label: string; ms: number }[] = [
  { label: tr('15 minutos', '15 minutes'), ms: 15 * MINUTE },
  { label: tr('1 hora', '1 hour'), ms: 60 * MINUTE },
  { label: tr('8 horas', '8 hours'), ms: 8 * 60 * MINUTE },
  { label: tr('1 día', '1 day'), ms: 24 * 60 * MINUTE },
];

const USES: { label: string; n: number }[] = [
  { label: tr('una persona', 'one person'), n: 1 },
  { label: tr('hasta 3', 'up to 3'), n: 3 },
  { label: tr('hasta 10', 'up to 10'), n: 10 },
];

/** "en 42 min" / "en 3 h" / "caducada". */
function whenLeft(expiresAt: number, now: number): string {
  const ms = expiresAt - now;
  if (ms <= 0) return tr('caducada', 'expired');
  const min = Math.round(ms / MINUTE);
  if (min < 60) return `${min} min`;
  const hours = Math.round(min / 60);
  return hours < 48 ? `${hours} h` : tr(`${Math.round(hours / 24)} días`, `${Math.round(hours / 24)} days`);
}

export interface InvitesBlockProps {
  /** Solo el productor crea y revoca (el servidor lo hace cumplir igual). */
  canManage: boolean;
  /** La sala tiene contraseña: sin puerta, una invitación no significa nada. */
  roomProtected: boolean;
}

export function InvitesBlock({ canManage, roomProtected }: InvitesBlockProps) {
  const invites = useCollabStore((s) => s.invites);
  const fresh = useCollabStore((s) => s.freshInvite);
  const soft = useUiStyle() === 'soft';
  const [ttl, setTtl] = useState(TTLS[1]!.ms);
  const [uses, setUses] = useState(1);
  const [copied, setCopied] = useState(false);
  /** Reloj propio: la cuenta atrás tiene que bajar sola, no al re-renderizar. */
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  if (!canManage) return null;

  const lasts = (
    <PopupButton
      label={tr('Cuánto vale', 'How long it lasts')}
      classic="collab-input"
      value={ttl}
      options={TTLS.map((t) => ({ value: t.ms, label: tr(`Caduca en ${t.label}`, `Expires in ${t.label}`) }))}
      onChange={setTtl}
    />
  );
  const people = (
    <PopupButton
      label={tr('Cuánta gente puede usarla', 'How many people can use it')}
      classic="collab-input"
      value={uses}
      options={USES.map((u) => ({ value: u.n, label: tr(`Para ${u.label}`, `For ${u.label}`) }))}
      onChange={setUses}
    />
  );
  const create = (
    <Button look="tint" classic="collab-btn primary" onClick={() => createRoomInvite(ttl, uses)}>
      {tr('Crear', 'Create')}
    </Button>
  );
  const about = roomProtected ? (
    <>
      {tr('Una invitación deja entrar ', 'An invite lets someone in ')}<b>{tr('sin dar la contraseña', 'without giving out the password')}</b>{tr(': caduca sola y se gasta.', ': it expires on its own and gets used up.')}
    </>
  ) : (
    tr(
      'Ponle contraseña a la sala para poder invitar: sin puerta, entra quien sepa el código y una invitación no añadiría nada.',
      'Set a room password to be able to invite: without a door, anyone who knows the code gets in and an invite would add nothing.',
    )
  );
  const once = (
    <>
      {tr('Cópiala ahora: ', 'Copy it now: ')}<b>{tr('no se puede volver a ver', 'it cannot be shown again')}</b>{tr(' (el servidor solo guarda su huella).', ' (the server only keeps its fingerprint).')}
    </>
  );
  const token = fresh && (
    <>
      <Field label={tr('Invitación', 'Invite')} classic="collab-input invite-token" className="collab-grow" readOnly value={fresh.token} />
      <Button
        classic="collab-btn"
        onClick={() => {
          void navigator.clipboard
            .writeText(fresh.token)
            .then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => {
              // Sin portapapeles el token queda a la vista para copiarlo a mano.
            });
        }}
      >
        {copied ? tr('¡Copiado!', 'Copied!') : tr('Copiar', 'Copy')}
      </Button>
      <Button classic="collab-btn" onClick={clearFreshInvite}>
        {tr('Hecho', 'Done')}
      </Button>
    </>
  );
  const alive = invites.map((invite) => ({
    id: invite.id,
    uses: trCount(invite.uses, 'uso', 'usos', 'use', 'uses'),
    left: whenLeft(invite.expiresAt, now),
    revoke: (
      <Button look="danger" size={soft ? 'sm' : undefined} classic="collab-btn danger" onClick={() => revokeRoomInvite(invite.id)} title={tr('Deja de valer ahora mismo', 'Stops working right now')}>
        {tr('Revocar', 'Revoke')}
      </Button>
    ),
  }));

  if (soft) {
    return (
      <ListGroup title={tr('Invitaciones', 'Invites')} bare={!roomProtected} note={fresh ? once : about}>
        {roomProtected && (
          <>
            <div className="o-cell collab-wrap">
              {lasts}
              {people}
              {create}
            </div>
            {token && <div className="o-cell">{token}</div>}
            {alive.map((i) => (
              <ListRow key={i.id} label={i.uses} detail={i.left}>
                {i.revoke}
              </ListRow>
            ))}
          </>
        )}
      </ListGroup>
    );
  }
  return (
    <>
      <h3 className="collab-heading">{tr('Invitaciones', 'Invites')}</h3>
      <p className="collab-note">{about}</p>
      {roomProtected && (
        <>
          <div className="collab-row">
            {lasts}
            {people}
            {create}
          </div>
          {token && (
            <div className="collab-error-box net-invite">
              <p className="collab-note">{once}</p>
              <div className="collab-row">{token}</div>
            </div>
          )}
          {alive.length === 0 ? (
            <p className="collab-note">{tr('No hay invitaciones vivas.', 'No active invites.')}</p>
          ) : (
            <ul className="net-list">
              {alive.map((i) => (
                <li key={i.id} className="net-row">
                  <span className="net-name">{i.uses}</span>
                  <span className="net-addr">{i.left}</span>
                  {i.revoke}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
