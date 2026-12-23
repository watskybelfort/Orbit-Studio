/**
 * «Cuadrar al proyecto» (state/auto-match.ts): las reglas puras.
 *
 * La octava del tempo, el intervalo más corto, la anacrusa, el recorte en el
 * compás 1, la ganancia con techo y el modo inverso. Todo en Node, sin DOM: el
 * módulo no sabe de React, y lo que despacha se aplica con el bus de verdad
 * (`ProjectStore`) para comprobar que es un solo paso de undo.
 */

import { describe, expect, it } from 'vitest';
import { createEmptyProject, ProjectStore, type Clip, type Project } from '@orbit/core';
import {
  adoptCommand,
  autoMatchCommand,
  autoMatchPatch,
  dbToGain,
  adoptOfferText,
  guessMatchKind,
  loopDescription,
  MAX_AUTO_GAIN_DB,
  matchGainText,
  matchToastText,
  nearestOctaveBpm,
  planAdoptFromLoop,
  planAutoMatch,
  readProjectKey,
  shortestInterval,
  TARGET_LUFS,
} from '../src/state/auto-match';
import type { AnalysisSummary } from '../src/state/audio-analysis-summary';

function project(tempo = 140): Project {
  const p = createEmptyProject('Cuadre');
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

/** Resumen de un loop de 4 compases a `bpm`, en La menor, a -8 LUFS. */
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
    keyName: 'A menor',
    keyConfidence: 0.8,
    tuningCents: 0,
    lufs: -8,
    peakDb: -0.3,
    durationSec: 16 * period,
    at: 0,
    ...extra,
  };
}

describe('aritmética del cuadre', () => {
  it('intervalo más corto: siempre en -6..+5 y llega a la tónica destino', () => {
    for (let from = 0; from < 12; from++) {
      for (let to = 0; to < 12; to++) {
        const st = shortestInterval(from, to);
        expect(st).toBeGreaterThanOrEqual(-6);
        expect(st).toBeLessThanOrEqual(5);
        expect((((from + st) % 12) + 12) % 12).toBe(to);
      }
    }
    expect(shortestInterval(9, 0)).toBe(3); // La → Do: sube 3, no baja 9
    expect(shortestInterval(0, 7)).toBe(-5); // Do → Sol: baja 5, no sube 7
  });

  it('las 24×24 tonalidades: el tono cambia ≤ 6 st y respeta el modo por la relativa', () => {
    const modes = ['major', 'minor'] as const;
    for (let r1 = 0; r1 < 12; r1++) {
      for (const m1 of modes) {
        for (let r2 = 0; r2 < 12; r2++) {
          for (const m2 of modes) {
            const plan = planAutoMatch(project(), loop(140, { keyRoot: r1, keyMode: m1 }), 'melodic', {
              projectKey: { root: r2, mode: m2 },
            });
            expect(Math.abs(plan.semitones)).toBeLessThanOrEqual(6);
            // La tónica del loop, en el modo del proyecto, aterriza en la del proyecto.
            const relative = m1 === m2 ? r1 : m1 === 'minor' ? (r1 + 3) % 12 : (r1 + 9) % 12;
            expect((((relative + plan.semitones) % 12) + 12) % 12).toBe(r2);
          }
        }
      }
    }
  });

  it('octava del tempo: un loop a 70 en un proyecto a 140 no se estira al doble', () => {
    expect(nearestOctaveBpm(70, 140)).toBe(140);
    expect(nearestOctaveBpm(180, 92)).toBe(90);
    // 95 en 140: 190 (×0,74) estira menos que 95 (×1,47). Es la lectura a
    // medio tiempo, la de un boom bap debajo de un trap.
    expect(nearestOctaveBpm(95, 140)).toBe(190);
    expect(nearestOctaveBpm(100, 140)).toBe(100);
    const plan = planAutoMatch(project(140), loop(70), 'drums');
    expect(plan.sourceBpm).toBeCloseTo(140, 9);
    expect(plan.stretchRatio).toBeCloseTo(1, 9);
    expect(plan.reasons.join(' ')).toMatch(/al doble/);
  });

  it('100 → 140: ratio 1,4 y avisa de que quizá conviene adoptar', () => {
    const plan = planAutoMatch(project(140), loop(100), 'drums');
    expect(plan.stretch).toBe(true);
    expect(plan.stretchRatio).toBeCloseTo(1.4, 9);
    expect(plan.suggestAdopt).toBe(true);
    expect(plan.summary).toBe('Cuadrado: 100 → 140 BPM · 1 en el compás · −10,0\u00a0dB');
  });

  it('drums y percusión no se transponen aunque el análisis traiga tonalidad', () => {
    for (const kind of ['drums', 'percussion'] as const) {
      const plan = planAutoMatch(project(), loop(140), kind, { projectKey: { root: 0, mode: 'minor' } });
      expect(plan.semitones).toBe(0);
      expect(plan.pitch).toBe(0);
    }
    const melodic = planAutoMatch(project(), loop(140), 'melodic', { projectKey: { root: 0, mode: 'minor' } });
    expect(melodic.semitones).toBe(3);
    expect(melodic.summary).toContain('+3\u00a0st (Lam → Dom)');
  });

  it('tonalidad poco clara o proyecto sin tonalidad: el tono no se toca y se dice por qué', () => {
    const doubtful = planAutoMatch(project(), loop(140, { keyConfidence: 0.2 }), 'melodic', {
      projectKey: { root: 0, mode: 'minor' },
    });
    expect(doubtful.pitch).toBe(0);
    expect(doubtful.reasons.join(' ')).toMatch(/poco clara/);
    const noKey = planAutoMatch(project(), loop(140), 'melodic', { projectKey: null });
    expect(noKey.pitch).toBe(0);
    expect(noKey.reasons.join(' ')).toMatch(/no tiene tonalidad/);
  });

  it('corrige la desafinación en fracciones de semitono', () => {
    const plan = planAutoMatch(project(), loop(140, { tuningCents: 20 }), 'melodic', {
      projectKey: { root: 9, mode: 'minor' },
    });
    expect(plan.semitones).toBe(0);
    expect(plan.tuningSemitones).toBeCloseTo(-0.2, 9);
    expect(plan.pitch).toBeCloseTo(-0.2, 9);
  });
});

