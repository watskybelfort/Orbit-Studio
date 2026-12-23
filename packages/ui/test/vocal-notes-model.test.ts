/**
 * Vista de notas de voz: la aritmética de `vocal-notes-model.ts` (qué coge un
 * clic, a qué semitono cae un arrastre, cómo se dibuja la curva) y la MEDIDA de
 * «Afinar al tema» con una voz sintética desafinada sobre un tema en Re menor.
 *
 * La medida usa el motor de verdad (`tuneToSong` + `detectPitchTrack`) y la
 * misma función que la UI (`noteCenterErrors`): mediana de |tono − destino| en
 * el 60 % central de cada nota, antes y después. Lo medido al escribirlo va
 * entre paréntesis en el test.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  createPattern,
  newId,
  projectKeyPitchClasses,
  ProjectStore,
  type Clip,
  type Note,
  type Project,
  type TunedNote,
} from '@orbit/core';
import { detectPitchTrack, tuneToSong } from '@orbit/engine';
import {
  centsToY,
  curvePolylines,
  curveFromTrack,
  describeSung,
  dragTargetKey,
  fitNotesView,
  hitNote,
  meanFinite,
  noteBoxes,
  noteCenterErrors,
  semitoneRows,
  tuneNoteMergeKey,
  yToCents,
  type PitchCurve,
} from '../src/editors/audio/vocal-notes-model';

const nota = (id: string, start: number, end: number, detectedCents: number, targetKey: number): TunedNote => ({
  id,
  start,
  end,
  detectedCents,
  targetKey,
});

describe('encuadre y coordenadas', () => {
  const notes = [nota('a', 0.2, 0.8, 6235, 62), nota('b', 1.0, 1.6, 6540, 65)];

  it('cabe todo con margen, y cents ↔ y son inversos', () => {
    const view = fitNotesView(notes, null, 2, 800, 300);
    expect(view.lo).toBeLessThan(6200);
    expect(view.hi).toBeGreaterThan(6540);
    expect(view.hi - view.lo).toBeGreaterThanOrEqual(1200);
    for (const c of [view.lo, 6300, view.hi]) expect(yToCents(view, centsToY(view, c))).toBeCloseTo(c, 6);
    // Arriba = más agudo.
    expect(centsToY(view, 6500)).toBeLessThan(centsToY(view, 6200));
  });

  it('sin nada que encuadrar, una octava y pico de voz media', () => {
    const view = fitNotesView([], null, 1, 100, 100);
    expect(view.hi - view.lo).toBeGreaterThanOrEqual(1200);
  });

  it('las filas de semitono marcan la escala y los Do', () => {
    const view = fitNotesView(notes, null, 2, 800, 300);
    const rows = semitoneRows(view, projectKeyPitchClasses({ root: 2, scale: 'Menor natural', source: 'manual' }));
    expect(rows.find((r) => r.key === 62)?.inScale).toBe(true); // Re
    expect(rows.find((r) => r.key === 63)?.inScale).toBe(false); // Mib
    expect(rows.find((r) => r.key === 60)?.isC).toBe(true);
  });
});

describe('clic y arrastre', () => {
  const notes = [nota('a', 0.2, 0.8, 6235, 62), nota('b', 1.0, 1.6, 6540, 65)];
  const view = fitNotesView(notes, null, 2, 800, 300);
  const boxes = noteBoxes(notes, view);

  it('el clic coge la nota bajo el puntero (destino o lo cantado), y nada fuera', () => {
    const b = boxes[1]!;
    expect(hitNote(boxes, (b.x0 + b.x1) / 2, b.yTarget, view)?.id).toBe('b');
    expect(hitNote(boxes, (b.x0 + b.x1) / 2, b.yDetected, view)?.id).toBe('b');
    // Entre las dos notas, en el tiempo: ninguna.
    expect(hitNote(boxes, (boxes[0]!.x1 + b.x0) / 2, b.yTarget, view)).toBeNull();
    // Muy por encima: ninguna.
    expect(hitNote(boxes, (b.x0 + b.x1) / 2, centsToY(view, 7600), view)).toBeNull();
  });

  it('arrastrar mueve por semitonos enteros y se acota a 0..127', () => {
    const y0 = centsToY(view, 6200);
    expect(dragTargetKey(view, 62, y0, centsToY(view, 6410))).toBe(64);
    expect(dragTargetKey(view, 62, y0, centsToY(view, 6140))).toBe(61);
    expect(dragTargetKey(view, 62, y0, y0 + 2)).toBe(62); // un temblor no mueve
    expect(dragTargetKey(view, 126, y0, centsToY(view, 6800))).toBe(127);
    expect(dragTargetKey(view, 1, y0, centsToY(view, 5600))).toBe(0);
  });

  it('lo cantado se dice con su desvío', () => {
    expect(describeSung(6235)).toBe('Re5 (+35\u00a0¢)');
    expect(describeSung(6475)).toBe('Fa5 (−25\u00a0¢)');
    expect(describeSung(6000)).toBe('Do5 (0\u00a0¢)');
  });
});

describe('la curva en pantalla', () => {
  it('se corta donde no hay voz y deja como mucho un punto por píxel', () => {
    const cents = new Float32Array(1000).fill(6200);
    for (let i = 400; i < 500; i++) cents[i] = NaN;
    const curve: PitchCurve = { cents, hopSec: 0.002, offsetSec: 0 };
    const view = fitNotesView([], curve, 2, 100, 100);
    const lines = curvePolylines(curve, view);
    expect(lines).toHaveLength(2);
    const points = lines.reduce((n, l) => n + l.length / 2, 0);
    expect(points).toBeLessThanOrEqual(100);
    for (const l of lines) for (let i = 1; i < l.length; i += 2) expect(l[i]).toBeCloseTo(centsToY(view, 6200), 6);
  });
});

// ── La medida: voz desafinada sobre un tema en Re menor ──────────────────────

const SR = 44100;

/** Dm – Bb – F – C, un acorde por compás, con su bajo. */
const PROGRESION = [
  { triad: [62, 65, 69], bass: 38 }, // Re Fa La
  { triad: [58, 62, 65], bass: 34 }, // Sib Re Fa
  { triad: [65, 69, 72], bass: 41 }, // Fa La Do
  { triad: [60, 64, 67], bass: 36 }, // Do Mi Sol
];

