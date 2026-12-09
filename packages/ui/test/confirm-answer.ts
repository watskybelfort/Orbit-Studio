/**
 * Contestar el diálogo propio de confirmación desde un test.
 *
 * `confirmDiscard` ya no es `window.confirm` (síncrono): pregunta con
 * `askConfirm()` y espera la respuesta. Los arneses que antes ponían
 * `window.confirm = () => true` instalan esto: un oyente del store del
 * diálogo que contesta en cuanto aparece una petición, con la respuesta que
 * el test elija (`'discard'` = el antiguo «Aceptar», `'cancel'` = el antiguo
 * «Cancelar», `'save'` = Guardar y continuar).
 *
 * Se importa DESPUÉS de `vi.resetModules()` + los imports del arnés: tiene que
 * ser la misma instancia del módulo que usa `state/autosave.ts`.
 */

export interface ConfirmAnswer {
  /** Lo que se contesta a la próxima pregunta (y a las siguientes). */
  value: string;
  /** Cuántas veces se preguntó. */
  asked: number;
  /** Títulos de lo preguntado, en orden. */
  titles: string[];
}

export async function answerConfirms(initial = 'discard'): Promise<ConfirmAnswer> {
  const { useConfirmDialogStore } = await import('../src/shell/confirm-dialog');
  const answer: ConfirmAnswer = { value: initial, asked: 0, titles: [] };
  useConfirmDialogStore.subscribe((state) => {
    const request = state.request;
    if (!request) return;
    answer.asked++;
    answer.titles.push(request.title);
    useConfirmDialogStore.getState().choose(answer.value);
  });
  return answer;
}
