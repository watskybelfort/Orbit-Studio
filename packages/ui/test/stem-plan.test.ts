/**
 * Separar stems, la parte que decide cómo entran al proyecto (`stem-plan`).
 *
 * Lo que una regresión rompería sin que salte nada: que los stems caigan
 * desplazados respecto del original, que el original se borre en vez de
 * mutearse, que las pistas salgan en otro orden o encima de la de origen, o
 * que deshacer no deje el proyecto exactamente como estaba.
 */

import { applyCommand, createEmptyProject, createPlaylistTrack, newId, serializeProject, type Clip, type Project, type SampleRef } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STEM_SELECTION,
  isSilentStem,
  planStemCommands,
  stemsToProduce,
  type ProducedStem,
  type StemKind,
} from '../src/state/stem-plan';
import { audioSamplesOfTrack, transcriptFromWords } from '../src/state/transcription';
import { cleanIpcError, formatBytes, parseAiPrefs } from '../src/state/ai-local';

function sample(name: string): SampleRef {
  return { id: newId(), name, path: `recording:${name}.wav`, hash: name, duration: 180 };
}

function setup(): { project: Project; trackId: string; below: string; src: SampleRef; clips: Clip[] } {
  const project = createEmptyProject('t');
  const arr = project.activeArrangementId;
  const tracks = Object.values(project.playlistTracks).filter((t) => t.arrangementId === arr).sort((a, b) => a.order - b.order);
  const source = tracks[0] ?? createPlaylistTrack(arr, 0, 'Beat');
  if (!tracks[0]) applyCommand(project, { type: 'addPlaylistTrack', track: source });
  let below = tracks[1];
  if (!below) {
    below = createPlaylistTrack(arr, source.order + 1, 'Debajo');
    applyCommand(project, { type: 'addPlaylistTrack', track: below });
  }
  const src = sample('beat');
  applyCommand(project, { type: 'registerSample', sample: src });
  const clips: Clip[] = [
    { id: newId(), kind: 'audio', playlistTrackId: source.id, start: 4, length: 16, muted: false, sampleId: src.id, audioOffset: 1.5, audioGain: 0.8, fadeIn: 0.25 },
    { id: newId(), kind: 'audio', playlistTrackId: source.id, start: 32, length: 8, muted: false, sampleId: src.id, audioOffset: 20, audioStretch: true, audioSourceLength: 4, audioPitch: -2 },
    // Otra toma muteada del mismo audio: también se replica, muteada.
    { id: newId(), kind: 'audio', playlistTrackId: source.id, start: 4, length: 16, muted: true, sampleId: src.id, lane: 1 },
  ];
  applyCommand(project, { type: 'addClips', clips });
  return { project, trackId: source.id, below: below.id, src, clips };
}

function produced(kinds: StemKind[], silent: StemKind[] = []): ProducedStem[] {
  return kinds.map((kind) => ({ kind, sample: sample(`stem-${kind}`), silent: silent.includes(kind) }));
}

describe('qué stems salen', () => {
  it('por defecto: voz, melodía, 808 y la batería partida', () => {
    expect(stemsToProduce(DEFAULT_STEM_SELECTION)).toEqual(['vocals', 'melody', 'bass', 'kick', 'snare', 'hats']);
  });
  it('batería entera o sin batería', () => {
    expect(stemsToProduce({ vocals: false, melody: false, bass: false, drums: 'whole' })).toEqual(['drums']);
    expect(stemsToProduce({ vocals: true, melody: false, bass: true, drums: 'none' })).toEqual(['vocals', 'bass']);
  });
  it('un stem vacío se reconoce por pico o por RMS', () => {
    expect(isSilentStem(0.001, 0.0001)).toBe(true); // -60 dBFS de pico
    expect(isSilentStem(0.5, 0.0005)).toBe(true); // un clic suelto en silencio
    expect(isSilentStem(0.5, 0.05)).toBe(false);
  });
});

