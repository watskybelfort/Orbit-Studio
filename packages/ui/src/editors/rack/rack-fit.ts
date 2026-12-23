/**
 * El rack mide lo que lleva (DIS-19): con seis canales, 370 px y no 930.
 *
 * Las medidas son las del acabado suave (`theme/suave/10-rack.css`). «Clásico» sigue
 * llenando su hueco.
 */

import { create } from 'zustand';
import type { Project } from '@orbit/core';

/** Lo que se pinta de arriba abajo, en px. */
export const RACK_HEIGHTS = {
  /** Barra de título de la ventana y sus bordes. */
  chrome: 34,
  head: 44,
  filters: 28,
  columns: 20,
  row: 40,
  group: 28,
  add: 40,
  /** La franja de Fuerza y Redoble, abierta. */
  graph: 69,
  /** Aire al final. */
  end: 6,
} as const;

/** Las filas que enseña: las carpetas plegadas no enseñan sus canales. */
export function rackLines(project: Pick<Project, 'channelOrder' | 'channels' | 'channelGroups' | 'channelGroupOrder'>): { rows: number; groups: number } {
  const groups = project.channelGroupOrder.filter((id) => project.channelGroups[id]);
  const rows = project.channelOrder.filter((id) => {
    const channel = project.channels[id];
    if (!channel) return false;
    const group = channel.groupId ? project.channelGroups[channel.groupId] : undefined;
    return !group?.collapsed;
  }).length;
  return { rows, groups: groups.length };
}

/** Alto de ventana con el que el rack lo enseña todo. Sin canales, el sitio de tres. */
export function rackHeightFor({ rows, groups }: { rows: number; groups: number }, graph = false): number {
  const h = RACK_HEIGHTS;
  return h.chrome + h.head + h.filters + h.columns + Math.max(rows, 3) * h.row + groups * h.group + h.add + (graph ? h.graph : 0) + h.end;
}

interface Box { x: number; y: number; w: number; h: number }

/**
 * El alto que toca al cambiar las filas, o null si no hay que tocarlo: la ventana solo
 * sigue a su contenido si ya medía lo justo, o todo lo que le cabía. La que alguien
 * agrandó o encogió se queda.
 * Nunca crece por encima de la ventana de debajo ni del borde del escritorio.
 */
export function followRows(box: Box, before: number, after: number, below: readonly Box[], areaH: number, minH: number): number | null {
  const limits = below
    .filter((o) => o.x < box.x + box.w && o.x + o.w > box.x && o.y >= box.y + box.h - 1)
    .map((o) => o.y - box.y);
  const fit = (rows: number) => Math.max(minH, Math.min(rows, areaH - box.y - 12, ...limits));
  if (before === after || Math.abs(box.h - fit(before)) > 2) return null;
  const h = fit(after);
  return h === box.h ? null : h;
}

/**
 * El alto de contenido con el que se quedó el rack. Fuera del componente para que valga
 * también si el proyecto cambia con el rack cerrado, y de una sesión a la siguiente.
 */
export const useRackContent = create<{ height: number | null }>(() => ({ height: null }));
export const rackContent = (): number | null => useRackContent.getState().height;
export const setRackContent = (height: number): void => useRackContent.setState({ height });

/** El Editor de canal pegado debajo del rack: enseña el canal que se elija. */
export function dockedBelow(rack: Box & { open: boolean }, editor: Box & { open: boolean }): boolean {
  return rack.open && editor.open && Math.abs(editor.x - rack.x) <= 1 && Math.abs(editor.y - rack.y - rack.h) <= 1;
}
