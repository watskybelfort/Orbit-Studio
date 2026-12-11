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

  return (
    <>
      <h3 className="collab-heading">{tr('Invitaciones', 'Invites')}</h3>
      {!roomProtected ? (
        <p className="collab-note">
          {tr(
            'Ponle contraseña a la sala para poder invitar: sin puerta, entra quien sepa el código y una invitación no añadiría nada.',
            'Set a room password to be able to invite: without a door, anyone who knows the code gets in and an invite would add nothing.',
          )}
        </p>
      ) : (
        <>
          <p className="collab-note">
            {tr('Una invitación deja entrar ', 'An invite lets someone in ')}<b>{tr('sin dar la contraseña', 'without giving out the password')}</b>{tr(': caduca sola y se gasta.', ': it expires on its own and gets used up.')}
          </p>
          <div className="collab-row">
            <select
              className="collab-input"
              value={ttl}
              onChange={(e) => setTtl(Number(e.target.value))}
              title={tr('Cuánto vale', 'How long it lasts')}
            >
              {TTLS.map((t) => (
                <option key={t.ms} value={t.ms}>
                  {tr(`Caduca en ${t.label}`, `Expires in ${t.label}`)}
                </option>
              ))}
            </select>
            <select
              className="collab-input"
              value={uses}
              onChange={(e) => setUses(Number(e.target.value))}
              title={tr('Cuánta gente puede usarla', 'How many people can use it')}
            >
              {USES.map((u) => (
                <option key={u.n} value={u.n}>
                  {tr(`Para ${u.label}`, `For ${u.label}`)}
                </option>
              ))}
            </select>
            <button className="collab-btn primary" onClick={() => createRoomInvite(ttl, uses)}>
              {tr('Crear', 'Create')}
            </button>
          </div>

          {fresh && (
            <div className="collab-error-box net-invite">
              <p className="collab-note">
                {tr('Cópiala ahora: ', 'Copy it now: ')}<b>{tr('no se puede volver a ver', 'it cannot be shown again')}</b>{tr(' (el servidor solo guarda su huella).', ' (the server only keeps its fingerprint).')}
              </p>
              <div className="collab-row">
                <input className="collab-input invite-token" readOnly value={fresh.token} />
                <button
                  className="collab-btn"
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
                </button>
                <button className="collab-btn" onClick={clearFreshInvite}>
                  {tr('Hecho', 'Done')}
                </button>
              </div>
            </div>
          )}

          {invites.length === 0 ? (
            <p className="collab-note">{tr('No hay invitaciones vivas.', 'No active invites.')}</p>
          ) : (
            <ul className="net-list">
              {invites.map((invite) => (
                <li key={invite.id} className="net-row">
                  <span className="net-name">
                    {trCount(invite.uses, 'uso', 'usos', 'use', 'uses')}
                  </span>
                  <span className="net-addr">{whenLeft(invite.expiresAt, now)}</span>
                  <button
                    className="collab-btn danger"
                    onClick={() => revokeRoomInvite(invite.id)}
                    title={tr('Deja de valer ahora mismo', 'Stops working right now')}
                  >
                    {tr('Revocar', 'Revoke')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
