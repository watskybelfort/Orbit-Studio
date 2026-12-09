/**
 * «Afinar al tema» medido con una voz sintética (`vocal-synth.ts`: armónicos con
 * formantes de una «a», f0 dictada).
 *
 * La toma canta La3 + 35 cents con vibrato de 5,5 Hz y ±40 cents, hace un
 * portamento de 300 ms y se queda en Do4 − 20 cents. Antes de corregir, el
 * centro de cada nota está a 35 y a 20 cents de su destino. Lo que se fija,
 * con lo medido al escribirlo entre paréntesis:
 *
 * - la segmentación encuentra exactamente 2 notas;
 * - error del centro ANTES, medido igual que después: 32,9 y 20,0 cents;
 * - DESPUÉS: Natural < 5 cents (2,0 / 3,7: es lento a propósito), Moderno < 5
 *   (1,1 / 0,3), Duro < 2 (0,4 / 0,0);
 * - el vibrato: Natural lo conserva ±10 % (40,9 de 39,7), Moderno lo deja en
 *   el 60 % (24,0), Duro < 5 cents (1,9);
 * - Duro: desviación intra-nota < 3 cents y el salto entre notas < 10 ms;
 * - Natural: el portamento sigue siendo monótono, sin escalones > 30 cents en 10 ms;
 * - por TRAMO: la misma nota cantada sobre Lam y sobre Fa va a Mi y a Fa.
 */

import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  createChannel,
  createEmptyProject,
  createPattern,
  newId,
  type Clip,
  type Project,
} from '@orbit/core';
import { detectPitchTrack, type PitchTrack } from '../src/render/pitch';
import {
  chooseTargets,
  correctionParams,
  frameTime,
  hzToCents,
  planCorrection,
  renderTune,
  renderVocalTune,
  segmentNotes,
  tuneToSong,
  type VocalNote,
} from '../src/render/vocal-notes';
import { SR, gate, highpass, hz, noise, sing } from './vocal-synth';

const A_MENOR = [9, 11, 0, 2, 4, 5, 7];
const LA = hz(57, 35);
const DO = hz(60, -20);

function f0Toma(t: number): number {
  if (t < 0.85) return LA * Math.pow(2, (40 * Math.sin(2 * Math.PI * 5.5 * t)) / 1200);
  if (t < 1.15) {
    const w = 0.5 - 0.5 * Math.cos(Math.PI * ((t - 0.85) / 0.3));
    return LA * Math.pow(DO / LA, w);
  }
  return DO;
}

const TOMA = sing(1.9, f0Toma, gate(0.05, 1.85));
const PISTA = detectPitchTrack(TOMA, SR);
const NOTAS = segmentNotes(PISTA);
const DESTINOS = chooseTargets(NOTAS, { scalePcs: A_MENOR });

interface Medida {
  /** Media de (salida − destino) en la parte central de la nota, cents. */
  error: number;
  /** Desviación típica intra-nota, cents. */
  sd: number;
  /** Profundidad de vibrato (pico) = sd·√2. */
  depth: number;
}

/** Cents de salida por frame (NaN sin voz). */
function centsDe(track: PitchTrack): Float64Array {
  return Float64Array.from(track.f0, (v) => (v > 0 ? hzToCents(v) : NaN));
}

/** Mide cada nota en su 60 % central sobre la salida re-detectada. */
function medir(salida: Float32Array, notas: readonly VocalNote[], destinos: readonly number[]): Medida[] {
  const cents = centsDe(detectPitchTrack(salida, SR));
  return notas.map((n, i) => {
    const margen = Math.round((n.endFrame - n.startFrame) * 0.2);
    const v: number[] = [];
    for (let f = n.startFrame + margen; f < n.endFrame - margen; f++) if (!Number.isNaN(cents[f]!)) v.push(cents[f]!);
    const mean = v.reduce((s, x) => s + x, 0) / v.length;
    const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / v.length);
    return { error: mean - destinos[i]! * 100, sd, depth: sd * Math.SQRT2 };
  });
}

function afinar(style: 'natural' | 'moderno' | 'duro'): Float32Array {
  const plan = planCorrection(PISTA, NOTAS, DESTINOS, correctionParams(style));
  return renderTune(TOMA, TOMA, SR, PISTA, plan).left;
}

