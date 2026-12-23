/** En qué patrón se abre el Piano Roll de un canal que está vacío en el activo. */
import { beforeEach, describe, expect, it } from 'vitest';
import { createEmptyProject, type Clip, type Note, type Project } from '@orbit/core';
import { patternForChannel } from '../src/state/open-piano-roll';

const note = { id: 'n', start: 0, duration: 1, key: 60, velocity: 0.8, pan: 0, slide: false } as Note;
let project: Project;

/** `{ patrón: [canales con notas] }`, en ese orden. */
function fill(patterns: Record<string, string[]>): void {
  project.channelOrder = ['kick', 'lead', 'hats'];
  project.patternOrder = Object.keys(patterns);
  project.patterns = Object.fromEntries(
    Object.entries(patterns).map(([id, channels]) => [
      id,
      { id, name: id, color: '', length: 4, notes: Object.fromEntries(channels.map((c) => [c, [note]])) },
    ]),
  );
}
const clip = (id: string, patternId: string, start: number): Clip =>
  ({ id, kind: 'pattern', patternId, playlistTrackId: 't', start, length: 4, muted: false }) as Clip;

beforeEach(() => {
  project = createEmptyProject();
  project.clips = {};
});

describe('patternForChannel', () => {
  it('con las partes por separado, va al patrón que suena a la vez que el activo', () => {
    fill({ 'kick-verso': ['kick'], 'kick-hook': ['kick'], 'lead-verso': ['lead'], 'lead-hook': ['lead'] });
    project.clips = { a: clip('a', 'kick-verso', 0), b: clip('b', 'kick-hook', 4), c: clip('c', 'lead-verso', 0), d: clip('d', 'lead-hook', 4) };
    expect(patternForChannel(project, 'lead', 'kick-hook')).toBe('lead-hook');
    expect(patternForChannel(project, 'lead', 'kick-verso')).toBe('lead-verso');
  });

  it('sin arreglo, al primero de los suyos', () => {
    fill({ k: ['kick'], l1: ['lead'], l2: ['lead'] });
    expect(patternForChannel(project, 'lead', 'k')).toBe('l1');
  });

  it('se queda si ya tiene notas, si no las tiene en ninguno o si el patrón es nuevo', () => {
    fill({ k: ['kick'], l: ['lead'], nuevo: [] });
    expect(patternForChannel(project, 'lead', 'l')).toBe('l');
    expect(patternForChannel(project, 'hats', 'k')).toBe('k');
    expect(patternForChannel(project, 'lead', 'nuevo')).toBe('nuevo');
  });

  it('se queda si en este tema esos canales comparten patrón: aquí falta escribir la parte', () => {
    fill({ uno: ['kick', 'lead'], dos: ['kick'] });
    expect(patternForChannel(project, 'lead', 'dos')).toBe('dos');
  });
});
