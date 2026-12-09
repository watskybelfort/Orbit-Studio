/**
 * «Cuadrar al proyecto» de punta a punta, con el analizador de verdad.
 *
 * Se generan loops sintéticos (bombo en el 1, clicks en los demás pulsos) de 1
 * a 8 compases a BPM entre 70 y 180, con cola de silencio y con anacrusa; se
 * analizan con `analyzeAudio`, se resumen como los guarda la app
 * (`summarizeAnalysis`), se planifican y se aplica el parche al proyecto por
 * el bus. Lo que se mide es lo que oye el usuario: dónde cae el ÚLTIMO 1 del
 * loop respecto a la rejilla del proyecto. Con ±2 BPM de error (lo de antes)
 * eran ~100 ms en 4 compases a 140; aquí se pide menos de 5 ms.
 *
 * Y la tonalidad con un tono en La: el plan sube 3 a Do menor, y lleva La
 * menor a Mi mayor por la relativa.
 */

import { describe, expect, it } from 'vitest';
import { analyzeAudio } from '@orbit/engine';
import { beatsInBar, createEmptyProject, ProjectStore, type Clip, type Project } from '@orbit/core';
import { autoMatchCommand, planAutoMatch, TARGET_LUFS } from '../src/state/auto-match';
import { summarizeAnalysis } from '../src/state/audio-analysis-summary';

const SR = 44100;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addKick(out: Float32Array, at: number): void {
  const len = Math.floor(0.12 * SR);
  for (let i = 0; i < len && at + i < out.length; i++) {
    const t = i / SR;
    const hz = 48 + 90 * Math.exp(-t * 30);
    out[at + i] = out[at + i]! + 0.9 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * hz * t);
  }
}

function addClick(out: Float32Array, at: number, amp: number): void {
  // Un blip de 3 kHz: un click que sobrevive al paso a 22 kHz del analizador
  // (un click a Nyquist desaparece en el remuestreo y no es un pulso audible).
  for (let i = 0; i < 0.03 * SR && at + i < out.length; i++) {
    out[at + i] = out[at + i]! + amp * Math.exp(-i / (0.004 * SR)) * Math.sin((2 * Math.PI * 3000 * i) / SR);
  }
}

/** Loop de `bars` compases a `bpm`, con `pickupBeats` de anacrusa y cola. */
function clickLoop(bpm: number, bars: number, pickupBeats: number, tailSec: number): {
  pcm: Float32Array;
  downbeatSec: number;
} {
  const per = (60 / bpm) * SR;
  const beats = pickupBeats + bars * 4;
  const pcm = new Float32Array(Math.ceil(beats * per + tailSec * SR));
  for (let b = 0; b < beats; b++) {
    const at = Math.round(b * per);
    if (b >= pickupBeats && (b - pickupBeats) % 4 === 0) addKick(pcm, at);
    else addClick(pcm, at, 0.45);
  }
  return { pcm, downbeatSec: (pickupBeats * 60) / bpm };
}

function projectAt(tempo: number): { project: Project; clip: Clip } {
  const project = createEmptyProject('E2E');
  project.tempo = tempo;
  const trackId = Object.values(project.playlistTracks).find(
    (t) => t.arrangementId === project.activeArrangementId,
  )!.id;
  const clip: Clip = {
    id: 'loop',
    kind: 'audio',
    playlistTrackId: trackId,
    start: 0,
    length: 8,
    muted: false,
    sampleId: 'loop',
  };
  project.clips[clip.id] = clip;
  return { project, clip };
}

/**
 * Beat del proyecto en el que suena el instante `sec` del archivo, con el clip
 * estirado: el stretch reparte la fuente linealmente sobre el clip.
 */
function beatOfSource(clip: Clip, sourceSec: number, durationSec: number): number {
  const offset = clip.audioOffset ?? 0;
  const source = clip.audioSourceLength ?? durationSec - offset;
  return clip.start + ((sourceSec - offset) / source) * clip.length;
}