describe('segmentNotes', () => {
  it('vibrato + portamento + nota recta = exactamente 2 notas, con sus centros', () => {
    expect(NOTAS).toHaveLength(2);
    // Antes de corregir: 35 y 20 cents de error de centro.
    expect(NOTAS[0]!.centerCents).toBeCloseTo(5735, -1);
    expect(NOTAS[1]!.centerCents).toBeCloseTo(5980, -1);
    expect(NOTAS[0]!.vibratoRate).toBeGreaterThan(5);
    expect(NOTAS[0]!.vibratoRate).toBeLessThan(6);
    expect(NOTAS[0]!.vibratoDepth).toBeGreaterThan(34);
    expect(NOTAS[0]!.vibratoDepth).toBeLessThan(46);
    // El portamento (0,85..1,15 s) queda FUERA de las notas: es transición.
    expect(NOTAS[0]!.end).toBeLessThan(0.95);
    expect(NOTAS[1]!.start).toBeGreaterThan(1.05);
    expect(DESTINOS).toEqual([57, 60]);
  });

  it('un ataque parte dos sílabas a la misma altura', () => {
    const x = sing(1, () => hz(60), gate(0.05, 0.95));
    const t = detectPitchTrack(x, SR);
    expect(segmentNotes(t)).toHaveLength(1);
    expect(segmentNotes(t, { onsets: [0.5] })).toHaveLength(2);
  });
});

describe('planCorrection + renderTune por estilo', () => {
  it('antes: 35 y 20 cents de error de centro', () => {
    const antes = medir(TOMA, NOTAS, DESTINOS);
    expect(Math.abs(antes[0]!.error)).toBeGreaterThan(25);
    expect(Math.abs(antes[1]!.error)).toBeGreaterThan(15);
  });

  it('Natural: centro a < 5 cents y el vibrato intacto (±10 %)', () => {
    const [a, b] = medir(afinar('natural'), NOTAS, DESTINOS);
    const original = medir(TOMA, NOTAS, DESTINOS)[0]!.depth;
    expect(Math.abs(a!.error)).toBeLessThan(5);
    expect(Math.abs(b!.error)).toBeLessThan(5);
    expect(Math.abs(a!.depth - original) / original).toBeLessThan(0.1);
  });

  it('Moderno: centro a < 5 cents y el 60 % del vibrato', () => {
    const [a, b] = medir(afinar('moderno'), NOTAS, DESTINOS);
    const original = medir(TOMA, NOTAS, DESTINOS)[0]!.depth;
    expect(Math.abs(a!.error)).toBeLessThan(5);
    expect(Math.abs(b!.error)).toBeLessThan(5);
    expect(a!.depth / original).toBeGreaterThan(0.5);
    expect(a!.depth / original).toBeLessThan(0.7);
  });

  it('Duro: centro a < 2 cents, recto (sd < 3) y sin vibrato (< 5)', () => {
    const [a, b] = medir(afinar('duro'), NOTAS, DESTINOS);
    expect(Math.abs(a!.error)).toBeLessThan(2);
    expect(Math.abs(b!.error)).toBeLessThan(2);
    expect(a!.sd).toBeLessThan(3);
    expect(b!.sd).toBeLessThan(3);
    expect(a!.depth).toBeLessThan(5);
  });

  it('Duro: el paso de La a Do es un escalón de < 10 ms (el efecto trap)', () => {
    /** Ms entre el último instante a ±20 cents de La y el primero a ±20 de Do. */
    const salto = (cents: ArrayLike<number>, t: (f: number) => number, desde: number, hasta: number): number => {
      let leave = -1;
      let arrive = -1;
      for (let f = desde; f < hasta; f++) {
        if (Math.abs(cents[f]! - 5700) <= 20) leave = f;
      }
      for (let f = leave + 1; f < hasta; f++) {
        if (Math.abs(cents[f]! - 6000) <= 20) {
          arrive = f;
          break;
        }
      }
      expect(leave).toBeGreaterThanOrEqual(0);
      expect(arrive).toBeGreaterThan(leave);
      return (t(arrive) - t(leave)) * 1000;
    };
    // 1. Lo que se le pide a la síntesis: el escalón entero en < 10 ms.
    const plan = planCorrection(PISTA, NOTAS, DESTINOS, correctionParams('duro'));
    const pedido = salto(plan.targetCents, (f) => frameTime(PISTA, f), NOTAS[0]!.startFrame, NOTAS[1]!.endFrame);
    expect(pedido).toBeLessThan(10);
    // 2. Lo que sale, medido con un detector de ventana corta (~11 ms: el de
    // serie integra ~28 ms y convierte cualquier escalón en una rampa de 28 ms).
    // Lo medido no puede bajar de su ventana: < 10 ms + la ventana.
    const corto = detectPitchTrack(afinar('duro'), SR, { minHz: 180, hop: 64 });
    const ventanaMs = ((2 * Math.ceil(SR / 180) + 1) / SR) * 1000;
    const cents = centsDe(corto);
    const frames = (sec: number) => Math.round((sec * SR - corto.offset) / corto.hop);
    const oido = salto(cents, (f) => frameTime(corto, f), frames(NOTAS[0]!.start), frames(NOTAS[1]!.end));
    expect(oido).toBeLessThan(10 + ventanaMs);
  });

  it('Natural: el portamento sigue siendo monótono, sin escalón > 30 cents en 10 ms', () => {
    const cents = centsDe(detectPitchTrack(afinar('natural'), SR));
    const from = NOTAS[0]!.endFrame;
    const to = NOTAS[1]!.startFrame;
    const step10ms = Math.max(1, Math.round((0.01 * SR) / PISTA.hop));
    let maxStep = 0;
    let descensos = 0;
    for (let f = from; f + step10ms < to; f++) {
      const d = cents[f + step10ms]! - cents[f]!;
      maxStep = Math.max(maxStep, Math.abs(d));
      if (d < -3) descensos++;
    }
    expect(maxStep).toBeLessThan(30);
    expect(descensos).toBe(0);
  });

  it('las consonantes salen idénticas bit a bit', () => {
    const s = highpass(noise(0.4, 7), 6000);
    for (let i = 0; i < s.length; i++) s[i] = s[i]! * 0.2;
    const conS = new Float32Array(TOMA.length + s.length);
    conS.set(s, 0);
    conS.set(TOMA, s.length);
    const t = detectPitchTrack(conS, SR);
    const notas = segmentNotes(t);
    const plan = planCorrection(t, notas, chooseTargets(notas, { scalePcs: A_MENOR }), correctionParams('duro'));
    const out = renderTune(conS, conS, SR, t, plan).left;
    // La «s» entera, menos los 5 ms de rampa hacia la voz.
    const hasta = s.length - Math.round(0.03 * SR);
    let distintas = 0;
    for (let i = 0; i < hasta; i++) if (out[i] !== conS[i]) distintas++;
    expect(distintas).toBe(0);
  });

  it('una corrección de varios semitonos va por el vocoder con formantes', () => {
    const plan = planCorrection(PISTA, NOTAS, [64, 67], correctionParams('duro'));
    expect(plan.maxShiftSemitones).toBeGreaterThan(4);
    const out = renderTune(TOMA, TOMA, SR, PISTA, plan);
    expect(out.synth).toBe('pvoc');
    const [a] = medir(out.left, NOTAS, [64, 67]);
    expect(Math.abs(a!.error)).toBeLessThan(10);
  });

  it('es determinista', () => {
    const a = afinar('moderno');
    const b = afinar('moderno');
    expect(a).toEqual(b);
  });
});