describe('lectura tolerante de la tonalidad del proyecto', () => {
  it('acepta {root, mode}, {root, scale} y harmony.key; lo demás es null', () => {
    const p = project();
    expect(readProjectKey(p)).toBeNull();
    const bag = p as unknown as Record<string, unknown>;
    bag['key'] = { root: 9, mode: 'minor' };
    expect(readProjectKey(p)).toEqual({ root: 9, mode: 'minor' });
    bag['key'] = { root: 2, scale: 'Dórico' };
    expect(readProjectKey(p)).toEqual({ root: 2, mode: 'minor' });
    bag['key'] = { root: 7, scale: 'Mayor' };
    expect(readProjectKey(p)).toEqual({ root: 7, mode: 'major' });
    bag['key'] = { root: 12, mode: 'minor' };
    expect(readProjectKey(p)).toBeNull();
    delete bag['key'];
    bag['harmony'] = { key: { root: 4, mode: 'major' } };
    expect(readProjectKey(p)).toEqual({ root: 4, mode: 'major' });
    // Y el plan la usa sin que se la pasen.
    const plan = planAutoMatch(p, loop(140), 'melodic');
    expect(plan.toKey).toEqual({ root: 4, mode: 'major' });
  });
});

describe('tipo del audio', () => {
  it('categoría del manifest, después el nombre, después la tonalidad', () => {
    expect(guessMatchKind({ category: 'drums', name: 'piano' })).toBe('drums');
    expect(guessMatchKind({ category: 'percusion-latina' })).toBe('percussion');
    expect(guessMatchKind({ category: '808s' })).toBe('bass');
    expect(guessMatchKind({ name: 'Break_92bpm.wav' })).toBe('drums');
    expect(guessMatchKind({ name: 'conga loop' })).toBe('percussion');
    expect(guessMatchKind({ name: 'vocal chop Am' })).toBe('vocal');
    expect(guessMatchKind({ name: 'dark piano 140' })).toBe('melodic');
    expect(guessMatchKind({ name: 'cosa.wav', keyConfidence: 0.1 })).toBe('drums');
    expect(guessMatchKind({ name: 'cosa.wav', keyConfidence: 0.8 })).toBe('melodic');
    const plan = planAutoMatch(project(), loop(140), 'auto', { name: 'hats top loop' });
    expect(plan.kind).toBe('drums');
  });
});

