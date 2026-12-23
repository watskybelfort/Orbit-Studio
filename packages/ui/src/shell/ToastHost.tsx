/**
 * La pila de avisos (abajo, al centro). Solo pinta: qué se ve, en qué orden y
 * cuándo caduca lo decide `state/toasts.ts`, que se prueba sin DOM.
 */

import { tr } from '@orbit/core';
import { useMemo } from 'react';
import { dismissToast, runToastAction, useToasts, visibleToasts } from '../state/toasts';
import { IconClose } from '../icons';

const KIND_LABEL = {
  info: tr('Aviso', 'Notice'),
  success: tr('Hecho', 'Done'),
  warning: tr('Atención', 'Warning'),
  error: tr('Error', 'Error'),
} as const;

export function ToastHost() {
  const toasts = useToasts((s) => s.toasts);
  const visible = useMemo(() => visibleToasts(toasts), [toasts]);
  const waiting = toasts.length - visible.length;
  if (visible.length === 0) return null;
  return (
    <div className="toast-stack" aria-label={tr('Avisos', 'Notifications')}>
      {visible.map((t) => (
        <div
          key={t.id}
          className={`toast popup toast--${t.kind}`}
          role={t.kind === 'error' ? 'alert' : 'status'}
          aria-label={`${KIND_LABEL[t.kind]}: ${t.text}`}
        >
          <span className="toast__text">{t.text}</span>
          {t.actions.map((a, i) => (
            <button key={a.label} type="button" className="toast__action" onClick={() => runToastAction(t.id, i)}>
              {a.label}
            </button>
          ))}
          <button
            type="button"
            className="toast__close"
            aria-label={tr('Cerrar aviso', 'Close notification')}
            title={tr('Cerrar', 'Close')}
            onClick={() => dismissToast(t.id)}
          >
            <IconClose className="glyph" size={12} />
          </button>
        </div>
      ))}
      {waiting > 0 && (
        <span className="toast-stack__more">
          {waiting === 1 ? tr('Hay 1 aviso más en espera', '1 more notification waiting') : tr(`Hay ${waiting} avisos más en espera`, `${waiting} more notifications waiting`)}
        </span>
      )}
    </div>
  );
}
