/**
 * «Afinar al tema» en el Editor de audio: las reglas de `tune-panel-model.ts`.
 *
 * Lo que se fija es lo que el crítico encontró roto o escondido: el panel
 * arrancaba en Cromática aunque el beat dijera Re, la escala no tenía raíz, no
 * se veía qué se corregía ni se podía comparar. Aquí: qué tonalidad se propone
 * y cómo se dice, qué viaja al worker, cuándo se re-sintetiza, el A/B sin
 * destruir nada, sobre qué clip actúa el menú, qué audio hace de beat y el
 * pitch-shift del clip.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  createPattern,
  newId,
  type Clip,
  type Note,
  type Project,
  type VocalTune,
} from '@orbit/core';
import { harmonyFromNotes, type HarmonyAnalysis } from '@orbit/engine';
import {
  abSide,
  abSwapPatch,
  beatFirstBeatSec,
  canResynthesize,
  chordCycle,
  defaultTuneSettings,
  harmonySummary,
  joinPitch,
  manualKey,
  notesBreakdown,
  pickBeatClip,
  pitchLabel,
  proposeKey,
  settingsFromTune,
  shortKeyLabel,
  splitPitch,
  tuneResultLine,
  tuneTargetClip,
  tuneWorkerOptions,
  withStyle,
} from '../src/editors/audio/tune-panel-model';

const RE_MENOR = { root: 2, scale: 'Menor natural', source: 'manual' as const };

function n(start: number, duration: number, key: number): Note {
  return { id: newId(), start, duration, key, velocity: 0.8, pan: 0, slide: false };
}

/** Tema con Rem–Sib–Fa–Do por compás en MIDI (los nombres de `chordLabel`, en español). */
function temaMidi(): Project {
  const p = createEmptyProject();
  const acordes = createChannel('synth', 0, 'Acordes');
  const sub = createChannel('sub808', 1, '808');
  applyCommand(p, { type: 'addChannel', channel: acordes });
  applyCommand(p, { type: 'addChannel', channel: sub });
  const pattern = { ...createPattern(0, 'Vuelta'), length: 32 };
  applyCommand(p, { type: 'addPattern', pattern });
  const vuelta = [[62, 65, 69], [58, 62, 65], [65, 69, 72], [60, 64, 67]];
  const bajos = [38, 34, 41, 36];
  const notas: Note[] = [];
  const graves: Note[] = [];
  for (let v = 0; v < 2; v++) {
    vuelta.forEach((triad, i) => {
      for (const k of triad) notas.push(n((v * 4 + i) * 4, 4, k));
      graves.push(n((v * 4 + i) * 4, 3.5, bajos[i]!));
    });
  }
  applyCommand(p, { type: 'addNotes', patternId: pattern.id, channelId: acordes.id, notes: notas });
  applyCommand(p, { type: 'addNotes', patternId: pattern.id, channelId: sub.id, notes: graves });
  const track = Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!;
  applyCommand(p, {
    type: 'addClips',
    clips: [{ id: newId(), kind: 'pattern', playlistTrackId: track.id, start: 0, length: 32, muted: false, patternId: pattern.id }],
  });
  return p;
}

describe('la tonalidad en palabras', () => {
  it('«Re menor · acordes Rem–Sib–Fa–Do por compás» desde el MIDI del tema', () => {
    const p = temaMidi();
    const harmony = harmonyFromNotes(p);
    expect(harmony).not.toBeNull();
    const proposal = proposeKey(p, harmony);
    expect(proposal.origin).toBe('midi');
    expect(proposal.key && shortKeyLabel(proposal.key)).toBe('Re menor');
    expect(harmonySummary(proposal.key, harmony, p.timeSig)).toBe('Re menor · acordes Rem–Sib–Fa–Do por compás');
  });

  it('la vuelta de acordes se corta en su periodo; sin repetición, los primeros', () => {
    const chords = (labels: [number, 'maj' | 'min'][]) =>
      ({ chords: labels.map(([root, quality], i) => ({ startBeat: i * 4, endBeat: i * 4 + 4, root, quality, pcs: [], confidence: 1 })) }) as Pick<HarmonyAnalysis, 'chords'>;
    expect(chordCycle(chords([[2, 'min'], [2, 'min'], [10, 'maj'], [2, 'min'], [10, 'maj']]))).toEqual(['Rem', 'Sib']);
    expect(chordCycle(chords([[0, 'maj'], [7, 'maj'], [9, 'min']]))).toEqual(['Do', 'Sol', 'Lam']);
  });

  it('sin acordes, solo la tonalidad; sin nada, lo dice', () => {
    expect(harmonySummary(RE_MENOR, null)).toBe('Re menor');
    expect(harmonySummary(null, null)).toBe('Sin tonalidad clara');
    expect(shortKeyLabel({ root: 0, scale: 'Mayor', source: 'manual' })).toBe('Do mayor');
    expect(shortKeyLabel({ root: 2, scale: 'Dórico', source: 'manual' })).toBe('Re dórico');
  });
});