describe('compás: anacrusa y recorte', () => {
  it('con anacrusa el 1 cae en la barra más cercana y la anacrusa queda delante', () => {
    const p = project(140);
    // Un pulso de anacrusa a 140: el 1 está a 60/140 s.
    const summary = loop(140, { downbeatSec: 60 / 140, durationSec: 17 * (60 / 140) });
    const plan = planAutoMatch(p, summary, 'drums');
    expect(plan.offsetBeats).toBeCloseTo(1, 9);
    // Recién soltado: el clip dura el archivo entero (17 pulsos a 140).
    const clip = audioClip(p, { start: 7.2, length: 17 });
    const patch = autoMatchPatch(plan, clip, p);
    // 7,2 + 1 = 8,2 → barra 8: el clip arranca en 7 y el 1 cae en 8.
    expect(patch.start).toBeCloseTo(7, 6);
    expect(patch.length).toBeCloseTo(17, 6);
    expect(patch.audioOffset).toBeUndefined();
    expect(patch.audioStretch).toBe(true);
  });

  it('en el compás 1 la anacrusa no cabe delante: se recorta con audioOffset', () => {
    const p = project(140);
    const summary = loop(140, { downbeatSec: 60 / 140, durationSec: 17 * (60 / 140) });
    const plan = planAutoMatch(p, summary, 'drums');
    const clip = audioClip(p, { start: 0, length: 17 });
    const patch = autoMatchPatch(plan, clip, p);
    expect(patch.start).toBe(0);
    expect(patch.audioOffset).toBeCloseTo(60 / 140, 6);
    expect(patch.length).toBeCloseTo(16, 6);
  });

  it('el largo es el del archivo en beats del loop: 4 compases a 100 son 16 beats en 140', () => {
    const p = project(140);
    const plan = planAutoMatch(p, loop(100), 'drums');
    // Recién soltado a 140: 9,6 s son 22,4 beats a velocidad natural.
    const patch = autoMatchPatch(plan, audioClip(p, { start: 4, length: 22.4 }), p);
    expect(patch.start).toBe(4);
    expect(patch.length).toBeCloseTo(16, 6);
    expect(patch.audioSourceLength).toBeUndefined();
    // Y 4 compases a 90 en 140 se leen a medio tiempo (180): 32 beats.
    const half = autoMatchPatch(
      planAutoMatch(p, loop(90), 'drums'),
      audioClip(p, { start: 4, length: ((16 * 60) / 90) * (140 / 60) }),
      p,
    );
    expect(half.length).toBeCloseTo(32, 6);
  });

  it('un clip sin stretch recortado por el final conserva su ventana al cuadrar', () => {
    const p = project(140);
    // 4 compases a 100 (9,6 s); el usuario dejó a la vista los 2 primeros
    // (4,8 s = 11,2 beats a 140 a velocidad natural).
    const plan = planAutoMatch(p, loop(100), 'drums');
    const patch = autoMatchPatch(plan, audioClip(p, { start: 4, length: 11.2 }), p);
    // 2 compases del loop = 8 beats estirados, y la ventana queda fijada para
    // que el kernel no estire el archivo entero dentro de ellos.
    expect(patch.length).toBeCloseTo(8, 6);
    expect(patch.audioSourceLength).toBeCloseTo(4.8, 6);
    // Ratio real del kernel: segundos de fuente / segundos del clip = 140/100.
    const clipSec = (patch.length! * 60) / 140;
    expect(patch.audioSourceLength! / clipSec).toBeCloseTo(plan.stretchRatio, 6);
    // Uno ya estirado (sin ventana) sigue estirando el archivo entero.
    const stretched = autoMatchPatch(plan, audioClip(p, { start: 4, length: 11.2, audioStretch: true }), p);
    expect(stretched.length).toBeCloseTo(16, 6);
    expect(stretched.audioSourceLength).toBeUndefined();
  });

  it('un recorte que empieza después del 1 se alinea por el siguiente 1 que contiene', () => {
    const p = project(140);
    const plan = planAutoMatch(p, loop(140), 'drums');
    // El recorte empieza medio compás dentro del archivo: el siguiente 1 está
    // a dos pulsos del principio del clip.
    const clip = audioClip(p, { start: 6, audioOffset: 2 * (60 / 140) });
    const patch = autoMatchPatch(plan, clip, p);
    expect(patch.start! + 2).toBeCloseTo(8, 6);
  });
});

