/**
 * Armonía por tramo (`analysis/harmony.ts`): tonalidad global y acorde por
 * compás desde las notas MIDI y desde el audio del beat.
 *
 * El caso que se fija es el del flujo del usuario: una progresión i–VI–III–VII
 * en La menor con un 808 en las fundamentales. Desde las notas tiene que salir
 * EXACTA (cuatro acordes, raíces correctas, La menor); renderizada por el motor
 * real y analizada como audio, al menos 3 de cada 4 compases con la raíz bien.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  createPattern,
  newId,
  type Note,
  type Project,
} from '@orbit/core';
import { compileProject } from '../src/compile';
import { renderProject } from '../src/render/offline';
import { chordAt, chordLabel, harmonyFromAudio, harmonyFromNotes } from '../src/analysis/harmony';

const SR = 44100;

/** Raíces (MIDI de la octava de acordes) y calidades de i–VI–III–VII en La menor. */
const PROGRESION = [
  { root: 57, triad: [57, 60, 64], name: 'Lam' }, // A C E
  { root: 53, triad: [53, 57, 60], name: 'Fa' }, // F A C
  { root: 60, triad: [60, 64, 67], name: 'Do' }, // C E G
  { root: 55, triad: [55, 59, 62], name: 'Sol' }, // G B D
];

function nota(start: number, duration: number, key: number, velocity = 0.8): Note {
  return { id: newId(), start, duration, key, velocity, pan: 0, slide: false };
}

/**
 * Proyecto con acordes (synth) y 808 (sub808) tocando la progresión `vueltas`
 * veces, un compás por acorde. `septimaEnVI` añade la 7ª mayor al VI (Fa maj7).
 */
function proyecto(vueltas = 1, septimaEnVI = false): Project {
  const p = createEmptyProject();
  const synth = createChannel('synth', 0, 'Acordes');
  const sub = createChannel('sub808', 1, '808');
  const drums = createChannel('drums', 2, 'Batería');
  applyCommand(p, { type: 'addChannel', channel: synth });
  applyCommand(p, { type: 'addChannel', channel: sub });
  applyCommand(p, { type: 'addChannel', channel: drums });
  const pattern = { ...createPattern(0, 'Progresión'), length: 16 * vueltas };
  applyCommand(p, { type: 'addPattern', pattern });
  const acordes: Note[] = [];
  const bajos: Note[] = [];
  const golpes: Note[] = [];
  for (let v = 0; v < vueltas; v++) {
    PROGRESION.forEach((c, i) => {
      const at = (v * 4 + i) * 4;
      for (const k of c.triad) acordes.push(nota(at, 4, k));
      if (septimaEnVI && i === 1) acordes.push(nota(at, 4, 64)); // Mi: Fa maj7
      bajos.push(nota(at, 3.5, c.root - 24, 0.9));
      // Una batería en Do5 todo el rato: NO es un Do.
      for (let b = 0; b < 4; b++) golpes.push(nota(at + b, 0.25, 60, 1));
    });
  }
  applyCommand(p, { type: 'addNotes', patternId: pattern.id, channelId: synth.id, notes: acordes });
  applyCommand(p, { type: 'addNotes', patternId: pattern.id, channelId: sub.id, notes: bajos });
  applyCommand(p, { type: 'addNotes', patternId: pattern.id, channelId: drums.id, notes: golpes });
  const track = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!;
  applyCommand(p, {
    type: 'addClips',
    clips: [{
      id: newId(), kind: 'pattern', playlistTrackId: track.id, start: 0, length: 16 * vueltas,
      muted: false, patternId: pattern.id,
    }],
  });
  return p;
}