describe('qué tonalidad se propone', () => {
  it('la del tema manda y no se ofrece «usar como del tema»', () => {
    const p = temaMidi();
    applyCommand(p, { type: 'setProjectKey', key: { root: 9, scale: 'Menor natural', source: 'manual' } });
    const proposal = proposeKey(p, harmonyFromNotes(p));
    expect(proposal).toMatchObject({ origin: 'tema', canAdopt: false });
    expect(proposal.key?.root).toBe(9);
  });

  it('sin tonalidad del tema se propone la detectada y se ofrece guardarla', () => {
    const p = temaMidi();
    const proposal = proposeKey(p, harmonyFromNotes(p));
    expect(proposal.canAdopt).toBe(true);
    expect(proposal.key).toMatchObject({ root: 2, scale: 'Menor natural', source: 'midi' });
  });

  it('sin armonía no se inventa ninguna (el motor cae a la de la voz)', () => {
    expect(proposeKey(createEmptyProject(), null)).toEqual({ key: null, origin: null, canAdopt: false });
  });
});

describe('qué viaja al worker', () => {
  it('cada estilo arranca con su velocidad y su humanizar; la forzada gana a la propuesta', () => {
    const natural = defaultTuneSettings();
    expect(natural.style).toBe('natural');
    const duro = withStyle({ ...natural, strength: 0.7 }, 'duro');
    expect(duro).toMatchObject({ style: 'duro', retuneMs: 0, humanize: 0, strength: 0.7 });
    expect(tuneWorkerOptions(duro, RE_MENOR, null).key).toEqual(RE_MENOR);
    const forzada = manualKey(9, 'Frigio');
    expect(tuneWorkerOptions({ ...duro, forcedKey: forzada }, RE_MENOR, null).key).toEqual(forzada);
    expect(tuneWorkerOptions(natural, null, null).key).toBeNull();
  });

  it('reabrir el panel sobre un clip afinado recupera sus ajustes', () => {
    const tune = afinacion({ style: 'moderno', retuneMs: 40, humanize: 0.2, strength: 0.8, key: manualKey(4, 'Mayor') });
    expect(settingsFromTune(tune)).toMatchObject({ style: 'moderno', retuneMs: 40, humanize: 0.2, strength: 0.8 });
    expect(settingsFromTune(tune).forcedKey?.root).toBe(4);
  });
});

function afinacion(extra: Partial<VocalTune> = {}): VocalTune {
  return {
    clipId: 'c',
    sourceSampleId: 'orig',
    resultSampleId: 'afin',
    style: 'natural',
    retuneMs: 80,
    humanize: 0.3,
    keepVariation: 1,
    strength: 1,
    notes: [
      { id: 'a', start: 0, end: 1, detectedCents: 6230, targetKey: 62 },
      { id: 'b', start: 1, end: 2, detectedCents: 6440, targetKey: 65 },
      { id: 'c', start: 2, end: 3, detectedCents: 6900, targetKey: 69, bypass: true },
    ],
    ...extra,
  };
}

describe('resultado, re-sintetizar y A/B', () => {
  it('se dice qué cambió', () => {
    expect(tuneResultLine(12, 33.4, 1.2)).toBe('12 notas · error medio por nota 33 → 1 cents');
    expect(notesBreakdown(afinacion())).toBe('1 cambian de nota · 1 solo se centran · 1 sin corregir');
  });

  it('re-sintetizar solo si lo que suena es el resultado de la afinación', () => {
    expect(canResynthesize(afinacion(), { sampleId: 'afin' })).toBe(true);
    expect(canResynthesize(afinacion(), { sampleId: 'normalizado' })).toBe(false);
    expect(canResynthesize(afinacion(), { sampleId: 'orig' })).toBe(false);
    expect(canResynthesize(afinacion({ resultSampleId: undefined }), { sampleId: 'afin' })).toBe(false);
    expect(canResynthesize(undefined, { sampleId: 'afin' })).toBe(false);
  });

  it('el A/B alterna el sample del clip sin tocar la afinación, y no existe si el clip se editó', () => {
    const tune = afinacion();
    expect(abSide(tune, { sampleId: 'afin' })).toBe('afinado');
    expect(abSwapPatch(tune, { id: 'c', sampleId: 'afin' })).toEqual({ id: 'c', sampleId: 'orig' });
    expect(abSide(tune, { sampleId: 'orig' })).toBe('original');
    expect(abSwapPatch(tune, { id: 'c', sampleId: 'orig' })).toEqual({ id: 'c', sampleId: 'afin' });
    expect(abSide(tune, { sampleId: 'normalizado' })).toBeNull();
    expect(abSwapPatch(tune, { id: 'c', sampleId: 'normalizado' })).toBeNull();
    expect(abSide(afinacion({ resultSampleId: undefined }), { sampleId: 'orig' })).toBeNull();
  });
});

