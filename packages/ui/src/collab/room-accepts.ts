/**
 * Qué puede ir ahora en un comando sin romperle la sala a nadie.
 *
 * El validador de la v3.24 rechaza un campo que no conoce, y si va dentro de un
 * lote cae el lote entero: un beat compuesto en la sala no llegaría a quien no
 * haya actualizado (90 §3.1). Cuando la sala diga la versión de cada uno, es aquí
 * donde se pregunta.
 */

import { useCollabStore } from './collab-state';

/** ¿Puede el proyecto guardar su género (`meta.genre`)? */
export function canSaveGenre(): boolean {
  const { phase } = useCollabStore.getState();
  return phase !== 'online' && phase !== 'connecting';
}
