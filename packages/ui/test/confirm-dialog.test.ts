/**
 * Confirmaciones propias (`shell/confirm-dialog.ts`) en vez de `window.confirm`,
 * y el flujo de descartar cambios con Guardar / No guardar / Cancelar.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  askConfirm,
  askYesNo,
  discardQuestion,
  runDiscardFlow,
  useConfirmDialogStore,
  DISCARD_ACTIONS,
  safeAction,
  safestFirst,
} from '../src/shell/confirm-dialog';

afterEach(() => {
  useConfirmDialogStore.getState().cancel();
});

describe('confirm-dialog: el store', () => {
  it('la promesa resuelve con la acción elegida', async () => {
    const p = askConfirm({
      title: 't',
      body: 'b',
      actions: [
        { id: 'cancel', label: 'Cancelar' },
        { id: 'go', label: 'Seguir', tone: 'primary' },
      ],
    });
    expect(useConfirmDialogStore.getState().request?.title).toBe('t');
    expect(useConfirmDialogStore.getState().choose('go')).toBe(true);
    await expect(p).resolves.toBe('go');
    expect(useConfirmDialogStore.getState().request).toBeNull();
  });

  it('una acción que no existe no cierra el diálogo', () => {
    void askConfirm({ title: 't', body: 'b', actions: [{ id: 'ok', label: 'Ok' }] });
    expect(useConfirmDialogStore.getState().choose('borrar-todo')).toBe(false);
    expect(useConfirmDialogStore.getState().request).not.toBeNull();
  });

  it('gana la última petición: la anterior resuelve con su cancelar', async () => {
    const first = askConfirm({ title: 'a', body: '', actions: [{ id: 'ok', label: 'Ok' }], cancelId: 'no' });
    const second = askYesNo({ title: 'b', body: '', confirmLabel: 'Sí' });
    await expect(first).resolves.toBe('no');
    expect(useConfirmDialogStore.getState().request?.title).toBe('b');
    useConfirmDialogStore.getState().choose('ok');
    await expect(second).resolves.toBe(true);
  });

  it('Esc / clic en el velo (cancel) resuelve askYesNo a false', async () => {
    const p = askYesNo({ title: 'b', body: '', confirmLabel: 'Borrar', tone: 'danger' });
    useConfirmDialogStore.getState().cancel();
    await expect(p).resolves.toBe(false);
  });
});

describe('descartar cambios: Guardar y continuar / No guardar / Cancelar', () => {
  const deps = (answer: string, opts: { dirtyAfterSave?: boolean; saveThrows?: boolean } = {}) => {
    let dirty = true;
    return {
      isDirty: () => dirty,
      ask: vi.fn(async () => answer),
      save: vi.fn(async () => {
        if (opts.saveThrows) throw new Error('disco lleno');
        dirty = opts.dirtyAfterSave ?? false;
      }),
    };
  };

  it('sin cambios no pregunta', async () => {
    const d = { isDirty: () => false, ask: vi.fn(), save: vi.fn() };
    await expect(runDiscardFlow('Abrir', d)).resolves.toBe(true);
    expect(d.ask).not.toHaveBeenCalled();
  });

  it('tres botones, con Guardar como acción principal', () => {
    const q = discardQuestion('Abrir otro proyecto');
    expect(q.actions.map((a) => a.id).sort()).toEqual(['cancel', 'discard', 'save']);
    expect(q.actions.find((a) => a.tone === 'primary')?.id).toBe('save');
    expect(q.body).toContain('Abrir otro proyecto');
  });

  it('No guardar sigue sin guardar; Cancelar no sigue', async () => {
    const discard = deps('discard');
    await expect(runDiscardFlow('x', discard)).resolves.toBe(true);
    expect(discard.save).not.toHaveBeenCalled();
    await expect(runDiscardFlow('x', deps('cancel'))).resolves.toBe(false);
  });

  it('Guardar y continuar sigue solo si el guardado dejó el proyecto limpio', async () => {
    await expect(runDiscardFlow('x', deps('save'))).resolves.toBe(true);
    // Canceló el «Guardar como»: sigue sucio, no se pisa nada.
    await expect(runDiscardFlow('x', deps('save', { dirtyAfterSave: true }))).resolves.toBe(false);
    // Falló el disco.
    await expect(runDiscardFlow('x', deps('save', { saveThrows: true }))).resolves.toBe(false);
  });
});

describe('los botones, de arriba abajo', () => {
  it('lo que no pierde nada va primero y lleno; lo que borra, después', () => {
    const save = { actions: DISCARD_ACTIONS, cancelId: 'cancel' };
    expect(safeAction(save)).toBe('save');
    expect(safestFirst(save).map((a) => a.id)).toEqual(['save', 'discard', 'cancel']);
  });

  it('si solo se puede borrar, lo seguro es cancelar', () => {
    const remove = { actions: [{ id: 'cancel', label: 'Cancelar' }, { id: 'ok', label: 'Borrar', tone: 'danger' as const }], cancelId: 'cancel' };
    expect(safeAction(remove)).toBe('cancel');
    expect(safestFirst(remove).map((a) => a.id)).toEqual(['cancel', 'ok']);
  });
});
