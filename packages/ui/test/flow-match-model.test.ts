/**
 * Cuadrar al soltar (paquete I): las reglas puras que decide `flow-match.ts`
 * y que viven en `state/auto-match.ts` y `browser/filters.ts`.
 *
 * - qué pasa al soltar un loop según el proyecto y la preferencia;
 * - el modo inverso escribe la tonalidad con `setProjectKey` en el MISMO
 *   paso de undo que el tempo;
 * - el distintivo «Cuadra con el proyecto» usa la misma aritmética que el
 *   cuadre, y el filtro del Navegador la respeta.
 *
 * Lo que se despacha se aplica con el bus de verdad (`ProjectStore`).
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject, ProjectStore, type Clip, type Project } from '@orbit/core';
import type { SoundEntry } from '@orbit/sound-library';
import {
  askMatchToast,
  autoDropPlan,
  autoMatchPatch,
  DEFAULT_MATCH_ON_DROP,
  matchChangesText,
  semitonesText,
  tempoOnlyPlan,
  adoptCommand,
  adoptOfferText,
  decideOnDrop,
  loopDescription,
  matchIsNoop,
  matchToastText,
  parseMatchOnDrop,
  planAdoptFromLoop,
  planAutoMatch,
  projectFit,
  projectHasTempoMaterial,
  projectKeyCommand,
} from '../src/state/auto-match';
import type { AnalysisSummary } from '../src/state/audio-analysis-summary';
import { EMPTY_FILTERS, entryKey, entryProbe, filterEntries, countActiveFilters } from '../src/browser/filters';

function project(tempo = 140): Project {
  const p = createEmptyProject('Cuadre al soltar');
  p.tempo = tempo;
  return p;
}

function trackId(p: Project): string {
  return Object.values(p.playlistTracks).find((t) => t.arrangementId === p.activeArrangementId)!.id;
}

function audioClip(p: Project, extra: Partial<Clip> = {}): Clip {
  const clip: Clip = {
    id: `clip-${Object.keys(p.clips).length + 1}`,
    kind: 'audio',
    playlistTrackId: trackId(p),
    start: 0,
    length: 8,
    muted: false,
    sampleId: 'loop',
    ...extra,
  };
  p.clips[clip.id] = clip;
  return clip;
}

function loop(bpm: number, extra: Partial<AnalysisSummary> = {}): AnalysisSummary {
  const period = 60 / bpm;
  return {
    bpm,
    bpmConfidence: 0.9,
    beatPeriodSec: period,
    firstBeatSec: 0,
    downbeatSec: 0,
    downbeatConfidence: 0.8,
    gridStability: 1,
    gridRefined: true,
    keyRoot: 9,
    keyMode: 'minor',
    keyName: 'La menor',
    keyConfidence: 0.8,
    tuningCents: 0,
    lufs: -8,
    peakDb: -0.3,
    durationSec: 16 * period,
    at: 0,
    ...extra,
  };
}

function entry(extra: Partial<SoundEntry>): SoundEntry {
  return { id: 'e', name: 'Loop', category: 'melodic-loops', file: 'x.wav', tags: [], durationSec: 4, ...extra } as SoundEntry;
}

describe('preferencia «Al soltar audio»', () => {
  it('se lee saneada: lo desconocido es «Preguntar» (C-05: nada se transforma sin pedirlo)', () => {
    expect(parseMatchOnDrop('preguntar')).toBe('preguntar');
    expect(parseMatchOnDrop('nunca')).toBe('nunca');
    expect(parseMatchOnDrop('siempre')).toBe('siempre');
    for (const raw of [undefined, null, 3, 'SIEMPRE', { a: 1 }, '__proto__']) {
      expect(parseMatchOnDrop(raw)).toBe('preguntar');
    }
  });
});

describe('qué pasa al soltar un loop', () => {
  it('proyecto vacío: se ofrece adoptar su tempo y su tonalidad (no se cuadra)', () => {
    const p = project(120);
    const clip = audioClip(p);
    const plan = planAutoMatch(p, loop(92), 'auto', { name: 'Melodía piano' });
    const adopt = planAdoptFromLoop(p, loop(92), { name: 'Melodía piano', loopClipId: clip.id });
    expect(projectHasTempoMaterial(p, [clip.id])).toBe(false);
    expect(decideOnDrop({ hasMaterial: false, mode: 'siempre', plan, adopt })).toBe('offer-adopt');
    expect(adoptOfferText(adopt)).toBe('Usar 92 BPM y La menor de este loop para el proyecto');
  });

  it('con material: cuadra solo, pregunta o no hace nada según la preferencia', () => {
    const p = project(140);
    audioClip(p, { id: 'melodia' });
    const drums = audioClip(p, { id: 'drums', start: 8 });
    expect(projectHasTempoMaterial(p, [drums.id])).toBe(true);
    const plan = planAutoMatch(p, loop(90), 'auto', { name: 'Drums boom bap' });
    const adopt = planAdoptFromLoop(p, loop(90), {});
    expect(decideOnDrop({ hasMaterial: true, mode: 'siempre', plan, adopt })).toBe('match');
    expect(decideOnDrop({ hasMaterial: true, mode: 'preguntar', plan, adopt })).toBe('ask');
    expect(decideOnDrop({ hasMaterial: true, mode: 'nunca', plan, adopt })).toBe('none');
  });

  it('los clips del mismo gesto no cuentan como «material del proyecto»', () => {
    const p = project(140);
    const a = audioClip(p);
    const b = audioClip(p, { start: 8 });
    expect(projectHasTempoMaterial(p, [a.id, b.id])).toBe(false);
    expect(projectHasTempoMaterial(p, [a.id])).toBe(true);
  });

  it('un loop que ya cuadra no se toca ni se anuncia como cuadrado', () => {
    const p = project(140);
    audioClip(p, { id: 'otro' });
    const plan = planAutoMatch(p, loop(140, { lufs: -18, peakDb: -6 }), 'drums');
    expect(matchIsNoop(plan)).toBe(true);
    expect(decideOnDrop({ hasMaterial: true, mode: 'siempre', plan, adopt: planAdoptFromLoop(p, loop(140), {}) })).toBe('none');
  });

  it('el aviso dice a qué se cuadró: «Cuadrado a 140 BPM y Re menor (+5 st …)»', () => {
    const p = project(140);
    p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
    const plan = planAutoMatch(p, loop(90), 'melodic');
    const text = matchToastText(plan, p);
    expect(text.startsWith('Cuadrado a 140 BPM y Re menor')).toBe(true);
    expect(text).toContain('+5 semitonos');
    // Drums: sin tonalidad en el aviso.
    const drums = planAutoMatch(p, loop(90), 'drums');
    expect(matchToastText(drums, p).startsWith('Cuadrado a 140 BPM')).toBe(true);
    expect(matchToastText(drums, p)).not.toContain('menor');
  });
});

describe('modo inverso: tempo y tonalidad en un solo undo', () => {
  it('adoptCommand escribe setProjectKey por defecto y todo se deshace de una vez', () => {
    const p = project(120);
    const clip = audioClip(p, { length: 8 });
    const store = new ProjectStore(p);
    const before = JSON.stringify(store.project);
    const plan = planAdoptFromLoop(store.project, loop(92), { kind: 'melodic', loopClipId: clip.id });
    const cmd = adoptCommand(plan)!;
    expect(cmd.type === 'batch' && cmd.commands.some((c) => c.type === 'setProjectKey')).toBe(true);
    store.dispatch(cmd);
    expect(store.project.tempo).toBe(92);
    expect(store.project.key).toMatchObject({ root: 9, scale: 'Menor natural', source: 'audio' });
    expect(store.history.length).toBe(1);
    store.undo();
    expect(JSON.stringify(store.project)).toBe(before);
  });

  it('keyCommand: null no escribe la tonalidad', () => {
    const plan = planAdoptFromLoop(project(120), loop(92), { kind: 'melodic' });
    const cmd = adoptCommand(plan, { keyCommand: null })!;
    expect(cmd.type === 'batch' && cmd.commands.some((c) => c.type === 'setProjectKey')).toBe(false);
  });

  it('projectKeyCommand: mayor → «Mayor», menor → «Menor natural», confianza recortada', () => {
    expect(projectKeyCommand({ root: 0, mode: 'major' })).toMatchObject({ key: { root: 0, scale: 'Mayor' } });
    expect(projectKeyCommand({ root: 9, mode: 'minor' }, 3)).toMatchObject({
      key: { root: 9, scale: 'Menor natural', confidence: 1 },
    });
  });
});

describe('«Cuadra con el proyecto» en el Navegador', () => {
  const withKey = (tempo: number, root: number, scale = 'Menor natural'): Project => {
    const p = project(tempo);
    p.key = { root, scale, source: 'manual' };
    return p;
  };

  it('mismo tempo (o su mitad/doble) y tonalidad igual o vecina: cuadra', () => {
    const p = withKey(140, 9);
    expect(projectFit(p, { bpm: 140, key: { root: 9, mode: 'minor' }, kind: 'melodic' }).level).toBe('cuadra');
    expect(projectFit(p, { bpm: 70, key: { root: 9, mode: 'minor' }, kind: 'melodic' }).level).toBe('cuadra');
    // Mi menor está a un paso de Camelot de La menor (quinta).
    expect(projectFit(p, { bpm: 138, key: { root: 4, mode: 'minor' }, kind: 'melodic' }).level).toBe('cuadra');
    // La relativa mayor (Do mayor) es el mismo número Camelot.
    expect(projectFit(p, { bpm: 140, key: { root: 0, mode: 'major' }, kind: 'melodic' }).camelotSteps).toBe(0);
  });

  it('el distintivo dice lo que hará el cuadre: «+3 st · ×1,05»', () => {
    const p = withKey(140, 0); // Do menor
    const fit = projectFit(p, { bpm: 133, key: { root: 9, mode: 'minor' }, kind: 'melodic' });
    expect(fit.semitones).toBe(3);
    expect(fit.label).toBe('+3\u00a0st · ×1,05');
    expect(fit.level).toBe('cerca'); // el tempo cuadra, la tonalidad no
  });

  it('drums: la tonalidad no cuenta; lejos de tempo y de tono: lejos', () => {
    const p = withKey(140, 9);
    expect(projectFit(p, { bpm: 141, kind: 'drums' }).level).toBe('cuadra');
    expect(projectFit(p, { bpm: 100, key: { root: 3, mode: 'minor' }, kind: 'melodic' }).level).toBe('lejos');
    expect(projectFit(p, { kind: 'melodic' }).level).toBe('sin-datos');
  });

  it('la tonalidad de una entrada se lee en inglés o en español', () => {
    expect(entryKey('F#')).toEqual({ root: 6, mode: 'minor' });
    expect(entryKey('F#', undefined, 'major')).toEqual({ root: 6, mode: 'major' });
    expect(entryKey('Am')).toEqual({ root: 9, mode: 'minor' });
    expect(entryKey('Bb mayor')).toEqual({ root: 10, mode: 'major' });
    expect(entryKey('Re menor')).toEqual({ root: 2, mode: 'minor' });
    expect(entryKey('Sol')).toEqual({ root: 7, mode: 'minor' });
    expect(entryKey('Eb', 'major')).toEqual({ root: 3, mode: 'major' });
    expect(entryKey(undefined)).toBeNull();
    expect(entryKey('xyz')).toBeNull();
  });

  it('el filtro deja solo lo que cuadra y cuenta como filtro activo', () => {
    const p = withKey(140, 9);
    const entries = [
      entry({ id: 'a', name: 'Piano', bpm: 140, keyRoot: 'A' }),
      entry({ id: 'b', name: 'Piano lejos', bpm: 96, keyRoot: 'D#' }),
      entry({ id: 'c', name: 'Kick', category: 'drums', bpm: 70 }),
    ];
    const fit = (e: SoundEntry) => projectFit(p, entryProbe(e, undefined, 'minor')).level;
    const ctx = { favorites: new Set<string>(), collectionIds: null, fit };
    const filters = { ...EMPTY_FILTERS, fitsProject: true };
    expect(filterEntries(entries, filters, ctx).map((e) => e.id)).toEqual(['a', 'c']);
    expect(filterEntries(entries, EMPTY_FILTERS, ctx)).toHaveLength(3);
    expect(countActiveFilters(filters)).toBe(1);
  });
});

describe('un solo nombre para la misma tonalidad en los avisos', () => {
  it('la descripción del loop, la oferta y el resumen del adoptar dicen «La menor», no «A menor»', () => {
    const summary = loop(92, { keyName: 'A menor', camelot: '8A' });
    expect(loopDescription(summary)).toBe('92 BPM · La menor (8A)');
    const plan = planAdoptFromLoop(project(120), summary, { kind: 'melodic' });
    expect(adoptOfferText(plan)).toBe('Usar 92 BPM y La menor de este loop para el proyecto');
    expect(plan.summary).toBe('Proyecto a 92 BPM · La menor');
  });
});

describe('C-05: importar audio no lo transforma sin preguntar', () => {
  it('por defecto se pregunta; «Cuadrar siempre» elegido se respeta', () => {
    expect(DEFAULT_MATCH_ON_DROP).toBe('preguntar');
    expect(parseMatchOnDrop('siempre')).toBe('siempre');
  });

  it('la pregunta dice qué cambiaría: BPM, semitonos y dB, y ofrece «Solo tempo»', () => {
    const p = project(140);
    p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
    const plan = planAutoMatch(p, loop(120), 'melodic');
    const changes = matchChangesText(plan, p);
    expect(changes).toContain('tempo 120 → 140 BPM');
    expect(changes).toContain('+5 semitonos (La menor → Re menor)');
    expect(changes).toMatch(/bajado \d+,\d\u00a0dB/);
    const ask = askMatchToast('Mi beat', '120 BPM · La menor', plan, p);
    expect(ask.text).toContain('«Mi beat» (120 BPM · La menor)');
    expect(ask.text).toContain('cambiaría');
    expect(ask.actions.map((a) => a.scope)).toEqual(['all', 'tempo']);
  });

  it('«Solo tempo» estira y alinea, pero no toca tono ni ganancia (ni resetea un tono puesto)', () => {
    const p = project(140);
    p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
    const clip = audioClip(p, { audioPitch: 3 });
    const tempo = tempoOnlyPlan(planAutoMatch(p, loop(90), 'melodic'));
    const patch = autoMatchPatch(tempo, clip, p);
    expect(patch.audioStretch).toBe(true);
    expect(patch.audioPitch).toBeUndefined();
    expect(patch.audioGain).toBeUndefined();
  });

  it('con «Cuadrar siempre», un beat entero nunca se transpone sin confirmación', () => {
    const p = project(140);
    p.key = { root: 2, scale: 'Menor natural', source: 'manual' };
    const full = planAutoMatch(p, loop(90), 'full');
    expect(full.semitones).toBe(5);
    const auto = autoDropPlan(full);
    expect(auto.heldSemitones).toBe(5);
    expect(autoMatchPatch(auto.apply, audioClip(p), p).audioPitch).toBeUndefined();
    // El aviso del cuadre no dice «y Re menor» si no se transpuso.
    expect(matchToastText(auto.apply, p)).not.toContain('Re menor');
    expect(matchToastText(auto.apply, p)).toContain('sin transponer');
    // Una melodía sí se cuadra entera.
    expect(autoDropPlan(planAutoMatch(p, loop(90), 'melodic')).heldSemitones).toBe(0);
  });

  it('los semitonos se dicen con palabras', () => {
    expect(semitonesText(2)).toBe('+2 semitonos');
    expect(semitonesText(-1)).toBe('−1 semitono');
  });
});
