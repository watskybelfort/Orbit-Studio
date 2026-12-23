/**
 * Dónde cae un sonido que se suelta en el rack (PRO-07): SOBRE una fila cambia
 * el sonido de ese canal; ENTRE dos filas nace un canal nuevo ahí.
 *
 * Se decide con la geometría de todas las filas y no con la fila de debajo del
 * puntero: entre fila y fila hay un hueco de 3 px que no es de ninguna, y ahí es
 * justo donde se apunta para meter un canal en medio. Sin React y sin DOM.
 */

import type { ChannelDropTarget, Id } from '@orbit/core';

export type SoundDrop = { kind: 'swap'; channelId: Id } | ChannelDropTarget;

/** Lo que hay pintado, de arriba abajo: filas de canal y cabeceras de carpeta. */
export interface DropBox {
  id: Id;
  kind: 'row' | 'group';
  top: number;
  bottom: number;
}

/** Cuánto de cada borde de la fila es «entre filas». */
const EDGE = 0.25;
/** Más abajo de la última fila que esto, se está soltando en el final del rack. */
const TAIL_PX = 6;

/** `many`: varios sonidos a la vez no caben en un canal, así que nunca lo cambian. */
export function soundDropAt(boxes: readonly DropBox[], y: number, many: boolean): SoundDrop {
  const last = boxes[boxes.length - 1];
  if (!last || y > last.bottom + TAIL_PX) return { kind: 'loose' };
  // En un hueco manda la fila más cercana.
  const away = (box: DropBox) => Math.max(box.top - y, y - box.bottom, 0);
  const box = boxes.reduce((best, b) => (away(b) < away(best) ? b : best));
  if (box.kind === 'group') return { kind: 'group', groupId: box.id };
  const at = (y - box.top) / Math.max(1, box.bottom - box.top);
  if (!many && at >= EDGE && at <= 1 - EDGE) return { kind: 'swap', channelId: box.id };
  return { kind: 'row', channelId: box.id, before: at < 0.5 };
}

export function sameDrop(a: SoundDrop | null, b: SoundDrop): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
