/**
 * Leer la cola de avisos (`state/toasts.ts`) desde un test.
 *
 * Los avisos de archivo, consolidar y export ya no viven en un `notice` de su
 * store: se publican en la cola. Estos ayudantes dan la vista que los tests
 * de antes leían del store —«el último aviso», «el aviso fijo con tal
 * clave»— sin repetir el orden por `seq` en cada archivo.
 *
 * Igual que `confirm-answer.ts`: importar DESPUÉS de `vi.resetModules()` y de
 * los imports del arnés, para leer la misma instancia que publica.
 */

export interface ToastView {
  /** Textos de todos los avisos vivos, en orden de publicación. */
  texts: () => string[];
  /** El último aviso publicado (sin contar los fijos con clave), o null. */
  latest: () => string | null;
  /** El texto del aviso con esa clave, o null si no está. */
  byKey: (key: string) => string | null;
}

export async function toastView(): Promise<ToastView> {
  const { useToasts } = await import('../src/state/toasts');
  const ordered = () => [...useToasts.getState().toasts].sort((a, b) => a.seq - b.seq);
  return {
    texts: () => ordered().map((t) => t.text),
    latest: () => ordered().filter((t) => !t.sticky || t.dedupeKey === null).at(-1)?.text ?? null,
    byKey: (key) => ordered().find((t) => t.dedupeKey === key)?.text ?? null,
  };
}

/** Atajo: solo los textos, en orden de publicación. */
export async function toastTexts(): Promise<() => string[]> {
  return (await toastView()).texts;
}
