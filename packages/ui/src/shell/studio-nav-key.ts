/**
 * Lo que pinta la barra de editores (`StudioNavigation`), reducido a un texto.
 *
 * La barra se suscribía al mapa `windows` entero, así que arrastrar CUALQUIER
 * ventana la repintaba en cada `pointermove` (H15 de la auditoría 2026-12-17).
 * Lo único que dibuja es qué editores están abiertos y cuál va delante; con
 * eso como huella, zustand compara dos textos y mover o redimensionar no
 * cambia nada. Módulo puro, sin React, para poder probarlo.
 */

import type { WindowId } from '../state/ui';

/** Los editores con botón propio, en el orden del flujo (nombres del catálogo). */
export const NAV_EDITORS: readonly WindowId[] = ['channelRack', 'pianoRoll', 'playlist', 'mixer', 'export'];

/** Los cuatro del segmentado; Exportar tiene su botón, a la derecha. */
export const BAR_EDITORS: readonly WindowId[] = ['channelRack', 'pianoRoll', 'playlist', 'mixer'];

/**
 * Huella: los abiertos y, tras la barra, el de delante. «Delante» se decide
 * solo entre editores: si arriba está Ajustes, el editor de detrás sigue
 * siendo el contexto y la barra no se queda sin pestaña marcada.
 */
export function editorNavKey(windows: Readonly<Record<WindowId, { open: boolean; z: number }>>, editors = NAV_EDITORS): string {
  const open = editors.filter((id) => windows[id]?.open);
  const front = [...open].sort((a, b) => windows[b]!.z - windows[a]!.z)[0] ?? '';
  return `${open.join(',')}|${front}`;
}

export function parseEditorNavKey(key: string): { front: WindowId | undefined; open: ReadonlySet<WindowId> } {
  const [list = '', front = ''] = key.split('|');
  return {
    front: front === '' ? undefined : (front as WindowId),
    open: new Set(list === '' ? [] : (list.split(',') as WindowId[])),
  };
}