function conPistas(): { p: Project; voz: string; beat: string; otra: string } {
  const p = createEmptyProject();
  const tracks = Object.values(p.playlistTracks)
    .filter((t) => t.arrangementId === p.activeArrangementId)
    .sort((a, b) => a.order - b.order);
  applyCommand(p, { type: 'patchPlaylistTrack', trackId: tracks[0]!.id, patch: { name: 'Beat' } });
  applyCommand(p, { type: 'patchPlaylistTrack', trackId: tracks[1]!.id, patch: { name: 'Voz' } });
  for (const id of ['beat', 'toma1', 'toma2', 'pad']) {
    applyCommand(p, { type: 'registerSample', sample: { id, name: id, path: `qa:${id}`, hash: id, duration: 60 } });
  }
  const clip = (id: string, track: number, start: number, length: number, sampleId: string, extra: Partial<Clip> = {}): Clip => ({
    id, kind: 'audio', playlistTrackId: tracks[track]!.id, start, length, muted: false, sampleId, ...extra,
  });
  applyCommand(p, {
    type: 'addClips',
    clips: [
      clip('beat', 0, 0, 64, 'beat', { audioOffset: 1 }),
      clip('t1', 1, 4, 8, 'toma1'),
      clip('t2', 1, 20, 8, 'toma2'),
      clip('pad', 2, 0, 96, 'pad'),
    ],
  });
  return { p, voz: 't2', beat: 'beat', otra: 'pad' };
}

describe('sobre qué clip y con qué beat', () => {
  it('el menú actúa sobre el clip abierto; si no hay, sobre la última toma de la pista Voz', () => {
    const { p } = conPistas();
    expect(tuneTargetClip(p, 'pad')).toBe('pad');
    expect(tuneTargetClip(p, null)).toBe('t2');
    expect(tuneTargetClip(p, 'no-existe')).toBe('t2');
    expect(tuneTargetClip(createEmptyProject(), null)).toBeNull();
  });

  it('el beat es la pista «Beat» aunque haya un audio más largo; nunca la voz', () => {
    const { p } = conPistas();
    expect(pickBeatClip(p, 't2')?.id).toBe('beat');
    applyCommand(p, { type: 'removeClips', clipIds: ['beat'] });
    expect(pickBeatClip(p, 't2')?.id).toBe('pad');
    applyCommand(p, { type: 'patchClips', patches: [{ id: 'pad', muted: true }] });
    expect(pickBeatClip(p, 't2')).toBeNull();
  });

  it('el beat 0 de la canción en segundos del sample (puede ser negativo); estirado de tempo, fuera', () => {
    const clip = { id: 'b', kind: 'audio', playlistTrackId: 't', start: 8, length: 16, muted: false, sampleId: 's', audioOffset: 1 } as Clip;
    expect(beatFirstBeatSec(clip, 120)).toBeCloseTo(1 - 8 * 0.5, 9);
    // Estirado que no cambia la duración (16 beats a 120 = 8 s de 8 s): vale.
    expect(beatFirstBeatSec({ ...clip, audioStretch: true, audioSourceLength: 8 }, 120)).toBeCloseTo(-3, 9);
    // Estirado al 90 %: su rejilla ya no es la del proyecto.
    expect(beatFirstBeatSec({ ...clip, audioStretch: true, audioSourceLength: 8.9 }, 120)).toBeNull();
  });
});

describe('pitch-shift del clip', () => {
  it('semitonos + cents ida y vuelta, acotado y sin «−0»', () => {
    expect(splitPitch(undefined)).toEqual({ semitones: 0, cents: 0 });
    expect(splitPitch(2.15)).toEqual({ semitones: 2, cents: 15 });
    expect(splitPitch(-1.3)).toEqual({ semitones: -1, cents: -30 });
    expect(splitPitch(-0.4)).toEqual({ semitones: 0, cents: -40 });
    expect(Object.is(splitPitch(-0.001).semitones, -0)).toBe(false);
    expect(joinPitch(2, 15)).toBeCloseTo(2.15, 9);
    expect(joinPitch(-1, -30)).toBeCloseTo(-1.3, 9);
    expect(joinPitch(40, 0)).toBe(24);
    expect(joinPitch(24, 50)).toBe(24);
    expect(joinPitch(0, 80)).toBe(0.5);
    expect(joinPitch(0, 0)).toBe(0);
    for (const p of [-23.5, -1.3, 0, 0.07, 7.49, 12]) {
      const { semitones, cents } = splitPitch(p);
      expect(joinPitch(semitones, cents)).toBeCloseTo(p, 9);
    }
  });

  it('se dice en palabras', () => {
    expect(pitchLabel(0)).toBe('Sin transponer');
    expect(pitchLabel(2.15)).toBe('+2\u00a0st +15\u00a0¢');
    expect(pitchLabel(-3)).toBe('−3\u00a0st');
    expect(pitchLabel(-0.2)).toBe('−20\u00a0¢');
  });
});
