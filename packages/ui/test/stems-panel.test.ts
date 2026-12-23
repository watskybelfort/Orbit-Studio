import { readFileSync } from 'node:fs';
import { createEmptyProject, createPlaylistTrack, newId, type Clip, type Project } from '@orbit/core';
import { describe, expect, it } from 'vitest';
import {
  DRUM_MODE_OPTIONS,
  STEM_PHASE_TEXT,
  formatDuration,
  hasLiveSource,
  percentText,
  separateBlocker,
  stemPreview,
  stemSampleOptions,
  stemTrackOptions,
  type SeparateGate,
} from '../src/editors/stems/stems-view';
import { planStemCommands, type StemSelection } from '../src/state/stem-plan';

function audioClip(project: Project, trackId: string, sampleId: string, start = 0): Clip {
  const clip: Clip = { id: newId(), kind: 'audio', playlistTrackId: trackId, start, length: 16, muted: false, sampleId };
  project.clips[clip.id] = clip;
  return clip;
}

function addSample(project: Project, name: string, duration: number): string {
  const id = newId();
  project.samples[id] = { id, name, path: `recording:${name}.wav`, hash: id, duration };
  return id;
}

function tracksInOrder(project: Project) {
  return Object.values(project.playlistTracks).sort((a, b) => a.order - b.order);
}

const READY: SeparateGate = {
  desktop: true,
  modelsLoaded: true,
  hasSource: true,
  modelInstalled: true,
  modelDownloading: false,
  stemCount: 6,
  busy: false,
};

describe('ventana de stems: botón Separar', () => {
  it('con todo listo se puede pulsar', () => {
    expect(separateBlocker(READY)).toBeNull();
  });

  it('cada carencia lo bloquea con su motivo dicho', () => {
    expect(separateBlocker({ ...READY, desktop: false })).toMatch(/app de escritorio/);
    expect(separateBlocker({ ...READY, hasSource: false })).toMatch(/pista con audio/);
    expect(separateBlocker({ ...READY, modelsLoaded: false })).toMatch(/Comprobando/);
    expect(separateBlocker({ ...READY, modelInstalled: false })).toMatch(/Descarga primero/);
    expect(separateBlocker({ ...READY, modelInstalled: false, modelDownloading: true })).toMatch(/termine de bajar/);
    expect(separateBlocker({ ...READY, stemCount: 0 })).toMatch(/al menos un stem/);
    expect(separateBlocker({ ...READY, busy: true })).toMatch(/en curso/);
  });

  it('el motivo sigue el orden en que se resuelve: primero el origen, luego el modelo, luego la selección', () => {
    const nothing: SeparateGate = { ...READY, hasSource: false, modelInstalled: false, stemCount: 0 };
    expect(separateBlocker(nothing)).toMatch(/pista con audio/);
    expect(separateBlocker({ ...nothing, hasSource: true })).toMatch(/Descarga primero/);
    expect(separateBlocker({ ...nothing, hasSource: true, modelInstalled: true })).toMatch(/al menos un stem/);
  });
});

describe('ventana de stems: fases y números', () => {
  it('cada fase de trabajo tiene el texto que se pidió', () => {
    expect(STEM_PHASE_TEXT.decoding).toBe('Leyendo el audio');
    expect(STEM_PHASE_TEXT.separating).toBe('Separando con IA');
    expect(STEM_PHASE_TEXT.splitting).toBe('Partiendo la batería');
    expect(STEM_PHASE_TEXT.saving).toBe('Guardando stems');
  });

  it('el porcentaje se recorta a 0..100 y aguanta valores rotos', () => {
    expect(percentText(0.424)).toBe('42\u00a0%');
    expect(percentText(1.3)).toBe('100\u00a0%');
    expect(percentText(-1)).toBe('0\u00a0%');
    expect(percentText(Number.NaN)).toBe('0\u00a0%');
  });

  it('la duración se lee como reloj', () => {
    expect(formatDuration(187.4)).toBe('3:07');
    expect(formatDuration(59.6)).toBe('1:00');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(0)).toBe('—');
    expect(formatDuration(Number.NaN)).toBe('—');
  });

  it('la batería ofrece exactamente partir / entera / sin, en ese orden', () => {
    expect(DRUM_MODE_OPTIONS.map((o) => o.value)).toEqual(['split', 'whole', 'none']);
    expect(DRUM_MODE_OPTIONS[0]!.label).toBe('Partir en Kick, Snare/Clap y Hi-hats');
  });
});

