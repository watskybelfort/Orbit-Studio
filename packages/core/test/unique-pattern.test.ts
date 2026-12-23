/** «Hacer único» (crítica 91 §2.4): copiar un clip, hacerlo único y cambiarle un bombo. */

import { describe, expect, it } from 'vitest';
import { commandProblem, createEmptyProject, createPattern, ProjectStore, uniquePatternCommands, type Clip, type Id, type Note } from '../src';

const note = (id: string, start: number): Note => ({ id, key: 60, start, duration: 0.25, velocity: 0.8, pan: 0, slide: false });

/** Tres versos con el mismo patrón, dos estribillos con otro, y un audio. */
function song() {
  const project = createEmptyProject('Únicos');
  const track = Object.values(project.playlistTracks)[0]!.id;
  const [verse, hook] = [project.patterns[project.patternOrder[0]!]!, createPattern(1)];
  verse.name = 'Bombo · Verso';
  hook.name = 'Bombo · Hook';
  project.patterns[hook.id] = hook;
  project.patternOrder.push(hook.id);
  verse.notes['bombo'] = [note('v0', 0), note('v1', 1.5)];
  hook.notes['bombo'] = [note('h0', 0)];
  const clip = (id: Id, start: number, patternId?: Id): Clip => ({
    id, kind: patternId ? 'pattern' : 'audio', playlistTrackId: track, start, length: 8, muted: false, ...(patternId ? { patternId } : { sampleId: 's' }),
  });
  for (const c of [clip('v1', 0, verse.id), clip('v2', 8, verse.id), clip('v3', 16, verse.id), clip('h1', 24, hook.id), clip('h2', 32, hook.id), clip('voz', 40)]) {
    project.clips[c.id] = c;
  }
  const store = new ProjectStore(project);
  const unique = (...ids: Id[]) => {
    const plan = uniquePatternCommands(store.project, ids);
    if (plan) store.dispatch({ type: 'batch', label: 'Hacer único', commands: plan.commands });
    return plan;
  };
  return { store, verse: verse.id, hook: hook.id, unique, pattern: (clipId: Id) => store.project.patterns[store.project.clips[clipId]!.patternId!]! };
}

describe('hacer único', () => {
  it('un clip deja de compartir: cambiarle un golpe no toca los otros dos', () => {
    const { store, unique, pattern, verse } = song();
    unique('v2');
    expect(pattern('v2').id).not.toBe(verse);
    expect(pattern('v2').notes['bombo']!.map((n) => n.start)).toEqual([0, 1.5]);
    store.dispatch({ type: 'addNotes', patternId: pattern('v2').id, channelId: 'bombo', notes: [note('nuevo', 3)] });
    expect(pattern('v1').notes['bombo']).toHaveLength(2);
    expect(pattern('v3').id).toBe(verse);
    expect(pattern('v2').notes['bombo']).toHaveLength(3);
  });

  it('las notas de la copia tienen su propio id', () => {
    const { unique, pattern } = song();
    unique('v2');
    const own = new Set(pattern('v1').notes['bombo']!.map((n) => n.id));
    expect(pattern('v2').notes['bombo']!.some((n) => own.has(n.id))).toBe(false);
  });

  it('dos clips del mismo patrón elegidos a la vez siguen siendo iguales entre sí', () => {
    const { store, unique, pattern, verse } = song();
    unique('v2', 'v3');
    expect(pattern('v2').id).toBe(pattern('v3').id);
    expect(pattern('v1').id).toBe(verse);
    expect(store.project.patternOrder).toHaveLength(3);
  });

  it('una copia por patrón, detrás del suyo y con su color', () => {
    const { store, unique, pattern, verse, hook } = song();
    unique('v3', 'h2');
    expect(store.project.patternOrder).toEqual([verse, pattern('v3').id, hook, pattern('h2').id]);
    expect(pattern('h2').color).toBe(store.project.patterns[hook]!.color);
    expect(pattern('h2').name).toBe('Bombo · Hook (2)');
  });

  it('numera, y no encadena «(2) (2)»', () => {
    const { unique, pattern } = song();
    unique('v2');
    expect(pattern('v2').name).toBe('Bombo · Verso (2)');
    unique('v3');
    expect(pattern('v3').name).toBe('Bombo · Verso (3)');
  });

  it('un solo Deshacer lo devuelve todo como estaba', () => {
    const { store, unique } = song();
    const before = JSON.stringify(store.project);
    unique('v2', 'h2');
    store.undo();
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('lo que ya era único, el audio y un clip huérfano no hacen nada', () => {
    const { store, unique } = song();
    expect(unique('v1', 'v2', 'v3')).toBeNull();
    expect(unique('voz')).toBeNull();
    expect(unique('no existe')).toBeNull();
    store.project.clips['h1']!.patternId = 'borrado';
    expect(unique('h1')).toBeNull();
  });

  it('cuenta también los clips de otra versión del arreglo', () => {
    const { store, unique, pattern, verse } = song();
    const other = { id: 'otra', name: 'Corta' };
    store.dispatch({ type: 'addArrangement', arrangement: other });
    store.dispatch({ type: 'addPlaylistTrack', track: { ...Object.values(store.project.playlistTracks)[0]!, id: 'pista', arrangementId: 'otra' } });
    store.dispatch({ type: 'addClips', clips: [{ ...store.project.clips['h1']!, id: 'x', playlistTrackId: 'pista', patternId: verse }] });
    unique('v1', 'v2', 'v3');
    expect(pattern('v1').id).not.toBe(verse);
    expect(pattern('x').id).toBe(verse);
  });

  it('la sala lo acepta entero', () => {
    const { store } = song();
    const { commands } = uniquePatternCommands(store.project, ['v2', 'h2'])!;
    expect(commands.map((c) => commandProblem(c))).toEqual(commands.map(() => null));
  });
});
