/**
 * El patrón y el canal en uso (90 §8.9).
 *
 * Lo elegido es estado de la interfaz: nadie lo limpia al borrar, al abrir otro
 * proyecto ni cuando un compañero de sala borra. Once sitios resolvían cada uno
 * a su manera qué hacer entonces; esta es la única regla.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand } from '../src/commands';
import { createChannel, createEmptyProject, createPattern } from '../src/model/defaults';
import { channelInUse, patternInUse } from '../src/model/in-use';
import type { Project } from '../src/model/types';

/** Tres patrones y dos canales, con los ids a mano. */
function base(): { project: Project; patterns: [string, string, string]; channels: [string, string] } {
  const project = createEmptyProject('En uso');
  const segundo = createPattern(1, 'Segundo');
  const tercero = createPattern(2, 'Tercero');
  applyCommand(project, { type: 'addPattern', pattern: segundo });
  applyCommand(project, { type: 'addPattern', pattern: tercero });
  const bajo = createChannel('synth', 0, 'Bajo');
  const lead = createChannel('synth', 1, 'Lead');
  applyCommand(project, { type: 'addChannel', channel: bajo });
  applyCommand(project, { type: 'addChannel', channel: lead });
  return { project, patterns: [project.patternOrder[0]!, segundo.id, tercero.id], channels: [bajo.id, lead.id] };
}

describe('patternInUse', () => {
  it('es el elegido mientras exista', () => {
    const { project, patterns } = base();
    expect(patternInUse(project, patterns[2])).toBe(patterns[2]);
  });

  it('sin elegir ninguno es el primero de la lista', () => {
    const { project, patterns } = base();
    expect(patternInUse(project, null)).toBe(patterns[0]);
  });

  it('con varias elecciones manda la primera que siga existiendo', () => {
    const { project, patterns } = base();
    expect(patternInUse(project, undefined, patterns[1])).toBe(patterns[1]);
    expect(patternInUse(project, patterns[2], patterns[1])).toBe(patterns[2]);
  });

  it('si el elegido se borró, vuelve al primero', () => {
    const { project, patterns } = base();
    applyCommand(project, { type: 'removePattern', patternId: patterns[1] });
    expect(patternInUse(project, patterns[1])).toBe(patterns[0]);
  });

  it('se salta un id de la lista que ya no tiene patrón', () => {
    // Puede llegar así de una sala: la lista y el almacén viajan aparte.
    const { project, patterns } = base();
    delete project.patterns[patterns[0]];
    expect(patternInUse(project, null)).toBe(patterns[1]);
  });

  it('sin patrones no se inventa ninguno', () => {
    expect(patternInUse({ patterns: {}, patternOrder: [] }, 'fantasma')).toBeUndefined();
  });
});

describe('channelInUse', () => {
  it('manda la primera elección que siga existiendo', () => {
    const { project, channels } = base();
    expect(channelInUse(project, channels[1], channels[0])).toBe(channels[1]);
    expect(channelInUse(project, null, channels[1])).toBe(channels[1]);
    expect(channelInUse(project, 'de-otro-proyecto', channels[1])).toBe(channels[1]);
  });

  it('sin ninguna elección viva es el primer canal del rack', () => {
    const { project } = base();
    expect(channelInUse(project, 'de-otro-proyecto', null)).toBe(project.channelOrder[0]);
  });

  it('en un proyecto sin canales no hay canal en uso', () => {
    expect(channelInUse({ channels: {}, channelOrder: [] }, 'fantasma')).toBeUndefined();
  });
});
