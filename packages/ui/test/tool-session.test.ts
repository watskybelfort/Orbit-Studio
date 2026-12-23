/**
 * Una herramienta de notas con su panel abierto: qué pasa al pintar una pasada
 * nueva y al cancelar cuando de por medio hubo un Ctrl+Z.
 *
 * El bug medido: 3 notas → pasada del arp → Ctrl+Z → Cancelar = 6 notas. La
 * causa estaba en que "la entrada no está arriba" se leía como "hay que
 * restaurar a mano" sin distinguir si la pasada seguía aplicada debajo o si el
 * Ctrl+Z la había mandado al redoStack (y el proyecto ya tenía las originales).
 *
 * `tool-session.ts` es puro y recibe el store mínimo, así que la secuencia se
 * ejercita contra un `ProjectStore` REAL — con sus comandos y su historial —
 * sin montar el componente.
 */

import { describe, expect, it } from 'vitest';
import {
  arpeggiate,
  createChannel,
  ProjectStore,
  strum,
  type ArpeggiateOptions,
  type Note,
} from '@orbit/core';
import {
  cancelToolSession,
  openToolSession,
  previewToolSession,
  toolEntryState,
} from '../src/editors/pianoroll/tool-session';

const OPTS: ArpeggiateOptions = { rate: 0.25, mode: 'up' };
const arp = (opts = OPTS) => (base: Note[]) => arpeggiate(base, opts);

function nota(id: string, key: number): Note {
  return { id, start: 0, duration: 1, key, velocity: 0.8, pan: 0, slide: false };
}

/** Canal + patrón + tres notas, por el bus de comandos. */
function rig() {
  const store = new ProjectStore();
  const channel = createChannel('sampler', 0, 'Lead');
  store.dispatch({ type: 'addChannel', channel });
  const patternId = store.project.patternOrder[0]!;
  const notes = [nota('n0', 60), nota('n1', 64), nota('n2', 67)];
  store.dispatch({ type: 'addNotes', patternId, channelId: channel.id, notes });
  const liveNotes = (): Note[] => store.project.patterns[patternId]!.notes[channel.id] ?? [];
  const ids = () => liveNotes().map((n) => n.id).sort();
  return { store, channelId: channel.id, patternId, notes, liveNotes, ids };
}

describe('toolEntryState', () => {
  it('traduce la vista del historial a un estado sin ambigüedad', () => {
    const store = new ProjectStore();
    store.dispatch({ type: 'setTempo', tempo: 100 });
    const primera = store.historyView().entries[0]!.id;
    store.dispatch({ type: 'setSwing', swing: 0.2 });
    const segunda = store.historyView().entries[1]!.id;

    expect(toolEntryState(store.historyView(), null)).toBe('none');
    expect(toolEntryState(store.historyView(), 'no-existe')).toBe('lost');
    // La última aplicada está "arriba"; la anterior sigue aplicada pero debajo.
    expect(toolEntryState(store.historyView(), segunda)).toBe('top');
    expect(toolEntryState(store.historyView(), primera)).toBe('applied');

    // Un Ctrl+Z manda la última al futuro: deshecha, no "debajo".
    store.undo();
    expect(toolEntryState(store.historyView(), segunda)).toBe('undone');
    expect(toolEntryState(store.historyView(), primera)).toBe('top');
  });
});

