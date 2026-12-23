/**
 * La pregunta de `askConfirm()`: qué va a pasar y los botones, uno debajo de otro. Lo que
 * no pierde nada va primero, lleno y con el foco; lo que borra, en rojo. La lógica —quién
 * gana, qué resuelve cada botón, Guardar/No guardar— vive en `confirm-dialog.ts`.
 */

import { Button, Sheet } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import { safeAction, safestFirst, useConfirmDialogStore, type ConfirmRequest } from './confirm-dialog';

function ConfirmDialog({ request }: { request: ConfirmRequest }) {
  const soft = useUiStyle() === 'soft';
  const safe = safeAction(request);
  const primary = request.actions.find((a) => a.tone === 'primary')?.id;
  return (
    <Sheet
      open
      onClose={() => useConfirmDialogStore.getState().cancel()}
      title={request.title}
      detail={request.body}
      width={360}
      stacked
      actions={(soft ? safestFirst(request) : request.actions).map((action) => (
        <Button
          key={action.id}
          size="lg"
          look={action.id === safe ? 'fill' : action.tone === 'danger' ? 'danger' : 'gray'}
          data-autofocus={action.id === (soft ? safe : primary) ? '' : undefined}
          classic={`name-dialog__btn${action.tone === 'primary' ? ' primary' : ''}${action.tone === 'danger' ? ' confirm-dialog__btn--danger' : ''}`}
          onClick={() => useConfirmDialogStore.getState().choose(action.id)}
        >
          {action.label}
        </Button>
      ))}
      classic={{
        dialog: 'name-dialog confirm-dialog popup',
        actions: 'name-dialog__actions',
        head: (id) => (
          <>
            <h2 id={id} className="name-dialog__title">{request.title}</h2>
            <p className="confirm-dialog__body">{request.body}</p>
          </>
        ),
      }}
    />
  );
}

/** Único host de `askConfirm()`. Sin petición no pinta nada. */
export function ConfirmDialogHost() {
  const request = useConfirmDialogStore((s) => s.request);
  if (!request) return null;
  return <ConfirmDialog key={request.id} request={request} />;
}
