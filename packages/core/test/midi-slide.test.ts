/**
 * Crítico de usuario 2026-12-17 · C-04: el .mid exportado perdía el glide del 808
 * (0 eventos de pitch bend). El slide se escribe como el motor lo toca: la nota
 * que atacó se alarga hasta el final de la cadena y cada slide es una rampa de
 * pitch bend con la curva del glide, con el rango declarado por RPN 0.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  decodeMidi,
  newId,
  type Note,
} from '../src/index';
import { encodeMidi, MAX_BEND_RANGE } from '../src/midi/encode';

function note(start: number, duration: number, key: number, slide = false): Note {
  return { id: newId(), start, duration, key, velocity: 0.8, pan: 0, slide };
}

function project808(notes: Note[], glide = 0.06, tempo = 140) {
  const p = createEmptyProject('808');
  applyCommand(p, { type: 'setTempo', tempo });
  const ch = createChannel('sub808', 0, '808');
  ch.params['glide'] = glide;
  applyCommand(p, { type: 'addChannel', channel: ch });
  const patternId = p.patternOrder[0]!;
  applyCommand(p, { type: 'addNotes', patternId, channelId: ch.id, notes });
  return { p, patternId };
}

/** CC del archivo crudo (el decodificador solo expone notas y bends). */
function controlChanges(bytes: Uint8Array): { cc: number; value: number }[] {
  const out: { cc: number; value: number }[] = [];
  for (let i = 0; i + 2 < bytes.length; i++) {
    if ((bytes[i]! & 0xf0) === 0xb0 && bytes[i + 1]! < 128 && bytes[i + 2]! < 128) {
      out.push({ cc: bytes[i + 1]!, value: bytes[i + 2]! });
    }
  }
  return out;
}

