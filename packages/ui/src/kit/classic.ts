/**
 * «Clásico» no cambia: la pieza que sustituye a un control que ya existía recibe
 * la clase que llevaba y, en ese acabado, se dibuja con ella y con su marcado de
 * siempre. Así cada panel se escribe una vez y no dos.
 */

import { useUiStyle } from './use-ui-style';

/** Lo que llevaba el control en «Clásico», o `null` si toca la pieza de la v4. */
export function useClassicLook<T>(classic: T | undefined): T | null {
  const style = useUiStyle();
  return style === 'classic' && classic !== undefined ? classic : null;
}