describe('ventana de stems: vista previa de pistas', () => {
  it('todo marcado con la batería partida: seis pistas de voz a hi-hats', () => {
    const sel: StemSelection = { vocals: true, melody: true, bass: true, drums: 'split' };
    expect(stemPreview(sel, 'Beat').map((r) => r.trackName)).toEqual([
      'Voz · Beat',
      'Melodía · Beat',
      '808 / Bajo · Beat',
      'Kick · Beat',
      'Snare / Clap · Beat',
      'Hi-hats · Beat',
    ]);
  });

  it('batería entera o sin batería cambian solo esa parte', () => {
    expect(stemPreview({ vocals: false, melody: false, bass: true, drums: 'whole' }, 'B').map((r) => r.kind)).toEqual(['bass', 'drums']);
    expect(stemPreview({ vocals: false, melody: false, bass: false, drums: 'none' }, 'B')).toEqual([]);
  });

  it('los nombres coinciden con los de las pistas que crea de verdad planStemCommands', () => {
    const project = createEmptyProject();
    const track = tracksInOrder(project)[0]!;
    const sampleId = addSample(project, 'beat', 120);
    audioClip(project, track.id, sampleId);
    const sel: StemSelection = { vocals: true, melody: false, bass: true, drums: 'split' };
    const rows = stemPreview(sel, track.name);
    const produced = rows.map((r) => ({
      kind: r.kind,
      silent: false,
      sample: { id: newId(), name: r.kind, path: `recording:${r.kind}.wav`, hash: r.kind, duration: 120 },
    }));
    const plan = planStemCommands(project, track.id, sampleId, produced, { skipSilent: true });
    const names = plan.commands.flatMap((c) => (c.type === 'addPlaylistTrack' ? [c.track.name] : []));
    expect(names).toEqual(rows.map((r) => r.trackName));
  });
});

describe('ventana de stems: origen', () => {
  it('solo ofrece pistas del arrangement activo que tienen audio, en orden de playlist', () => {
    const project = createEmptyProject();
    const [t0, t1, t2] = tracksInOrder(project);
    const beat = addSample(project, 'beat', 100);
    audioClip(project, t2!.id, beat);
    audioClip(project, t0!.id, beat);
    // Clip de audio cuyo sample ya no existe: no cuenta.
    audioClip(project, t1!.id, 'fantasma');
    expect(stemTrackOptions(project, null).map((t) => t.id)).toEqual([t0!.id, t2!.id]);
  });

  it('una pista de otro arrangement solo aparece si es la ya elegida', () => {
    const project = createEmptyProject();
    const otherArr = newId();
    project.arrangements[otherArr] = { id: otherArr, name: 'B' };
    const other = createPlaylistTrack(otherArr, 0, 'Otra');
    project.playlistTracks[other.id] = other;
    audioClip(project, other.id, addSample(project, 'x', 10));
    expect(stemTrackOptions(project, null).map((t) => t.id)).not.toContain(other.id);
    expect(stemTrackOptions(project, other.id).map((t) => t.id)).toContain(other.id);
  });

  it('los audios de la pista llevan nombre y duración, y se saltan ids muertos', () => {
    const project = createEmptyProject();
    const a = addSample(project, 'Beat final', 187);
    expect(stemSampleOptions(project, [a, 'muerto'])).toEqual([{ id: a, name: 'Beat final', duration: 187 }]);
  });

  it('el origen deja de valer si la pista, el sample o el clip desaparecen', () => {
    const project = createEmptyProject();
    const track = tracksInOrder(project)[0]!;
    const s = addSample(project, 'beat', 10);
    expect(hasLiveSource(project, track.id, s, [s])).toBe(true);
    expect(hasLiveSource(project, track.id, s, [])).toBe(false);
    expect(hasLiveSource(project, null, s, [s])).toBe(false);
    expect(hasLiveSource(project, 'borrada', s, [s])).toBe(false);
    delete project.samples[s];
    expect(hasLiveSource(project, track.id, s, [s])).toBe(false);
  });
});

describe('ventana de stems: el componente', () => {
  const src = readFileSync(new URL('../src/editors/stems/StemsPanel.tsx', import.meta.url), 'utf8');

  it('carga el estado de la IA local al montarse', () => {
    expect(src).toMatch(/useEffect\(\(\) => \{\s*void loadAiLocal\(\);\s*\}, \[\]\);/);
  });

  it('el botón Separar se deshabilita con el mismo motivo que enseña', () => {
    expect(src).toContain('disabled={blocker !== null}');
    expect(src).toContain('onClick={() => void runStemSeparation()}');
  });

  it('no muta el proyecto por su cuenta: todo pasa por state/stem-separation', () => {
    expect(src).not.toMatch(/store\.dispatch|\.apply\(/);
  });

  it('dice que el audio no sale del equipo y que Ctrl+Z lo deshace', () => {
    expect(src).toContain('Todo se procesa en este equipo; el audio no sale de aquí.');
    expect(src).toContain('Ctrl+Z');
  });

  it('manda a Ajustes → IA local', () => {
    expect(src).toContain("openSettingsSection('ai')");
  });
});
