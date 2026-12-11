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
 * - «Usar la voz cruda» / «Usar la impresa» (v3.20, `usePrintedTake`): en una
 *   toma grabada con efectos de entrada, cuál de las dos suena, diciendo cuál
 *   es la que suena ahora.
 *
 * Puro: `Playlist.tsx` le pasa el clip, su contexto y las acciones, y el test
 * (`playlist-clip-menu.test.ts`) comprueba qué sale y qué hace cada entrada.
 */

import { printedTakeOf, printedTakeState, tr, type Clip, type Project } from '@orbit/core';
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
  /**
   * Qué suena si el clip tiene toma impresa (`printedTakeState` de core):
   * la impresa, la cruda u `other` (se editó y ya no es ninguna de las dos).
   * Ausente = el clip no se grabó con efectos de entrada.
   */
  printed?: 'raw' | 'printed' | 'other';
}

/** Textos de las entradas de la toma impresa (también los usa la paleta). */
export const USE_RAW_TAKE_LABEL = tr('Usar la voz cruda', 'Use the raw vocal');
export const USE_PRINTED_TAKE_LABEL = tr('Usar la impresa', 'Use the printed take');

/** Lo que dice la línea de estado de una toma impresa. */
export function printedTakeStatus(state: 'raw' | 'printed' | 'other'): string {
  if (state === 'printed') return tr('Suena la impresa (con los efectos de entrada)', 'Playing the printed take (with the input effects)');
  if (state === 'raw') return tr('Suena la voz cruda', 'Playing the raw vocal');
  return tr('Suena una versión editada', 'Playing an edited version');
}

export interface ClipMenuActions {
  useTake: () => void;
  tuneToSong: () => void;
  matchToProject: () => void;
  adoptTempo: () => void;
  openEditor: () => void;
  toggleMute: () => void;
  /** Elegir qué toma suena (`usePrintedTake`). Sin ella, las entradas no salen. */
  choosePrinted?: (use: 'raw' | 'printed') => void;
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
      label: tr('Usar esta toma', 'Use this take'),
      disabled: !ctx.clip.muted,
      title: ctx.clip.muted
        ? tr('Suena esta toma y se callan las que pisa en las otras capas', 'This take plays and the ones it overlaps on the other lanes go silent')
        : tr('Esta toma ya es la que suena', 'This take is already the one playing'),
      action: act.useTake,
    });
    items.push({ label: '', separator: true });
  }
  const printed = ctx.printed;
  const choosePrinted = act.choosePrinted;
  if (printed && choosePrinted) {
    // La línea de estado no se pulsa: dice cuál suena.
    items.push({ label: printedTakeStatus(printed), disabled: true, title: tr('Esta toma se grabó con efectos de entrada: se guardaron la cruda y la impresa', 'This take was recorded with input effects: both the raw and the printed versions were kept') });
    items.push({
      label: USE_RAW_TAKE_LABEL,
      checked: printed === 'raw',
      disabled: printed === 'raw',
      title: printed === 'raw'
        ? tr('Ya suena la voz cruda', 'The raw vocal is already playing')
        : tr('Suena la voz tal como entró por el micro, y los efectos de entrada vuelven a la pista como efectos normales (se pueden ajustar al mezclar)', 'Plays the vocal exactly as it came in through the mic, and the input effects go back on the track as regular effects (adjustable while mixing)'),
      action: () => choosePrinted('raw'),
    });
    items.push({
      label: USE_PRINTED_TAKE_LABEL,
      checked: printed === 'printed',
      disabled: printed === 'printed',
      title: printed === 'printed'
        ? tr('Ya suena la impresa', 'The printed take is already playing')
        : tr('Suena la toma como se oyó al cantar, con los efectos de entrada grabados', 'Plays the take as it sounded while singing, with the input effects recorded in'),
      action: () => choosePrinted('printed'),
    });
    items.push({ label: '', separator: true });
  }
  items.push({
    label: tr('Afinar al tema…', 'Tune to song…'),
    title: ctx.keyLabel
      ? tr(`Afina la voz a la tonalidad del tema (${ctx.keyLabel}) y a los acordes de cada tramo`, `Tunes the vocal to the song's key (${ctx.keyLabel}) and to the chords of each section`)
      : tr('Afina la voz a los acordes del tema. Sin tonalidad elegida, se deduce del beat (puedes fijarla en el transporte)', 'Tunes the vocal to the song\'s chords. With no key chosen, it is detected from the beat (you can set it in the transport)'),
    action: act.tuneToSong,
  });
  items.push({
    label: tr('Cuadrar al proyecto', 'Match to project'),
    title: tr('Estira y transporta el clip al tempo y la tonalidad del proyecto, con el 1 del compás en su sitio', 'Stretches and transposes the clip to the project\'s tempo and key, with the downbeat in place'),
    action: act.matchToProject,
  });
  items.push({
    label: tr('Usar su tempo para el proyecto', 'Use its tempo for the project'),
    title: tr('Al revés: el proyecto adopta el tempo (y la tonalidad) de este audio', 'The other way round: the project takes on this audio\'s tempo (and key)'),
    action: act.adoptTempo,
  });
  items.push({ label: '', separator: true });
  items.push({
    label: tr(`Abrir en el ${ctx.audioEditorName}`, `Open in the ${ctx.audioEditorName}`),
    title: tr('Ganancia, recorte, fundidos y afinación a mano', 'Gain, trim, fades and manual tuning'),
    action: act.openEditor,
  });
  items.push({
    label: ctx.clip.muted ? tr('Activar el clip', 'Unmute clip') : tr('Silenciar el clip', 'Mute clip'),
    action: act.toggleMute,
  });
  return items;
}

/** El `printed` del contexto del menú para un clip (vacío si no tiene toma impresa). */
export function printedTakeContext(
  project: Pick<Project, 'printedTakes'>,
  clip: Pick<Clip, 'id' | 'sampleId'>,
): { printed?: 'raw' | 'printed' | 'other' } {
  const take = printedTakeOf(project, clip.id);
  return take ? { printed: printedTakeState(take, clip) } : {};
}

/** Etiqueta del paso de undo al elegir toma. */
export function printedTakeLabel(use: 'raw' | 'printed'): string {
  return use === 'raw' ? USE_RAW_TAKE_LABEL : USE_PRINTED_TAKE_LABEL;
}