describe('harmonyFromNotes', () => {
  it('i–VI–III–VII con 808: cuatro acordes exactos y La menor', () => {
    const h = harmonyFromNotes(proyecto())!;
    expect(h.source).toBe('midi');
    expect(h.key).toMatchObject({ root: 9, mode: 'minor' });
    expect(h.chords.map(chordLabel)).toEqual(['Lam', 'Fa', 'Do', 'Sol']);
    expect(h.chords.map((c) => [c.startBeat, c.endBeat])).toEqual([[0, 4], [4, 8], [8, 12], [12, 16]]);
    expect(chordAt(h, 5.5)?.root).toBe(5);
    expect(chordAt(h, 99)).toBeNull();
  });

  it('una sustitución (VI con 7ª) no cambia la tonalidad global', () => {
    const h = harmonyFromNotes(proyecto(1, true))!;
    expect(h.key).toMatchObject({ root: 9, mode: 'minor' });
    expect(h.chords[1]!.root).toBe(5);
  });

  it('un ciclo que arranca en el IV (Fa–Sol–Lam–Do) se lee en Do mayor, no en Fa', () => {
    const p = proyecto();
    const pattern = Object.values(p.patterns).find((x) => x.name === 'Progresión')!;
    const synth = Object.values(p.channels).find((c) => c.kind === 'synth')!;
    const sub = Object.values(p.channels).find((c) => c.kind === 'sub808')!;
    const ciclo = [[53, 57, 60], [55, 59, 62], [57, 60, 64], [60, 64, 67]];
    pattern.notes[synth.id] = ciclo.flatMap((acorde, i) => acorde.map((k) => nota(i * 4, 4, k)));
    pattern.notes[sub.id] = ciclo.map((acorde, i) => nota(i * 4, 3.5, acorde[0]! - 24));
    const h = harmonyFromNotes(p)!;
    expect(h.chords.map(chordLabel)).toEqual(['Fa', 'Sol', 'Lam', 'Do']);
    expect(h.key).toMatchObject({ root: 0, mode: 'major' });
  });

  it('la batería no cuenta y un proyecto sin notas armónicas no tiene armonía', () => {
    const p = proyecto();
    for (const pattern of Object.values(p.patterns)) {
      for (const [channelId] of Object.entries(pattern.notes)) {
        if (p.channels[channelId]!.kind !== 'drums') pattern.notes[channelId] = [];
      }
    }
    expect(harmonyFromNotes(p)).toBeNull();
  });

  it('respeta la ventana del clip (patternOffset/length) como el compilador', () => {
    const p = proyecto();
    const clip = Object.values(p.clips)[0]!;
    // Solo los compases 2 y 3 (Fa, Do), colocados al principio de la canción.
    applyCommand(p, { type: 'patchClips', patches: [{ id: clip.id, patternOffset: 4, length: 8 }] });
    const h = harmonyFromNotes(p)!;
    expect(h.chords.map(chordLabel)).toEqual(['Fa', 'Do']);
    expect(h.chords[0]!.startBeat).toBe(0);
  });
});

describe('harmonyFromAudio', () => {
  it('la progresión renderizada por el motor: ≥ 75 % de raíces por compás', () => {
    const p = proyecto(2);
    const res = renderProject(compileProject(p, { mode: 'song' }), { tailSeconds: 0, sampleRate: SR });
    const mono = new Float32Array(res.left.length);
    for (let i = 0; i < mono.length; i++) mono[i] = (res.left[i]! + res.right[i]!) * 0.5;
    const h = harmonyFromAudio(mono, SR, { bpm: p.tempo, beatsPerBar: 4 })!;
    expect(h.source).toBe('audio');
    expect(h.key?.root).toBe(9);
    let aciertos = 0;
    const compases = 8;
    for (let bar = 0; bar < compases; bar++) {
      const esperado = PROGRESION[bar % 4]!.root % 12;
      if (chordAt(h, bar * 4 + 2)?.root === esperado) aciertos++;
    }
    // Medido: 8/8.
    expect(aciertos / compases).toBeGreaterThanOrEqual(0.75);
  }, 30000);
});