// ── De extremo a extremo contra un proyecto ─────────────────────────────────

/** Proyecto en La menor: Lam (compás 1) y Fa (compás 2), con 808. */
function temaConVoz(voz: Float32Array): { project: Project; clip: Clip } {
  const p = createEmptyProject();
  const synth = createChannel('synth', 0, 'Acordes');
  const sub = createChannel('sub808', 1, '808');
  applyCommand(p, { type: 'addChannel', channel: synth });
  applyCommand(p, { type: 'addChannel', channel: sub });
  const pattern = { ...createPattern(0), length: 8 };
  applyCommand(p, { type: 'addPattern', pattern });
  const n = (start: number, key: number) => ({ id: newId(), start, duration: 4, key, velocity: 0.8, pan: 0, slide: false });
  applyCommand(p, {
    type: 'addNotes', patternId: pattern.id, channelId: synth.id,
    notes: [n(0, 57), n(0, 60), n(0, 64), n(4, 53), n(4, 57), n(4, 60)],
  });
  applyCommand(p, { type: 'addNotes', patternId: pattern.id, channelId: sub.id, notes: [n(0, 33), n(4, 29)] });
  const tracks = Object.values(p.playlistTracks).filter((t) => t.arrangementId === p.activeArrangementId);
  applyCommand(p, {
    type: 'addClips',
    clips: [{ id: newId(), kind: 'pattern', playlistTrackId: tracks[0]!.id, start: 0, length: 8, muted: false, patternId: pattern.id }],
  });
  applyCommand(p, {
    type: 'registerSample',
    sample: { id: 'voz', name: 'voz.wav', path: '/tmp/voz.wav', hash: 'h', duration: voz.length / SR },
  });
  const clip: Clip = {
    id: 'clip-voz', kind: 'audio', playlistTrackId: tracks[1]!.id, start: 0, length: 8, muted: false, sampleId: 'voz',
  };
  applyCommand(p, { type: 'addClips', clips: [clip] });
  return { project: p, clip };
}