describe('ganancia', () => {
  it('lleva el LUFS del loop al objetivo de su tipo y nunca pasa de ±12 dB', () => {
    const loud = planAutoMatch(project(), loop(140, { lufs: -8, peakDb: -12 }), 'drums');
    expect(loud.gainDb).toBeCloseTo(TARGET_LUFS.drums + 8, 6);
    const quiet = planAutoMatch(project(), loop(140, { lufs: -24, peakDb: -20 }), 'drums');
    expect(quiet.gainDb).toBeCloseTo(6, 6);
    const silentish = planAutoMatch(project(), loop(140, { lufs: -45, peakDb: -40 }), 'drums');
    expect(silentish.gainDb).toBe(MAX_AUTO_GAIN_DB);
    const hot = planAutoMatch(project(), loop(140, { lufs: 4, peakDb: 6 }), 'vocal');
    expect(hot.gainDb).toBe(-MAX_AUTO_GAIN_DB);
  });

  it('no deja el pico por encima de -1 dBFS', () => {
    const plan = planAutoMatch(project(), loop(140, { lufs: -30, peakDb: -4 }), 'vocal');
    expect(plan.gainDb).toBeCloseTo(3, 6);
  });

  it('sin sonoridad medida (silencio, análisis viejo) no toca la ganancia', () => {
    const plan = planAutoMatch(project(), loop(140, { lufs: undefined }), 'drums');
    expect(plan.gainDb).toBe(0);
    const p = project();
    const patch = autoMatchPatch(plan, audioClip(p, { audioGain: 0.7 }), p);
    expect(patch.audioGain).toBeUndefined();
  });

  it('el parche escribe la ganancia lineal', () => {
    const p = project();
    const plan = planAutoMatch(p, loop(140), 'drums');
    const patch = autoMatchPatch(plan, audioClip(p), p);
    expect(patch.audioGain).toBeCloseTo(dbToGain(-10), 4);
  });
});

describe('un solo paso de undo por el bus', () => {
  it('cuadrar y deshacer deja el proyecto igual', () => {
    const p = project(140);
    const clip = audioClip(p, { start: 3.3, length: 10 });
    const store = new ProjectStore(p);
    const before = JSON.stringify(store.project);
    const plan = planAutoMatch(store.project, loop(90), 'melodic', { projectKey: { root: 0, mode: 'minor' } });
    store.dispatch(autoMatchCommand(plan, store.project.clips[clip.id]!, store.project));
    const after = store.project.clips[clip.id]!;
    expect(after.audioStretch).toBe(true);
    expect(after.audioPitch).toBe(3);
    expect(after.start).toBe(4);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.project)).toBe(before);
  });
});