/** Lo que se canta en cada compás: MIDI y cuántos cents se va. */
const CANTO = [
  { key: 62, cents: 30 }, // Re +30 sobre Rem
  { key: 65, cents: -28 }, // Fa −28 sobre Sib
  { key: 69, cents: 38 }, // La +38 sobre Fa
  { key: 64, cents: -22 }, // Mi −22 sobre Do
];

function n(start: number, duration: number, key: number): Note {
  return { id: newId(), start, duration, key, velocity: 0.8, pan: 0, slide: false };
}

/** Voz sintética: armónicos con caída de «a», ataque y caída suaves, vibrato leve. */
function cantar(secPerBar: number): Float32Array {
  const len = Math.round(secPerBar * CANTO.length * SR);
  const out = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const bar = Math.floor(t / secPerBar);
    const inBar = t - bar * secPerBar;
    const c = CANTO[bar];
    const on = c && inBar > 0.12 && inBar < secPerBar - 0.12;
    if (!c || !on) {
      continue;
    }
    const vib = 15 * Math.sin(2 * Math.PI * 5.2 * t);
    const hz = 440 * Math.pow(2, (c.key * 100 + c.cents + vib - 6900) / 1200);
    phase += (2 * Math.PI * hz) / SR;
    const env = Math.min(1, (inBar - 0.12) / 0.03, (secPerBar - 0.12 - inBar) / 0.03);
    let s = 0;
    for (let h = 1; h <= 8; h++) s += Math.sin(h * phase) / (h * h * 0.6 + 0.4);
    out[i] = 0.3 * env * s;
  }
  return out;
}

function temaEnReMenor(): { project: Project; clip: Clip; voz: Float32Array } {
  const p = createEmptyProject();
  applyCommand(p, { type: 'setProjectKey', key: { root: 2, scale: 'Menor natural', source: 'manual' } });
  const acordes = createChannel('synth', 0, 'Acordes');
  const sub = createChannel('sub808', 1, '808');
  applyCommand(p, { type: 'addChannel', channel: acordes });
  applyCommand(p, { type: 'addChannel', channel: sub });
  const pattern = { ...createPattern(0, 'Vuelta'), length: 16 };
  applyCommand(p, { type: 'addPattern', pattern });
  applyCommand(p, {
    type: 'addNotes',
    patternId: pattern.id,
    channelId: acordes.id,
    notes: PROGRESION.flatMap((c, i) => c.triad.map((k) => n(i * 4, 4, k))),
  });
  applyCommand(p, {
    type: 'addNotes',
    patternId: pattern.id,
    channelId: sub.id,
    notes: PROGRESION.map((c, i) => n(i * 4, 3.5, c.bass)),
  });
  const [beatTrack, vozTrack] = Object.values(p.playlistTracks)
    .filter((t) => t.arrangementId === p.activeArrangementId)
    .sort((a, b) => a.order - b.order);
  applyCommand(p, {
    type: 'addClips',
    clips: [{ id: newId(), kind: 'pattern', playlistTrackId: beatTrack!.id, start: 0, length: 16, muted: false, patternId: pattern.id }],
  });
  const voz = cantar((60 / p.tempo) * 4);
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 'voz', name: 'Voz', path: 'qa:voz', hash: 'voz', duration: voz.length / SR },
  });
  const clip: Clip = {
    id: 'toma', kind: 'audio', playlistTrackId: vozTrack!.id, start: 0, length: 16, muted: false, sampleId: 'voz',
  };
  applyCommand(p, { type: 'addClips', clips: [clip] });
  return { project: p, clip, voz };
}

