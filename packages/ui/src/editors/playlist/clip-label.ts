/**
 * Nombre visible de un clip de la Playlist: patrón, sample o parámetro
 * automatizado, en el idioma de la interfaz.
 *
 * Los nombres de fábrica se traducen al pintarlos (`localizedDefaultName`), sin
 * tocar el proyecto: «Caja · Verso» del Compositor y «Voz · toma 1» de una
 * grabación salían en español con la interfaz en inglés, y el clip de
 * automatización decía «Auto · volume» —la clave cruda— en español (crítico
 * ronda 2, N-03).
 *
 * Puro: `test/clip-label.test.ts`.
 */

import { mixParamLabel, paramLabel, paramSpecOf, tr, type Clip, type ParamRef, type Project } from '@orbit/core';
import { localizedDefaultName } from '../../i18n/default-names';

/** El parámetro automatizado, corto: «Volumen», «Cutoff», «Panorama». */
export function automationParamLabel(ref: ParamRef, project: Project): string {
  if (ref.kind === 'channel' || ref.kind === 'effect' || ref.kind === 'channelFx') {
    const spec = paramSpecOf(ref, project);
    return spec ? paramLabel(spec.label) : ref.param;
  }
  return mixParamLabel(ref.param);
}

/**
 * El título de un clip de audio cuyo archivo no está en este equipo. Va DELANTE
 * del nombre: en un clip estrecho solo se lee el principio, y esto explica por
 * qué no suena.
 */
export function missingClipLabel(label: string): string {
  return tr(`Falta el audio · ${label}`, `Audio missing · ${label}`);
}

export function clipLabel(clip: Clip, project: Project): string {
  if (clip.kind === 'pattern') {
    // El nombre de fábrica («Patrón 1») en el idioma de la interfaz (C-14).
    const name = clip.patternId ? project.patterns[clip.patternId]?.name : undefined;
    return name ? localizedDefaultName(name) : tr('Patrón', 'Pattern');
  }
  if (clip.kind === 'audio') {
    const name = clip.sampleId ? project.samples[clip.sampleId]?.name : undefined;
    return name ? localizedDefaultName(name) : 'Audio';
  }
  return clip.target ? `Auto · ${automationParamLabel(clip.target, project)}` : tr('Automatización', 'Automation');
}