describe('modo inverso: adoptar el tempo y la tonalidad del loop', () => {
  it('retima TODOS los clips de audio sin stretch y no toca los que lo llevan', () => {
    const p = project(120);
    const plain = audioClip(p, { start: 0, length: 8 });
    const stretched = audioClip(p, { start: 8, length: 8, audioStretch: true });
    // Recién soltado: 4 compases a 90 (32/3 s) son 21,33 beats a 120.
    const loopClip = audioClip(p, { start: 16, length: (32 / 3) * 2 });
    const plan = planAdoptFromLoop(p, loop(90), { kind: 'melodic', loopClipId: loopClip.id });
    expect(plan.tempo).toBe(90);
    expect(plan.key).toEqual({ root: 9, mode: 'minor' });
    const byId = new Map(plan.retime.map((r) => [r.id, r]));
    // 8 beats a 120 = 4 s = 6 beats a 90.
    expect(byId.get(plain.id)!.length).toBeCloseTo(6, 6);
    expect(byId.has(stretched.id)).toBe(false);
    // El loop queda con stretch y su largo exacto: 16 pulsos.
    expect(byId.get(loopClip.id)).toMatchObject({ audioStretch: true });
    expect(byId.get(loopClip.id)!.length).toBeCloseTo(16, 6);
    expect(plan.clipsTouched).toBe(2);
  });

  it('los comandos van en un batch deshacible; la tonalidad, solo si hay comando para ella', () => {
    const p = project(120);
    audioClip(p, { length: 8 });
    const store = new ProjectStore(p);
    const before = JSON.stringify(store.project);
    const plan = planAdoptFromLoop(store.project, loop(90), { kind: 'melodic' });
    const cmd = adoptCommand(plan)!;
    expect(cmd.type).toBe('batch');
    store.dispatch(cmd);
    expect(store.project.tempo).toBe(90);
    store.undo();
    expect(JSON.stringify(store.project)).toBe(before);

    // Con el comando de tonalidad (lo aporta core cuando exista) va en el mismo batch.
    const withKey = adoptCommand(plan, {
      keyCommand: (key) => ({ type: 'setMeta', patch: { comments: `key ${key.root} ${key.mode}` } }),
    })!;
    expect(withKey.type === 'batch' && withKey.commands.length).toBe(3);
  });

  it('el loop recortado sin stretch conserva su ventana al adoptar', () => {
    const p = project(120);
    // 4 compases a 90 (≈10,67 s); a la vista solo los 2 primeros: 16/3 s,
    // que a 120 y velocidad natural son 10,667 beats.
    const loopClip = audioClip(p, { start: 0, length: (16 / 3) * 2 });
    const plan = planAdoptFromLoop(p, loop(90), { kind: 'drums', loopClipId: loopClip.id });
    const patch = plan.retime.find((r) => r.id === loopClip.id)!;
    expect(patch.length).toBeCloseTo(8, 6); // 2 compases a 90
    expect(patch.audioSourceLength).toBeCloseTo(16 / 3, 6);
    expect(patch.audioStretch).toBe(true);
  });

  it('drums: adopta el tempo pero no una tonalidad', () => {
    const plan = planAdoptFromLoop(project(), loop(140), { kind: 'drums' });
    expect(plan.tempo).toBe(140);
    expect(plan.key).toBeNull();
  });
});

describe('avisos del cuadre que se entienden', () => {
  it('la ganancia dice qué hizo: «bajado 8,8 dB para igualar volumen» / «subido …»', () => {
    expect(matchGainText(-8.8)).toBe('bajado 8,8\u00a0dB para igualar volumen');
    expect(matchGainText(3)).toBe('subido 3,0\u00a0dB para igualar volumen');
    expect(matchGainText(0)).toBe('');
    // Un loop a -8 LUFS entra en drums a -18: se baja, y el aviso lo dice con palabras.
    const p = project(124);
    const plan = planAutoMatch(p, loop(124), 'drums');
    const text = matchToastText(plan, p);
    expect(text).toMatch(/^Cuadrado a 124 BPM \(bajado \d+,\d\u00a0dB para igualar volumen\)$/);
    expect(text).not.toMatch(/\(-\d/);
  });

  it('la descripción del loop usa el mismo tempo que la oferta (doble o medio tiempo ya corregido)', () => {
    // Medido a 45 (medio tiempo) en un proyecto vacío a 120: la oferta es 90.
    const p = project(120);
    const summary = loop(45, { bpm: 45 });
    const adopt = planAdoptFromLoop(p, summary, { kind: 'melodic' });
    expect(adopt.tempo).toBe(90);
    expect(adoptOfferText(adopt)).toContain('Usar 90 BPM');
    expect(loopDescription(summary, adopt.tempo)).toBe('90 BPM · La menor');
    // Sin corrección se enseña lo medido, como antes.
    expect(loopDescription(summary)).toBe('45 BPM · La menor');
    expect(loopDescription(summary, null)).toBe('45 BPM · La menor');
    // Con material, el tempo del cuadre (`plan.sourceBpm`) es el que se enseña.
    const plan = planAutoMatch(p, summary, 'melodic');
    expect(loopDescription(summary, plan.sourceBpm)).toBe('90 BPM · La menor');
  });
});
