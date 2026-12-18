/**
 * El historial guarda una FOTO de cada comando, no el objeto que acabó dentro
 * del proyecto (crítico ronda 2, N-02).
 *
 * `applyCommand` mete en el proyecto los objetos del comando tal cual: el
 * `pattern` de un `addPattern` pasa a ser `project.patterns[id]`. Si el
 * historial anotaba ese mismo objeto, el `addNotes` siguiente lo llenaba
 * también en la entrada ya anotada, y volver a despachar el historial desde el
 * principio —lo que hace el traspaso del cambio de idioma— chocaba con «Ya
 * existe: nota». Era justo el lote de «Componer»: el idioma cambiaba sin Ctrl+Z.
 */

import { describe, expect, it } from 'vitest';
import { applyCommand, createPattern, newId, ProjectStore, serializeProject, parseProject, type Command, type Note } from '../src/index';

function note(start: number): Note {
  return { id: newId(), start, duration: 1, key: 36, velocity: 0.9, pan: 0, slide: false };
}

/** Lo que hace el Compositor: un patrón nuevo y, en el MISMO lote, sus notas. */
function composeLike(store: ProjectStore): { patternId: string } {
  const pattern = createPattern(1, 'Bombo · Hook');
  const channelId = store.project.channelOrder[0] ?? 'ch';
  const cmd: Command = {
    type: 'batch',
    label: 'Componer',
    commands: [
      { type: 'addPattern', pattern },
      { type: 'addNotes', patternId: pattern.id, channelId, notes: [note(0), note(1)] },
    ],
  };
  store.dispatch(cmd, { label: 'Componer' });
  return { patternId: pattern.id };
}

describe('el historial no se enlaza con el proyecto vivo', () => {
  it('el addPattern anotado sigue vacío aunque el lote le meta notas después', () => {
    const store = new ProjectStore();
    const { patternId } = composeLike(store);
    const entry = store.history[0]!.command;
    if (entry.type !== 'batch') throw new Error('esperaba un lote');
    const add = entry.commands[0]!;
    if (add.type !== 'addPattern') throw new Error('esperaba addPattern');
    expect(Object.values(add.pattern.notes).flat()).toHaveLength(0);
    // Y el proyecto sí tiene sus notas.
    expect(Object.values(store.project.patterns[patternId]!.notes).flat()).toHaveLength(2);
  });

  it('deshacer hasta el principio y volver a despachar el historial da el mismo proyecto', () => {
    const store = new ProjectStore();
    const base = serializeProject(store.project);
    composeLike(store);
    store.dispatch({ type: 'setTempo', tempo: 141 });
    // Undo / redo también aplican una copia del inverso: el comando que vuelve
    // al pasado no se queda enlazado con lo que repone.
    store.undo();
    store.undo();
    store.redo();
    store.redo();
    const replay = parseProject(base);
    for (const e of store.history) applyCommand(replay, structuredClone(e.command));
    expect(JSON.parse(serializeProject(replay))).toEqual(JSON.parse(serializeProject(store.project)));
  });
});
