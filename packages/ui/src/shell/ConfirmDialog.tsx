/**
 * Diálogo de confirmación propio sobre `<dialog>` nativo (top layer, Tab
 * confinado, estudio inerte detrás), hermano de `NameDialog`: mismo velo,
 * misma caja y mismos botones (`.name-dialog*` en `shell.css`), así que hereda
 * el tema y el acrílico sin una regla de color nueva. La lógica —quién gana,
 * qué resuelve cada botón, el flujo de Guardar/No guardar— vive en
 * `confirm-dialog.ts` y se prueba sin DOM.
 */

import { useEffect, useRef } from 'react';
import { useConfirmDialogStore, type ConfirmRequest } from './confirm-dialog';

function ConfirmDialog({ request }: { request: ConfirmRequest }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  // Igual que NameDialog: modal en un efecto, foco a la acción principal y
  // devuelto a quien abrió al cerrar (si no, los atajos globales actuarían
  // desde el body sin que se vea dónde está el foco).
  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = dialog?.ownerDocument.activeElement;
    dialog?.showModal();
    primaryRef.current?.focus({ preventScroll: true });
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  const cancel = () => useConfirmDialogStore.getState().cancel();
  const primaryId = request.actions.find((a) => a.tone === 'primary')?.id ?? null;

  return (
    <dialog
      ref={dialogRef}
      className="name-dialog confirm-dialog popup"
      aria-labelledby={`confirm-dialog-title-${request.id}`}
      aria-describedby={`confirm-dialog-body-${request.id}`}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      onKeyDown={(event) => {
        // Que Ctrl+S, F5 o Espacio no actúen detrás del modal.
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        if (
          event.target === event.currentTarget &&
          (event.clientX < box.left || event.clientX > box.right ||
            event.clientY < box.top || event.clientY > box.bottom)
        ) {
          cancel();
        }
      }}
    >
      <h2 id={`confirm-dialog-title-${request.id}`} className="name-dialog__title">
        {request.title}
      </h2>
      <p id={`confirm-dialog-body-${request.id}`} className="confirm-dialog__body">
        {request.body}
      </p>
      <div className="name-dialog__actions">
        {request.actions.map((action) => (
          <button
            key={action.id}
            ref={action.id === primaryId ? primaryRef : undefined}
            type="button"
            className={`name-dialog__btn${action.tone === 'primary' ? ' primary' : ''}${action.tone === 'danger' ? ' confirm-dialog__btn--danger' : ''}`}
            onClick={() => useConfirmDialogStore.getState().choose(action.id)}
          >
            {action.label}
          </button>
        ))}
      </div>
    </dialog>
  );
}

/** Único host de `askConfirm()`. Sin petición no pinta nada. */
export function ConfirmDialogHost() {
  const request = useConfirmDialogStore((s) => s.request);
  if (!request) return null;
  return <ConfirmDialog key={request.id} request={request} />;
}