describe('cuadrar loops analizados contra la rejilla del proyecto', () => {
  it(
    'el último 1 de loops de 1 a 8 compases (70-180 BPM, cola y anacrusa) cae a < 5 ms de su barra',
    // Doce análisis de hasta 30 s de audio: ~3 s en local. El margen es para
    // la CI de Windows; el reporter de test:timeouts dirá si se acerca.
    { timeout: 30_000 },
    () => {
      const rnd = rng(7);
      const cases: string[] = [];
      for (let k = 0; k < 12; k++) {
        const bpm = Math.round((70 + rnd() * 110) * 100) / 100;
        const bars = [1, 2, 4, 8][k % 4]!;
        const pickup = k % 3 === 0 ? 1 : 0;
        const tail = k % 2 === 0 ? 0.6 : 0;
        const projectTempo = k % 2 === 0 ? 140 : 92;
        const { pcm, downbeatSec } = clickLoop(bpm, bars, pickup, tail);
        const summary = summarizeAnalysis(analyzeAudio(pcm, SR), 0);
        const { project, clip } = projectAt(projectTempo);
        clip.start = 5.3 + k; // soltado en cualquier sitio
        // Recién soltado: dura el archivo entero a velocidad natural.
        clip.length = (summary.durationSec * projectTempo) / 60;
        const store = new ProjectStore(project);
        const plan = planAutoMatch(store.project, summary, 'drums');
        expect(plan.sourceBpm, `caso ${k}`).not.toBeNull();
        store.dispatch(autoMatchCommand(plan, store.project.clips.loop!, store.project));
        const placed = store.project.clips.loop!;
        const bar = beatsInBar(store.project.timeSig);
        // Cuántos beats del proyecto ocupa un compás del loop (1, 2 o ½ según
        // la octava que eligió el plan).
        const beatsPerLoopBar = (4 * plan.sourceBpm!) / bpm;
        const msPerBeat = 60_000 / projectTempo;
        const first = beatOfSource(placed, downbeatSec, summary.durationSec);
        const last = beatOfSource(
          placed,
          downbeatSec + ((bars - 1) * 4 * 60) / bpm,
          summary.durationSec,
        );
        const firstErr = (first - Math.round(first / bar) * bar) * msPerBeat;
        const expectedLast = first + (bars - 1) * beatsPerLoopBar;
        const drift = (last - expectedLast) * msPerBeat;
        cases.push(`${bpm} BPM ${bars}c → ${projectTempo}: 1 a ${firstErr.toFixed(2)} ms, deriva ${drift.toFixed(2)} ms`);
        expect(Math.abs(firstErr), cases.at(-1)).toBeLessThan(2);
        expect(Math.abs(drift), cases.at(-1)).toBeLessThan(5);
      }
    },
  );

  it('un tono en La menor sube 3 st a Do menor y va a Mi mayor por la relativa', () => {
    // La3 + Do4 + Mi4 con armónicos, cuatro segundos.
    const pcm = new Float32Array(4 * SR);
    for (const hz of [220, 261.63, 329.63]) {
      for (let i = 0; i < pcm.length; i++) {
        let v = 0;
        for (let p = 1; p <= 4; p++) v += Math.sin((2 * Math.PI * hz * p * i) / SR) / p;
        pcm[i] = pcm[i]! + 0.12 * v;
      }
    }
    const summary = summarizeAnalysis(analyzeAudio(pcm, SR), 0);
    expect(summary.keyRoot).toBe(9);
    expect(summary.keyMode).toBe('minor');
    const { project } = projectAt(140);
    const toCm = planAutoMatch(project, summary, 'melodic', { projectKey: { root: 0, mode: 'minor' } });
    expect(toCm.semitones).toBe(3);
    const toE = planAutoMatch(project, summary, 'melodic', { projectKey: { root: 4, mode: 'major' } });
    // La menor → relativa Do mayor → Mi mayor: +4.
    expect(toE.semitones).toBe(4);
    // Sin pulso, no se estira.
    expect(toCm.stretch).toBe(false);
  });

  it('ruido rosa a -8 y a -24 LUFS queda a ±0,5 dB del objetivo de drums', () => {
    const rnd = rng(3);
    const base = new Float32Array(6 * SR);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < base.length; i++) {
      const w = rnd() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      base[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    const measured = analyzeAudio(base, SR).loudness!.lufs;
    const { project } = projectAt(140);
    for (const target of [-8, -24]) {
      const gain = Math.pow(10, (target - measured) / 20);
      const pcm = base.map((v) => v * gain);
      const summary = summarizeAnalysis(analyzeAudio(pcm, SR), 0);
      const plan = planAutoMatch(project, summary, 'drums');
      // Lo que entra = lo medido de verdad (antes de redondear) + la ganancia.
      const after = analyzeAudio(pcm.map((v) => v * Math.pow(10, plan.gainDb / 20)), SR).loudness!.lufs;
      expect(Math.abs(after - TARGET_LUFS.drums), `desde ${target} LUFS`).toBeLessThan(0.5);
    }
    // Y el silencio no recibe ganancia.
    const silent = summarizeAnalysis(analyzeAudio(new Float32Array(2 * SR), SR), 0);
    expect(planAutoMatch(project, silent, 'drums').gainDb).toBe(0);
  });
});