function curva(x: Float32Array): PitchCurve {
  return curveFromTrack(detectPitchTrack(x, SR));
}

describe('Afinar al tema baja el error de centro por nota (voz desafinada, tema en Re menor)', () => {
  const { project, clip, voz } = temaEnReMenor();
  const antes = curva(voz);
  const D_MENOR = projectKeyPitchClasses({ root: 2, scale: 'Menor natural', source: 'manual' });

  // Medido al escribirlo, por nota (Re, Fa, La, Mi):
  //   antes            30 / 26 / 40 / 20 cents (media 29)
  //   después natural  1,7 / 0,4 / 4,5 / 1,5   (media 2,0)
  //   después duro     0,3 / 0,1 / 0,0 / 0,2   (media 0,15)
  for (const [style, limit] of [['natural', 5], ['duro', 1]] as const) {
    it(`${style}: cada nota a una de Re menor y el error medio por debajo de ${limit} cents`, () => {
      const result = tuneToSong(project, clip, { left: voz, right: voz, sampleRate: SR }, { style });
      const notes = result.tune.notes;
      expect(notes).toHaveLength(CANTO.length);
      // Los destinos son las notas que se quisieron cantar, todas de la escala.
      expect(notes.map((x) => x.targetKey)).toEqual(CANTO.map((c) => c.key));
      for (const x of notes) expect(D_MENOR).toContain(x.targetKey % 12);

      const before = noteCenterErrors(antes, notes);
      const after = noteCenterErrors(curva(result.left), notes);
      // Antes: lo que se desafinó (se cantó +30/−28/+38/−22; medido 30/26/40/20).
      expect(meanFinite(before)).toBeGreaterThan(20);
      // Después, nota a nota y de media.
      for (let i = 0; i < notes.length; i++) expect(after[i]!).toBeLessThan(before[i]!);
      expect(meanFinite(after)).toBeLessThan(limit);
    });
  }
});

describe('undo de la vista de notas', () => {
  it('un doble clic (sin corregir) y una flecha (destino) seguidos son dos pasos: el undo no se come ninguno', () => {
    const { project, clip, voz } = temaEnReMenor();
    const result = tuneToSong(project, clip, { left: voz, right: voz, sampleRate: SR }, { style: 'natural' });
    const store = new ProjectStore(project);
    store.dispatch({ type: 'setVocalTune', clipId: clip.id, tune: { ...result.tune, resultSampleId: 'voz' } });
    const nota0 = store.project.vocalTunes![clip.id]!.notes[0]!;
    const original = { ...nota0 };
    const patchBypass = { bypass: true, locked: true };
    const patchKey = { targetKey: original.targetKey + 1, locked: true };
    // Mismo gesto que la vista: dentro de la ventana de fusión del store.
    store.dispatch(
      { type: 'patchTunedNote', clipId: clip.id, noteId: nota0.id, patch: patchBypass },
      { mergeKey: tuneNoteMergeKey(clip.id, nota0.id, patchBypass) },
    );
    store.dispatch(
      { type: 'patchTunedNote', clipId: clip.id, noteId: nota0.id, patch: patchKey },
      { mergeKey: tuneNoteMergeKey(clip.id, nota0.id, patchKey) },
    );
    const ahora = () => store.project.vocalTunes![clip.id]!.notes[0]!;
    expect(ahora().bypass).toBe(true);
    expect(ahora().targetKey).toBe(original.targetKey + 1);
    store.undo();
    expect(ahora().targetKey).toBe(original.targetKey);
    expect(ahora().bypass).toBe(true);
    store.undo();
    expect(ahora().bypass).toBe(original.bypass);
    expect(ahora().locked).toBe(original.locked);
  });

  it('las claves: misma nota y mismo campo fusionan; campos distintos, no', () => {
    expect(tuneNoteMergeKey('c', 'n', { bypass: false })).toBe(tuneNoteMergeKey('c', 'n', { bypass: true }));
    expect(tuneNoteMergeKey('c', 'n', {})).not.toBe(tuneNoteMergeKey('c', 'n', { bypass: true }));
    expect(tuneNoteMergeKey('c', 'n', {})).not.toBe(tuneNoteMergeKey('c', 'm', {}));
  });
});
