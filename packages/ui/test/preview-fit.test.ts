/**
 * Lo que oyes es lo que cae (PRO-06): lo que se le pide al motor para escuchar un
 * loop y lo que se escribe en el clip al soltarlo salen del mismo plan.
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject, type Clip, type Project } from '@orbit/core';
import { withDeclared } from '../src/browser/declared-loop';
import { evenGain } from '../src/browser/even-gain';
import { heardPlan, landedGain, previewFitOf, type HeardFit } from '../src/browser/preview-fit';
import { analysisIsComplete } from '../src/browser/library-prefs';
import { autoMatchPatch, planAutoMatch } from '../src/state/auto-match';
import type { AnalysisSummary } from '../src/state/audio-analysis-summary';

const BEAT_90 = 60 / 90;

/** Cuatro compases a 90 en La menor, con un beat de anacrusa. */
const LOOP: AnalysisSummary = {
  durationSec: 16 * BEAT_90,
  bpm: 90,
  bpmConfidence: 0.9,
  beatPeriodSec: BEAT_90,
  firstBeatSec: 0,
  downbeatSec: BEAT_90,
  downbeatConfidence: 0.9,
  gridRefined: true,
  keyRoot: 9,
  keyMode: 'minor',
  keyConfidence: 0.9,
  tuningCents: 0,
  lufs: -12,
  peakDb: -2,
} as AnalysisSummary;

function song(): Project {
  const p = createEmptyProject('Tema');
  p.tempo = 140;
  p.key = { root: 0, scale: 'Menor natural', source: 'manual' };
  return p;
}

const clip = (length: number): Clip =>
  ({ id: 'c', kind: 'audio', playlistTrackId: 't', start: 8, length, muted: false, sampleId: 's', audioOffset: 0, audioGain: 1 }) as Clip;

const BOTH: HeardFit = { tempo: true, key: true };

describe('un loop de 90 escuchado en un tema a 140', () => {
  const project = song();
  const full = planAutoMatch(project, LOOP, 'melodic');

  it.each<HeardFit>([BOTH, { tempo: true, key: false }, { tempo: false, key: true }])('suena como queda el clip (%o)', (heard) => {
    const fit = previewFitOf(full, heard, project, true);
    const plan = heardPlan(full, heard);
    const patch = autoMatchPatch(plan, clip((LOOP.durationSec * 140) / 60), project);
    // La duración del clip dice a qué velocidad lee: fuente / segundos de clip.
    const clipSec = ((patch.length ?? (LOOP.durationSec * 140) / 60) * 60) / 140;
    expect(LOOP.durationSec / clipSec).toBeCloseTo(fit.ratio, 6);
    expect(patch.audioPitch ?? 0).toBe(fit.pitch);
    expect(landedGain(plan, undefined)).toBeCloseTo(patch.audioGain ?? 1, 3);
  });

  it('entra por su 1, que es el que cae en la barra, y vuelve en compases enteros', () => {
    const fit = previewFitOf(full, BOTH, project, true);
    const patch = autoMatchPatch(heardPlan(full, BOTH), clip(16), project);
    expect((((patch.start ?? 0) + (fit.from * 140) / 60) % 4) + 0).toBeCloseTo(0, 5);
    // El cuadre lee 90 como 180, que estira menos: a 140 son ocho compases.
    expect(fit.ratio).toBeCloseTo(140 / 180, 9);
    expect(fit.period).toBeCloseTo((32 * 60) / 140, 9);
    expect(fit.pitch).toBe(3);
  });

  it('sin bucle suena una vez', () => {
    expect(previewFitOf(full, BOTH, project, false).period).toBe(0);
  });

  it('la cola de la reverb no descuadra la vuelta', () => {
    const long = planAutoMatch(project, { ...LOOP, durationSec: LOOP.durationSec + 0.9 }, 'melodic');
    expect(previewFitOf(long, BOTH, project, true).period).toBeCloseTo((32 * 60) / 140, 9);
    const three = planAutoMatch(project, { ...LOOP, durationSec: 12 * BEAT_90 }, 'melodic');
    expect(previewFitOf(three, BOTH, project, true).period).toBeCloseTo((24 * 60) / 140, 9);
  });

  it('la batería no se transpone, y un beat entero tampoco sin preguntar', () => {
    for (const kind of ['drums', 'full'] as const) {
      expect(previewFitOf(planAutoMatch(project, LOOP, kind), BOTH, project, true).pitch, kind).toBe(0);
    }
  });

  it('sin pulso, a su velocidad y entero', () => {
    const plan = planAutoMatch(project, { durationSec: 3, keyConfidence: 0 } as AnalysisSummary, 'melodic');
    expect(previewFitOf(plan, BOTH, project, true)).toMatchObject({ ratio: 1, pitch: 0, from: 0, period: 3 });
  });
});

describe('tus carpetas, al volumen del pack', () => {
  const hit = (peak: number, decay: number): Float32Array =>
    Float32Array.from({ length: 44100 }, (_, i) => peak * Math.exp((-i / 44100) * decay) * Math.sin(i / 5));
  const peakOf = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

  it('un golpe bajito y uno fuerte acaban con el mismo pico', () => {
    const quiet = hit(0.2, 30);
    const loud = hit(1, 30);
    const a = peakOf(quiet) * evenGain(quiet, 44100)!;
    const b = peakOf(loud) * evenGain(loud, 44100)!;
    expect(a).toBeCloseTo(b, 2);
    expect(20 * Math.log10(a)).toBeCloseTo(-3, 1);
  });

  it('uno aplastado no suena más fuerte que el resto, y el silencio no se sube', () => {
    const flat = new Float32Array(44100).fill(0.95);
    expect(20 * Math.log10(0.95 * evenGain(flat, 44100)!)).toBeCloseTo(-6, 1);
    expect(evenGain(new Float32Array(44100), 44100)).toBeUndefined();
    expect(evenGain(new Float32Array(44100).fill(0.002), 44100)).toBeLessThan(4);
  });

  it('lo analizado antes de medir el volumen se mide una vez; lo ilegible, no', () => {
    expect(analysisIsComplete({ done: true, durationSec: 2 })).toBe(false);
    expect(analysisIsComplete({ done: true, durationSec: 2, gain: 0.8 })).toBe(true);
    expect(analysisIsComplete({ done: true })).toBe(true);
    expect(analysisIsComplete(undefined)).toBe(false);
  });
});

describe('un loop que dice su tempo en el nombre', () => {
  const measured = { ...LOOP, durationSec: 6.857143, bpm: 70.9, beatPeriodSec: 60 / 70.875, downbeatSec: 1.6951, keyRoot: 8, keyMode: 'major' } as AnalysisSummary;

  it('si dura compases exactos, manda el nombre', () => {
    expect(withDeclared(measured, 'Trap Loop 140 Fm')).toMatchObject({
      bpm: 140, beatPeriodSec: 60 / 140, downbeatSec: 0, keyRoot: 5, keyMode: 'minor', gridRefined: true, lufs: LOOP.lufs,
    });
    expect(withDeclared(measured, 'Keys 808 140bpm')).toMatchObject({ bpm: 140, keyRoot: 8 });
  });

  it('si no cuadra, o no lo dice, manda lo medido', () => {
    expect(withDeclared(measured, 'Trap Loop 150 Fm')).toBe(measured);
    expect(withDeclared({ ...measured, durationSec: 7.4 }, 'Trap Loop 140 Fm').bpm).toBe(70.9);
    expect(withDeclared(measured, 'Melodia Fm')).toBe(measured);
  });
});
