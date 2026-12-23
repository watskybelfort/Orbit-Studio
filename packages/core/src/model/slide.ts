/**
 * El slide (PRO-03): cómo llega la altura de una nota a la siguiente sin volver a atacar.
 *
 * Una sola cuenta para el motor, el MIDI que se exporta y la rampa del piano roll: si cada uno llevara la suya, lo que se
 * ve no sería lo que suena.
 */

import type { Channel, InstrumentKind, Project } from './types';

/** Lo curvo del slide: sale rápido y aterriza suave, como un 808 de verdad. */
export const SLIDE_CURVE = 3.5;

/** Cuánto del salto lleva hecho (0 a 1) a la fracción `u` de su largo. Empieza en la nota de antes y acaba EN la nueva. */
export function slideShape(u: number): number {
  if (!(u > 0)) return 0;
  return u >= 1 ? 1 : (1 - Math.exp(-SLIDE_CURVE * u)) / (1 - Math.exp(-SLIDE_CURVE));
}

/**
 * ¿El slide dura lo que la nota slide (como en FL), o lo que diga la perilla Glide? En un sample siempre la nota; en
 * Orbit Sub lo elige el canal, y los de antes siguen con su Glide.
 */
export function slideFollowsNote(kind: InstrumentKind, params: Readonly<Record<string, number>>): boolean {
  return kind === 'sampler' || (kind === 'sub808' && (params['slideLen'] ?? 0) >= 0.5);
}

/**
 * Con qué nace un canal hecho A MANO (el botón +, `add_channel`): un 808 es una sola voz y su slide dura lo que la nota.
 * No son los valores de fábrica porque esos los leen también los proyectos viejos, que tienen que sonar igual.
 */
export function freshInstrumentParams(kind: InstrumentKind): Record<string, number> {
  return kind === 'sub808' ? { voiceMode: 1, slideLen: 1 } : {};
}

/** Los beats que suena una nota del canal aunque sea corta: los de su sample si suena entero, y si no 0. */
export function ringBeats(project: Pick<Project, 'samples' | 'tempo'>, channel: Pick<Channel, 'kind' | 'params' | 'sampleId'>): number {
  if (channel.kind !== 'sampler' || (channel.params['oneShot'] ?? 0) < 0.5 || (channel.params['loop'] ?? 0) >= 0.5) return 0;
  const seconds = channel.sampleId ? project.samples[channel.sampleId]?.duration ?? 0 : 0;
  return (seconds * project.tempo) / 60;
}
