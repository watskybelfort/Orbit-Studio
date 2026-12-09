/**
 * El menú de un clip de audio en la Playlist (Shift+clic derecho, o el botón
 * «Clip» de la barra de selección), como DATOS.
 *
 * El clic derecho a secas sigue borrando, como en FL: la Playlist lo usa para
 * borrar arrastrando y no se le quita. Las acciones que antes no tenían sitio
 * en el clip viven aquí:
 *
 * - «Usar esta toma»: elegir la toma de un carril de comping sin depender del
 *   clic central ni de que la pista mida 52 px.
 * - «Afinar al tema…» (`openTuneToSong`), «Cuadrar al proyecto»
 *   (`matchClipToProject`) y «Usar su tempo para el proyecto»
 *   (`adoptTempoFromClip`): los flujos de afinar y cuadrar, sobre ESTE clip.
 *
 * Puro: `Playlist.tsx` le pasa el clip, su contexto y las acciones, y el test
 * (`playlist-clip-menu.test.ts`) comprueba qué sale y qué hace cada entrada.
 */

import type { Clip } from '@orbit/core';
import type { MenuItem } from '../../shell/menu-model';
import { takeLaneLabel } from '../../state/take-stack';

export interface ClipMenuContext {
  clip: Clip;
  /** Carriles de toma de su pista (1 = sin comping). */
  lanes: number;
  /** Nombre visible del clip (el del sample). */
  name: string;
  /** «La menor natural», o null si el tema no tiene tonalidad. */
  keyLabel: string | null;
  /** Nombre del editor de audio, del catálogo de ventanas. */
  audioEditorName: string;
}

export interface ClipMenuActions {
  useTake: () => void;
  tuneToSong: () => void;
  matchToProject: () => void;
  adoptTempo: () => void;
  openEditor: () => void;
  toggleMute: () => void;
}

/** La cabecera del menú: «Toma 2 de 3 · Callada — Toma 14.03» o el nombre. */
export function clipMenuTitle(ctx: ClipMenuContext): string {
  if (ctx.lanes <= 1) return ctx.name;
  return `${takeLaneLabel(ctx.clip.lane ?? 0, ctx.lanes, ctx.clip.muted)} — ${ctx.name}`;
}

export function clipMenuItems(ctx: ClipMenuContext, act: ClipMenuActions): MenuItem[] {
  if (ctx.clip.kind !== 'audio') return [];
  const items: MenuItem[] = [];
  if (ctx.lanes > 1) {
    items.push({
      label: 'Usar esta toma',
      disabled: !ctx.clip.muted,
      title: ctx.clip.muted
        ? 'Suena esta toma y se callan las que pisa en las otras capas'
        : 'Esta toma ya es la que suena',
      action: act.useTake,
    });
    items.push({ label: '', separator: true });
  }
  items.push({
    label: 'Afinar al tema…',
    title: ctx.keyLabel
      ? `Afina la voz a la tonalidad del tema (${ctx.keyLabel}) y a los acordes de cada tramo`
      : 'Afina la voz a los acordes del tema. Sin tonalidad elegida, se deduce del beat (puedes fijarla en el transporte)',
    action: act.tuneToSong,
  });
  items.push({
    label: 'Cuadrar al proyecto',
    title: 'Estira y transporta el clip al tempo y la tonalidad del proyecto, con el 1 del compás en su sitio',
    action: act.matchToProject,
  });
  items.push({
    label: 'Usar su tempo para el proyecto',
    title: 'Al revés: el proyecto adopta el tempo (y la tonalidad) de este audio',
    action: act.adoptTempo,
  });
  items.push({ label: '', separator: true });
  items.push({
    label: `Abrir en el ${ctx.audioEditorName}`,
    title: 'Ganancia, recorte, fundidos y afinación a mano',
    action: act.openEditor,
  });
  items.push({
    label: ctx.clip.muted ? 'Activar el clip' : 'Silenciar el clip',
    action: act.toggleMute,
  });
  return items;
}