describe('C-04: el slide del 808 viaja al .mid como pitch bend', () => {
  it('Do → slide a Mi♭ → slide a Fa: una nota alargada y dos rampas que llegan a la altura', () => {
    const { p, patternId } = project808([
      note(0, 1, 36),
      note(0.5, 1, 39, true),
      note(1.25, 1, 41, true),
    ]);
    const bytes = encodeMidi(p, { mode: 'pattern', patternId });
    const midi = decodeMidi(bytes);
    const track = midi.tracks[0]!;

    // Una sola nota (la que atacó), alargada hasta el final de la cadena.
    expect(track.notes).toHaveLength(1);
    expect(track.notes[0]!.key).toBe(36);
    expect(track.notes[0]!.start).toBe(0);
    expect(track.notes[0]!.duration).toBeCloseTo(2.25, 5);

    const bends = track.bends ?? [];
    expect(bends.length).toBeGreaterThan(4);
    // Rango declarado por RPN 0: cubre el salto más grande (5 st) y no menos de 2.
    expect(bends.every((b) => b.range === 5)).toBe(true);
    // Empieza recto, en el tick 0.
    expect(bends[0]).toMatchObject({ beat: 0, value: 8192 });
    // Antes del primer slide no se mueve nada.
    expect(bends.filter((b) => b.beat > 0 && b.beat < 0.5)).toHaveLength(0);
    // La primera rampa casi llega a +3 st antes del segundo slide (0,75 beats =
    // 5,4τ: el motor también va por el 99,5 % en Hz cuando empieza el siguiente).
    const antesDelSegundo = bends.filter((b) => b.beat < 1.25);
    expect(antesDelSegundo.at(-1)!.semitones).toBeGreaterThan(2.95);
    expect(antesDelSegundo.at(-1)!.semitones).toBeLessThanOrEqual(3);
    // Monótona hacia arriba (sin dientes) y de curva rápida al principio:
    const rampa = bends.filter((b) => b.beat >= 0.5 && b.beat < 1.25).map((b) => b.semitones);
    for (let i = 1; i < rampa.length; i++) expect(rampa[i]!).toBeGreaterThanOrEqual(rampa[i - 1]!);
    // A 1τ (60 ms a 140 BPM = 0,14 beats) la curva del motor va por ~2/3 en Hz.
    const unTau = bends.filter((b) => b.beat >= 0.5 && b.beat <= 0.5 + 0.14).at(-1)!;
    expect(unTau.semitones).toBeGreaterThan(1.6);
    expect(unTau.semitones).toBeLessThan(2.4);
    // La segunda llega a +5 st y el canal vuelve a 0 al final.
    const altos = bends.filter((b) => b.beat >= 1.25);
    expect(Math.max(...altos.map((b) => b.semitones))).toBeCloseTo(5, 2);
    expect(bends.at(-1)!.value).toBe(8192);

    // RPN 0 escrito y cerrado con el RPN nulo.
    const ccs = controlChanges(bytes);
    expect(ccs.slice(0, 6)).toEqual([
      { cc: 101, value: 0 },
      { cc: 100, value: 0 },
      { cc: 6, value: 5 },
      { cc: 38, value: 0 },
      { cc: 101, value: 127 },
      { cc: 100, value: 127 },
    ]);
  });

  it('slide hacia abajo de una octava: rango 12, bend negativo', () => {
    const { p, patternId } = project808([note(0, 1, 48), note(0.75, 1, 36, true)]);
    const track = decodeMidi(encodeMidi(p, { mode: 'pattern', patternId })).tracks[0]!;
    const bends = track.bends!;
    expect(bends[0]!.range).toBe(12);
    expect(Math.min(...bends.map((b) => b.semitones))).toBeCloseTo(-12, 2);
  });

  it('sin slides la pista es la de siempre: ni RPN ni bend', () => {
    const { p, patternId } = project808([note(0, 1, 36), note(1, 1, 39)]);
    const bytes = encodeMidi(p, { mode: 'pattern', patternId });
    const track = decodeMidi(bytes).tracks[0]!;
    expect(track.bends).toBeUndefined();
    expect(controlChanges(bytes)).toHaveLength(0);
    expect(track.notes.map((n) => n.key)).toEqual([36, 39]);
  });

  it('un slide sin voz sonando ataca como nota normal (igual que el motor)', () => {
    const { p, patternId } = project808([note(0, 1, 36), note(2, 1, 41, true)]);
    const track = decodeMidi(encodeMidi(p, { mode: 'pattern', patternId })).tracks[0]!;
    expect(track.notes.map((n) => n.key)).toEqual([36, 41]);
    expect(track.bends).toBeUndefined();
  });

  it('una nota normal tras una cadena doblada sale afinada: el bend vuelve a 0 antes', () => {
    const { p, patternId } = project808([
      note(0, 1, 36),
      note(0.5, 0.5, 43, true),
      note(1, 1, 36),
    ]);
    const track = decodeMidi(encodeMidi(p, { mode: 'pattern', patternId })).tracks[0]!;
    expect(track.notes.map((n) => n.key)).toEqual([36, 36]);
    const enUno = track.bends!.filter((b) => b.beat === 1);
    expect(enUno.at(-1)!.value).toBe(8192);
  });

  it(`un salto de más de ${MAX_BEND_RANGE} semitonos se exporta como nota nueva`, () => {
    const { p, patternId } = project808([note(0, 1, 24), note(0.5, 1, 60, true)]);
    const track = decodeMidi(encodeMidi(p, { mode: 'pattern', patternId })).tracks[0]!;
    expect(track.notes.map((n) => n.key)).toEqual([24, 60]);
    expect(track.bends).toBeUndefined();
  });

  it('con glide 0 (Prisma sin portamento) el bend salta sin rampa', () => {
    const { p, patternId } = project808([note(0, 1, 36), note(0.5, 1, 38, true)], 0);
    const bends = decodeMidi(encodeMidi(p, { mode: 'pattern', patternId })).tracks[0]!.bends!;
    const enSlide = bends.filter((b) => b.beat === 0.5);
    expect(enSlide).toHaveLength(1);
    expect(enSlide[0]!.semitones).toBeCloseTo(2, 3);
  });

  it('en modo canción, a través de un clip', () => {
    const { p, patternId } = project808([note(0, 1, 36), note(0.5, 1, 39, true)]);
    const trackId = Object.keys(p.playlistTracks)[0]!;
    applyCommand(p, {
      type: 'addClips',
      clips: [{ id: newId(), kind: 'pattern', playlistTrackId: trackId, start: 4, length: 4, muted: false, patternId }],
    });
    const track = decodeMidi(encodeMidi(p, { mode: 'song' })).tracks[0]!;
    expect(track.notes).toHaveLength(1);
    expect(track.bends!.some((b) => b.beat >= 4.5 && b.semitones > 2.9)).toBe(true);
  });
});