describe('tuneToSong', () => {
  // A 140 BPM un compás son 1,714 s. La misma altura (Mi + 45 cents) cantada en
  // el compás de Lam y en el de Fa.
  const beat = 60 / 140;
  const MI45 = hz(64, 45);
  const voz = sing(8 * beat, () => MI45, (t) => gate(0.3, 4 * beat - 0.3)(t) + gate(4 * beat + 0.3, 8 * beat - 0.3)(t));
  const { project, clip } = temaConVoz(voz);

  it('la misma nota va a Mi sobre Lam y a Fa sobre Fa (corrección POR TRAMO)', () => {
    const res = tuneToSong(project, clip, { left: voz, right: voz, sampleRate: SR }, { style: 'duro' });
    expect(res.harmony?.source).toBe('midi');
    expect(res.key).toMatchObject({ root: 9, scale: 'Menor natural', source: 'midi' });
    expect(res.keyLabel).toBe('La menor natural');
    expect(res.notes).toHaveLength(2);
    expect(res.targets).toEqual([64, 65]);
    // Solo con la escala (sin acordes), las dos irían a Mi: lo decide el acorde.
    expect(chooseTargets(res.notes, { scalePcs: A_MENOR })).toEqual([64, 64]);
    expect(res.stats.meanErrorAfterCents).toBeLessThan(res.stats.meanErrorBeforeCents);
    expect(res.tune).toMatchObject({ clipId: clip.id, sourceSampleId: 'voz', style: 'duro' });
    expect(res.tune.notes.map((x) => x.targetKey)).toEqual([64, 65]);
    // El objeto pasa la puerta del bus tal cual.
    const p2 = structuredClone(project);
    expect(() => applyCommand(p2, { type: 'setVocalTune', clipId: clip.id, tune: res.tune })).not.toThrow();
  });

  it('la tonalidad del tema (manual) manda sobre la detectada', () => {
    const p = structuredClone(project);
    applyCommand(p, { type: 'setProjectKey', key: { root: 4, scale: 'Frigio', source: 'manual' } });
    const res = tuneToSong(p, clip, { left: voz, right: voz, sampleRate: SR }, { style: 'duro' });
    expect(res.key?.source).toBe('manual');
    expect(res.keyLabel).toBe('Mi frigio');
  });

  it('lo editado a mano sobrevive a re-analizar, y renderVocalTune respeta el modelo', () => {
    const primera = tuneToSong(project, clip, { left: voz, right: voz, sampleRate: SR }, { style: 'duro' });
    const editada = {
      ...primera.tune,
      notes: primera.tune.notes.map((x, i) => (i === 0 ? { ...x, targetKey: 62, locked: true } : { ...x, bypass: true })),
    };
    const otra = tuneToSong(project, clip, { left: voz, right: voz, sampleRate: SR }, { style: 'duro', previous: editada });
    expect(otra.targets).toEqual([62, null]);
    const render = renderVocalTune(editada, { left: voz, right: voz, sampleRate: SR });
    const cents = centsDe(detectPitchTrack(render.left, SR));
    const n0 = otra.notes[0]!;
    const mid = Math.round((n0.startFrame + n0.endFrame) / 2);
    expect(Math.abs(cents[mid]! - 6200)).toBeLessThan(5);
    // La nota en bypass sigue como se cantó.
    const n1 = otra.notes[1]!;
    const mid1 = Math.round((n1.startFrame + n1.endFrame) / 2);
    expect(Math.abs(cents[mid1]! - 6445)).toBeLessThan(5);
  });

  it('informa del progreso por fases, en orden', () => {
    const fases: string[] = [];
    tuneToSong(project, clip, { left: voz, right: voz, sampleRate: SR }, {
      onProgress: (phase, fraction) => {
        if (fraction === 0) fases.push(phase);
      },
    });
    expect(fases).toEqual(['voz', 'armonia', 'notas', 'sintesis']);
  });
});