describe('Ctrl+Z con el panel del arp abierto', () => {
  it('cancelar después del Ctrl+Z deja las 3 notas originales, no 6', () => {
    const { store, channelId, patternId, notes, liveNotes, ids } = rig();
    const session = openToolSession(patternId, channelId, notes);

    const generadas = previewToolSession(store, session, 'Arpegiar', arp());
    expect(generadas).not.toBeNull();
    expect(liveNotes()).toHaveLength(generadas!.length);

    // Ctrl+Z del usuario: la pasada se deshace y vuelven las originales.
    store.undo();
    expect(ids()).toEqual(notes.map((n) => n.id).sort());

    // Cancelar con la entrada ya deshecha: no hay nada que restaurar.
    cancelToolSession(store, session);
    expect(liveNotes()).toHaveLength(3);
    expect(ids()).toEqual(notes.map((n) => n.id).sort());
  });

  it('mover una perilla después del Ctrl+Z reemplaza las originales, no las duplica', () => {
    const { store, channelId, patternId, notes, liveNotes, ids } = rig();
    const session = openToolSession(patternId, channelId, notes);

    previewToolSession(store, session, 'Arpegiar', arp());
    store.undo();
    const segunda = previewToolSession(store, session, 'Arpegiar', arp({ ...OPTS, octaves: 2 }));

    expect(segunda).not.toBeNull();
    expect(liveNotes()).toHaveLength(segunda!.length);
    // Ninguna de las originales sobrevive: se quitaron antes de añadir.
    for (const n of notes) expect(ids()).not.toContain(n.id);
    // Y la segunda pasada es la de `octaves: 2`, no la primera repetida.
    expect(segunda!.length).toBe(arpeggiate(notes, { ...OPTS, octaves: 2 }).length);
    expect(liveNotes().some((n) => n.key >= 72)).toBe(true);
  });

  it('cancelar con la pasada aplicada pero debajo restaura a mano, sin tocar el cambio de encima', () => {
    const { store, channelId, patternId, notes, liveNotes, ids } = rig();
    const session = openToolSession(patternId, channelId, notes);

    previewToolSession(store, session, 'Arpegiar', arp());
    store.dispatch({ type: 'setTempo', tempo: 90 });
    cancelToolSession(store, session);

    expect(store.project.tempo).toBe(90);
    expect(liveNotes()).toHaveLength(3);
    expect(ids()).toEqual(notes.map((n) => n.id).sort());
  });

  it('aceptar sin cancelar deja la pasada aplicada y el Ctrl+Z posterior la deshace entera', () => {
    const { store, channelId, patternId, notes, liveNotes, ids } = rig();
    const session = openToolSession(patternId, channelId, notes);
    previewToolSession(store, session, 'Arpegiar', arp());
    const conArp = liveNotes().length;

    // Aceptar solo cierra el panel (el componente lo hace): el estado sigue.
    expect(conArp).toBeGreaterThan(3);
    store.undo();
    expect(liveNotes()).toHaveLength(3);
    expect(ids()).toEqual(notes.map((n) => n.id).sort());
  });
});

describe('otras herramientas', () => {
  it('una pasada tras otra parte siempre de las notas del principio, y es un solo deshacer', () => {
    const { store, channelId, patternId, notes, liveNotes } = rig();
    const antes = store.historyView().present;
    const session = openToolSession(patternId, channelId, notes);
    for (const spread of [0.4, 0.1, 0.2]) previewToolSession(store, session, 'Strum', (base) => strum(base, { spread, direction: 'up' }));

    // Tres vueltas de perilla no suman abanicos: cuenta la última.
    expect(liveNotes().map((n) => [n.id, n.start])).toEqual([['n0', 0], ['n1', 0.1], ['n2', 0.2]]);
    expect(store.historyView().present).toBe(antes + 1);
    store.undo();
    expect(liveNotes().map((n) => n.start)).toEqual([0, 0, 0]);
  });

  it('cambiar de herramienta con el panel abierto parte de las notas de antes de la primera', () => {
    const { store, channelId, patternId, notes, liveNotes } = rig();
    const first = openToolSession(patternId, channelId, notes);
    previewToolSession(store, first, 'Arpegiar', arp());
    cancelToolSession(store, first);
    const second = openToolSession(patternId, channelId, first.base);
    previewToolSession(store, second, 'Strum', (base) => strum(base, { spread: 0.2, direction: 'down' }));

    expect(liveNotes()).toHaveLength(3);
    cancelToolSession(store, second);
    expect(liveNotes()).toEqual(notes);
  });

  it('con otro canal elegido, las notas que se reponen son las del suyo', () => {
    const { store, channelId, patternId, notes, liveNotes } = rig();
    const session = openToolSession(patternId, channelId, notes);
    previewToolSession(store, session, 'Arpegiar', arp());
    store.dispatch({ type: 'addChannel', channel: createChannel('sampler', 1, 'Otro') });
    cancelToolSession(store, session);
    expect(liveNotes().map((n) => n.id).sort()).toEqual(['n0', 'n1', 'n2']);
    expect(Object.keys(store.project.patterns[patternId]!.notes)).toEqual([channelId]);
  });
});
