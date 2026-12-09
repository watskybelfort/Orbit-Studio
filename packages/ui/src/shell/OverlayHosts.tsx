/**
 * Los hosts de lo que se pide desde módulos que no son React: la pila de
 * avisos (`toast()` en `state/toasts.ts`) y el diálogo de confirmación
 * (`askConfirm()` en `shell/confirm-dialog.ts`). Se monta UNA vez en `App`,
 * sin condición: si no hay nada que enseñar, no pinta nada.
 */

import { ConfirmDialogHost } from './ConfirmDialog';
import { ToastHost } from './ToastHost';
import '../theme/overlays.css';

export function OverlayHosts() {
  return (
    <>
      <ToastHost />
      <ConfirmDialogHost />
    </>
  );
}
