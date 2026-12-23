/**
 * Aviso: lo que acaba de pasar, en una frase, y como mucho una acción («Abrir
 * carpeta», «Deshacer»). Se va solo a los 4 s, y espera mientras se lee o se va a su
 * botón. Un error se queda hasta que se cierra.
 *
 * Dónde salen y cuántos a la vez lo dice quien los pinta.
 */

import { useEffect, useRef, useState } from 'react';
import { tr } from '@orbit/core';
import { IconCheck, IconClose, IconInfo, IconWarning } from '../icons';
import { Button, IconButton } from './Button';
import { NOTICE_MS, NoticeClock } from './notice-clock';
import './kit.css';
import './clasico.css';

export type NoticeKind = 'info' | 'success' | 'warning' | 'error';

export interface NoticeProps {
  kind?: NoticeKind;
  text: string;
  action?: { label: string; run: () => void };
  onClose: () => void;
  /** Milisegundos a la vista; 0, hasta que se cierre. */
  lasts?: number;
}

const ICON = { info: IconInfo, success: IconCheck, warning: IconWarning, error: IconWarning } as const;

export function Notice({ kind = 'info', text, action, onClose, lasts = kind === 'error' ? 0 : NOTICE_MS }: NoticeProps) {
  const Icon = ICON[kind];
  const [held, setHeld] = useState(false);
  const clock = useRef<NoticeClock>(null);
  const latest = useRef(onClose);
  latest.current = onClose;

  // Otra frase es otro aviso: el reloj empieza de nuevo.
  useEffect(() => {
    clock.current = new NoticeClock(lasts);
  }, [lasts, text]);

  useEffect(() => {
    if (held || lasts === 0) return;
    const running = clock.current!;
    const timer = setTimeout(() => latest.current(), running.run(performance.now()));
    return () => {
      clearTimeout(timer);
      running.hold(performance.now());
    };
  }, [held, lasts, text]);

  return (
    <div
      className="o-notice"
      data-kind={kind}
      role={kind === 'error' ? 'alert' : 'status'}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <Icon size={16} />
      <span className="o-notice__text">{text}</span>
      {action && (
        <Button
          look="plain"
          size="sm"
          onClick={() => {
            onClose();
            action.run();
          }}
        >
          {action.label}
        </Button>
      )}
      <IconButton size="sm" label={tr('Cerrar aviso', 'Close notification')} onClick={onClose}>
        <IconClose size={12} />
      </IconButton>
    </div>
  );
}