describe('planStemCommands', () => {
  it('pistas debajo de la de origen, en orden, y lo que venía detrás baja', () => {
    const { project, trackId, below, src } = setup();
    const sourceOrder = project.playlistTracks[trackId]!.order;
    const belowOrder = project.playlistTracks[below]!.order;
    const plan = planStemCommands(project, trackId, src.id, produced(['kick', 'vocals', 'bass']), { skipSilent: true });
    for (const c of plan.commands) applyCommand(project, c);
    const stemTracks = Object.values(project.playlistTracks)
      .filter((t) => t.arrangementId === project.playlistTracks[trackId]!.arrangementId && t.order > sourceOrder && t.order <= sourceOrder + 3)
      .sort((a, b) => a.order - b.order);
    expect(stemTracks.map((t) => t.name.split(' · ')[0])).toEqual(['Voz', '808 / Bajo', 'Kick']);
    expect(stemTracks.map((t) => t.order)).toEqual([sourceOrder + 1, sourceOrder + 2, sourceOrder + 3]);
    expect(project.playlistTracks[below]!.order).toBe(belowOrder + 3);
    expect(plan.added).toEqual(['vocals', 'bass', 'kick']);
  });

  it('cada clip se replica con su MISMA ventana y el original se mutea, no se borra', () => {
    const { project, trackId, src, clips } = setup();
    // Foto de los originales ANTES: el plan los mutea en el sitio.
    const snapshot = structuredClone(clips);
    const stems = produced(['vocals']);
    const plan = planStemCommands(project, trackId, src.id, stems, { skipSilent: true });
    for (const c of plan.commands) applyCommand(project, c);
    const vocalClips = Object.values(project.clips)
      .filter((c) => c.sampleId === stems[0]!.sample.id)
      .sort((a, b) => a.start - b.start || (a.lane ?? 0) - (b.lane ?? 0));
    expect(vocalClips).toHaveLength(3);
    const keys = ['start', 'length', 'audioOffset', 'audioSourceLength', 'audioGain', 'audioStretch', 'audioPitch', 'fadeIn', 'lane', 'muted'] as const;
    const originals = [...snapshot].sort((a, b) => a.start - b.start || (a.lane ?? 0) - (b.lane ?? 0));
    vocalClips.forEach((copy, i) => {
      for (const k of keys) expect(copy[k], k).toEqual(originals[i]![k]);
    });
    // Originales: siguen ahí y todos muteados.
    for (const c of clips) expect(project.clips[c.id]?.muted).toBe(true);
  });

  it('los stems vacíos no crean pista y el original no se mutea si no entró nada', () => {
    const { project, trackId, src, clips } = setup();
    const plan = planStemCommands(project, trackId, src.id, produced(['vocals', 'kick'], ['vocals', 'kick']), { skipSilent: true });
    expect(plan.added).toEqual([]);
    expect(plan.skipped).toEqual(['vocals', 'kick']);
    for (const c of plan.commands) applyCommand(project, c);
    expect(project.clips[clips[0]!.id]?.muted).toBe(false);
  });

  it('heredan la pista de mixer de la de origen', () => {
    const { project, trackId, src } = setup();
    applyCommand(project, { type: 'patchPlaylistTrack', trackId, patch: { mixerTrack: 0 } });
    project.playlistTracks[trackId]!.mixerTrack = 3;
    const plan = planStemCommands(project, trackId, src.id, produced(['melody']), { skipSilent: true });
    const add = plan.commands.find((c) => c.type === 'addPlaylistTrack');
    expect(add?.type === 'addPlaylistTrack' && add.track.mixerTrack).toBe(3);
  });

  it('aplicado en un batch, deshacer deja el proyecto byte a byte como estaba', () => {
    const { project, trackId, src } = setup();
    const before = serializeProject(project);
    const plan = planStemCommands(project, trackId, src.id, produced(['vocals', 'melody', 'kick', 'snare', 'hats']), { skipSilent: true });
    const inverse = applyCommand(project, { type: 'batch', label: plan.label, commands: plan.commands });
    expect(serializeProject(project)).not.toBe(before);
    applyCommand(project, inverse);
    expect(serializeProject(project)).toBe(before);
  });

  it('origen que ya no existe = error claro', () => {
    const { project, src } = setup();
    expect(() => planStemCommands(project, 'nope', src.id, [], { skipSilent: true })).toThrow(/pista/);
  });
});

describe('letra desde Whisper', () => {
  it('limpia, acota y corta en líneas', () => {
    const t = transcriptFromWords('s1', {
      language: 'es',
      model: 'whisper-small',
      words: [
        { text: ' Yo', start: 0.5, end: 0.7 },
        { text: '  ', start: 0.7, end: 0.8 },
        { text: 'sigo', start: 0.7, end: 1 },
        { text: 'aquí.', start: 1, end: 1.4 },
        { text: 'Otra', start: 3, end: 3.2 },
        { text: 'línea', start: 3.2, end: Number.NaN },
      ],
    });
    expect(t.sampleId).toBe('s1');
    expect(t.language).toBe('es');
    expect(t.words.map((w) => w.text)).toEqual(['Yo', 'sigo', 'aquí.', 'Otra']);
    // Punto final y pausa larga: salto de línea tras «aquí.».
    expect(t.words[2]!.br).toBe(true);
  });

  it('las muestras de una pista, sin repetir y solo las que existen', () => {
    const { project, trackId, src } = setup();
    expect(audioSamplesOfTrack(project, trackId)).toEqual([src.id]);
  });
});

describe('preferencias de IA', () => {
  it('valores raros caen al de fábrica', () => {
    expect(parseAiPrefs({})).toEqual({ whisperModel: 'whisper-small', language: 'es' });
    expect(parseAiPrefs({ aiWhisperModel: 'whisper-base', aiLanguage: null })).toEqual({ whisperModel: 'whisper-base', language: null });
    expect(parseAiPrefs({ aiWhisperModel: 'gpt', aiLanguage: 'xx' })).toEqual({ whisperModel: 'whisper-small', language: 'es' });
  });
  it('tamaños y errores del IPC legibles', () => {
    expect(formatBytes(165_612_636)).toBe('166\u00a0MB');
    expect(formatBytes(1_200_000_000)).toBe('1,2\u00a0GB');
    expect(cleanIpcError(new Error("Error invoking remote method 'ai:separate': Error: Falta descargar"), 'x')).toBe('Falta descargar');
    expect(cleanIpcError('raro', 'fallback')).toBe('fallback');
  });
});
