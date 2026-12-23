/**
 * Los hosts de lo que se pide desde módulos que no son React: la pila de
 * avisos (`toast()` en `state/toasts.ts`) y el diálogo de confirmación
 * (`askConfirm()` en `shell/confirm-dialog.ts`). También la burbuja de valor de
 * perillas y faders, que es una para toda la app (`kit/bubble.ts`). Se monta UNA
 * vez en `App`, sin condición: si no hay nada que enseñar, no pinta nada.
 *
 * Cada uno con su barrera de errores: que falle un aviso no puede llevarse la
 * pregunta de «¿Guardar antes de salir?».
 */

import { tr } from '@orbit/core';
import { ValueBubble } from '../kit/ValueBubble';
import { ConfirmDialogHost } from './ConfirmDialog';
import { useConfirmDialogStore } from './confirm-dialog';
import { ErrorBoundary } from './ErrorBoundary';
import { ToastHost } from './ToastHost';
import '../theme/overlays.css';

export function OverlayHosts() {
  return (
    <>
      <ErrorBoundary name={tr('Avisos', 'Notices')} place="loose">
        <ToastHost />
      </ErrorBoundary>
      <ErrorBoundary name={tr('Confirmar', 'Confirm')} place="loose" onClose={() => useConfirmDialogStore.getState().cancel()}>
        <ConfirmDialogHost />
      </ErrorBoundary>
      <ErrorBoundary name={tr('Valor', 'Value')} place="loose">
        <ValueBubble />
      </ErrorBoundary>
    </>
  );
}
