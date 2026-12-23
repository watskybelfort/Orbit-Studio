/**
 * Diálogo de nombre PROPIO, sobre `<dialog>` nativo.
 *
 * `window.prompt` no existe en Electron 43: lanza «prompt() is not supported».
 * Los menús que lo llamaban (guardar plantilla, guardar layout) morían antes de
 * hacer nada o se quedaban abiertos. Esto lo sustituye con el mismo mecanismo
 * que ya usa «Acerca de»: `<dialog>` modal, que confina el Tab y deja inerte el
 * estudio, foco al input al abrir y devuelto a quien lo abrió al cerrar.
 *
 * Hay dos entradas:
 * - `NameDialog`, componente controlado (lo usa el host y puede usarlo quien
 *   necesite un modal dentro de su árbol).
 * - `askName()` en `./name-dialog`, promesa para módulos que NO son React.
 * `NameDialogHost` es el puente: un solo host en `App` escucha el store y pinta
 * el diálogo.
 */

import { tr } from '@orbit/core';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Field, Sheet } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import {
  MAX_DIALOG_NAME_LENGTH,
  normalizeDialogName,
  useNameDialogStore,
} from './name-dialog';

interface NameDialogProps {
  title: string;
  label?: string;
  initialValue?: string;
  confirmLabel?: string;
  /** Devuelve un mensaje de error, o null si el nombre vale. */
  validate?: (name: string) => string | null;
  onCancel: () => void;
  onConfirm: (name: string) => void;
}

export function NameDialog({
  title,
  label = tr('Nombre', 'Name'),
  initialValue = '',
  confirmLabel = tr('Guardar', 'Save'),
  validate,
  onCancel,
  onConfirm,
}: NameDialogProps) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const soft = useUiStyle() === 'soft';
  const inputRef = useRef<HTMLInputElement>(null);

  // La hoja ya ha puesto el foco: lo que haya escrito sale elegido, para escribir encima.
  useLayoutEffect(() => inputRef.current?.select(), []);

  const submit = () => {
    const normalized = normalizeDialogName(value);
    if (normalized === null) {
      setError(tr('Escribe un nombre.', 'Type a name.'));
      return;
    }
    const message = validate?.(normalized) ?? null;
    if (message !== null) {
      setError(message);
      return;
    }
    onConfirm(normalized);
  };

  const field = (
    <Field
      ref={inputRef}
      label={label}
      size="lg"
      classic="name-dialog__input"
      value={value}
      maxLength={MAX_DIALOG_NAME_LENGTH}
      spellCheck={false}
      error={error}
      data-autofocus=""
      onChange={(event) => {
        setValue(event.target.value);
        if (error !== null) setError(null);
      }}
      onKeyDown={(event) => {
        // Enter confirma aunque el botón esté apagado: así un nombre vacío enseña
        // «Escribe un nombre» en vez de no hacer nada.
        if (event.key === 'Enter') {
          event.preventDefault();
          submit();
        }
      }}
    />
  );

  return (
    <Sheet
      open
      onClose={onCancel}
      title={title}
      width={380}
      actions={
        <>
          <Button size="lg" classic="name-dialog__btn" onClick={onCancel}>
            {tr('Cancelar', 'Cancel')}
          </Button>
          <Button look="fill" size="lg" classic="name-dialog__btn primary" disabled={normalizeDialogName(value) === null} onClick={submit}>
            {confirmLabel}
          </Button>
        </>
      }
      classic={{
        dialog: 'name-dialog popup',
        actions: 'name-dialog__actions',
        head: (id) => <h2 id={id} className="name-dialog__title">{title}</h2>,
      }}
    >
      {soft ? (
        <div className="o-sheet__field">
          <span aria-hidden="true">{label}</span>
          {field}
        </div>
      ) : (
        <>
          <label className="name-dialog__field">
            <span>{label}</span>
            {field}
          </label>
          {error !== null && <p className="name-dialog__error" role="alert">{error}</p>}
        </>
      )}
    </Sheet>
  );
}

/**
 * Único punto de montaje de la API imperativa (`askName`). Va siempre en `App`
 * (no condicionado): si no hay petición no pinta nada.
 */
export function NameDialogHost() {
  const request = useNameDialogStore((s) => s.request);
  if (!request) return null;
  return (
    <NameDialog
      key={request.id}
      title={request.title}
      label={request.label}
      initialValue={request.initial}
      confirmLabel={request.confirmLabel}
      {...(request.validate ? { validate: request.validate } : null)}
      onCancel={() => useNameDialogStore.getState().cancel()}
      onConfirm={(name) => {
        // El store normaliza/valida otra vez y resuelve la promesa de `askName`.
        // Si rechazara (misma función de validación que ya pasó el componente),
        // el diálogo sigue abierto porque `request` no se limpia.
        useNameDialogStore.getState().confirm(name);
      }}
    />
  );
}
