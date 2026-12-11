/**
 * Avisos que todavía nacen como un campo de texto en su propio store (la
 * recuperación de una grabación de pista, el error y la recuperación del
 * grabador, la recuperación del Editor de audio) y que se ven en la COLA de
 * avisos (`state/toasts.ts`), no en la franja vieja de `App.tsx`, donde uno
 * tapaba a los demás con una cadena de `??`.
 *
 * El store sigue siendo la fuente de verdad —lo escriben sus sesiones y lo
 * prueban sus tests—: este puente solo lo refleja. Cuando el campo se llena,
 * publica un aviso fijo (no caduca: una toma conservada en disco o un error de
 * micro hay que leerlos) con «Entendido», que llama al `dismiss` de la fuente;
 * cuando la fuente lo vacía por su cuenta, retira el aviso. Cada fuente lleva
 * su clave: dos avisos distintos conviven en la cola en vez de pisarse.
 *
 * Sin React: lo monta `App.tsx` en un efecto y lo prueba
 * `test/store-notices.test.ts` con stores de zustand de verdad, sin DOM.
 */

import { dismissToastByKey, toast, type ToastKind } from './toasts';
import { tr } from '@orbit/core';

export interface StoreNoticeSource {
  /** Clave de deduplicación en la cola: una por fuente. */
  key: string;
  kind: ToastKind;
  /** El texto del aviso ahora (null = no hay aviso). */
  read(): string | null;
  /** Se suscribe a los cambios del store; devuelve la baja. */
  subscribe(listener: () => void): () => void;
  /** Lo que hace «Entendido»: vaciar el campo en su store. */
  dismiss(): void;
}

/** Texto del botón que da el aviso por leído. */
export const NOTICE_ACK_LABEL = tr('Entendido', 'Got it');

/** Refleja una fuente en la cola de avisos. Devuelve la baja. */
export function bridgeStoreNotice(source: StoreNoticeSource): () => void {
  let shown: string | null = null;
  const sync = (): void => {
    const text = source.read();
    if (text === shown) return;
    shown = text;
    if (text === null) {
      dismissToastByKey(source.key);
      return;
    }
    toast({
      text,
      kind: source.kind,
      sticky: true,
      dedupeKey: source.key,
      action: { label: NOTICE_ACK_LABEL, run: () => source.dismiss() },
    });
  };
  sync();
  const off = source.subscribe(sync);
  return () => {
    off();
  };
}

/** Atajo para un store de zustand y el campo de texto que hay que reflejar. */
export function noticeFromStore<S>(
  store: { getState(): S; subscribe(listener: (state: S) => void): () => void },
  select: (state: S) => string | null,
  key: string,
  kind: ToastKind,
  dismiss: () => void,
): StoreNoticeSource {
  return {
    key,
    kind,
    read: () => select(store.getState()),
    subscribe: (listener) => store.subscribe(() => listener()),
    dismiss,
  };
}
