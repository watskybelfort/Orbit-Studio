/**
 * Dónde cae un audio importado desde Archivo → Importar audio…: se aplica el
 * plan con los comandos de core de verdad y se mira el proyecto resultante.
 */
import { describe, expect, it } from 'vitest';
import { applyCommand, createEmptyProject, newId, setLocale, type Project } from '@orbit/core';
import { BEAT_TRACK_NAME, planBeatImport } from '../src/editors/playlist/beat-import';
import { readSource } from './read-source';

function tracksOf(project: Project) {
  return Object.values(project.playlistTracks)
    .filter((t) => t.arrangementId === project.activeArrangementId)
    .sort((a, b) => a.order - b.order);
}

function addClip(project: Project, trackId: string, start = 0): void {
  applyCommand(project, {
    type: 'addClips',
    clips: [
      {
        id: newId(),
        kind: 'pattern',
        playlistTrackId: trackId,
        start,
        length: 4,
        muted: false,
        patternId: project.patternOrder[0]!,
      },
    ],
  });
}

describe('planBeatImport', () => {
  it('playlist vacía: compás 1 de la primera «Pista N», renombrada a Beat', () => {
    const project = createEmptyProject('Beat');
    const first = tracksOf(project)[0]!;
    const before = tracksOf(project).length;
    const plan = planBeatImport(project, 32);
    expect(plan.startBeat).toBe(0);
    expect(plan.trackId).toBe(first.id);
    expect(plan.trackRenamed).toBe(true);
    for (const c of plan.setup) applyCommand(project, c);
    expect(project.playlistTracks[first.id]!.name).toBe(BEAT_TRACK_NAME);
    expect(tracksOf(project)).toHaveLength(before);
  });

  it('en un proyecto nacido en inglés también entra en la primera («Track 1»)', () => {
    setLocale('en');
    const project = createEmptyProject('Beat');
    setLocale('es');
    const plan = planBeatImport(project, 32);
    expect(plan.trackCreated).toBe(false);
    expect(plan.trackId).toBe(tracksOf(project)[0]!.id);
  });

  it('con clips: cae en el cursor y en una pista libre, sin renombrar nada', () => {
    const project = createEmptyProject('Beat');
    const [a, b] = tracksOf(project);
    addClip(project, a!.id);
    const plan = planBeatImport(project, 16);
    expect(plan.startBeat).toBe(16);
    expect(plan.trackId).toBe(b!.id);
    expect(plan.setup).toEqual([]);
  });

  it('una pista nombrada por el usuario no se toca aunque esté vacía', () => {
    const project = createEmptyProject('Beat');
    const [a, b] = tracksOf(project);
    applyCommand(project, { type: 'patchPlaylistTrack', trackId: a!.id, patch: { name: 'Voz' } });
    const plan = planBeatImport(project, 0);
    expect(plan.trackId).toBe(b!.id);
    for (const c of plan.setup) applyCommand(project, c);
    expect(project.playlistTracks[a!.id]!.name).toBe('Voz');
  });

  it('con clips, una pista vacía con nombre del usuario (la «Voz» preparada) tampoco se usa', () => {
    const project = createEmptyProject('Beat');
    const [a, b, c] = tracksOf(project);
    addClip(project, a!.id);
    applyCommand(project, { type: 'patchPlaylistTrack', trackId: b!.id, patch: { name: 'Voz' } });
    const plan = planBeatImport(project, 16);
    expect(plan.trackId).not.toBe(b!.id);
    if (c) expect(plan.trackId).toBe(c.id);
    for (const cmd of plan.setup) applyCommand(project, cmd);
    expect(project.playlistTracks[b!.id]!.name).toBe('Voz');
  });

  it('la pista nueva va detrás de todas aunque el orden tenga huecos', () => {
    const project = createEmptyProject('Beat');
    const tracks = tracksOf(project);
    for (const t of tracks) addClip(project, t.id);
    const last = tracks.at(-1)!;
    applyCommand(project, { type: 'patchPlaylistTrack', trackId: last.id, patch: { order: last.order + 5 } });
    const plan = planBeatImport(project, 0);
    for (const cmd of plan.setup) applyCommand(project, cmd);
    expect(tracksOf(project).at(-1)!.id).toBe(plan.trackId);
  });

  it('una pista ya llamada Beat se reutiliza tal cual', () => {
    const project = createEmptyProject('Beat');
    const [, b] = tracksOf(project);
    applyCommand(project, { type: 'patchPlaylistTrack', trackId: b!.id, patch: { name: BEAT_TRACK_NAME } });
    const plan = planBeatImport(project, 0);
    expect(plan.trackId).toBe(b!.id);
    expect(plan.setup).toEqual([]);
  });

  it('si todas las pistas tienen algo, crea una nueva al final', () => {
    const project = createEmptyProject('Beat');
    for (const t of tracksOf(project)) addClip(project, t.id);
    const before = tracksOf(project).length;
    const plan = planBeatImport(project, 8);
    expect(plan.trackCreated).toBe(true);
    for (const c of plan.setup) applyCommand(project, c);
    expect(tracksOf(project)).toHaveLength(before + 1);
    expect(tracksOf(project).at(-1)!.id).toBe(plan.trackId);
    expect(plan.startBeat).toBe(8);
  });

  it('un cursor negativo no coloca nada antes del principio', () => {
    const project = createEmptyProject('Beat');
    addClip(project, tracksOf(project)[0]!.id);
    expect(planBeatImport(project, -3).startBeat).toBe(0);
  });
});

describe('Importar audio… usa la tubería del drop', () => {
  it('pasa por el filtro, la copia y addAudioClips, y prepara la pista en el mismo paso de undo', () => {
    const src = readSource('palette/import-audio.ts');
    expect(src).toContain('rejectionReason(file)');
    expect(src).toContain('importTriaged(triage)');
    expect(src).toContain('planBeatImport(store.project, caret)');
    // La pista (crear o renombrar a «Beat») viaja como `setup` y entra en el
    // MISMO dispatch que los clips: un solo Deshacer, nada despachado aparte.
    expect(src).toContain('await addAudioClips(entries, plan.trackId, plan.startBeat, plan.setup)');
    expect(src).not.toContain('store.dispatch(');
    // Ninguna ruta al main: el selector es el input del renderer.
    expect(src).toContain("input.type = 'file'");
  });

  it('lo ofrecen el menú Archivo y la paleta', () => {
    expect(readSource('shell/MenuBar.tsx')).toContain('importAudio: () => void importAudioToPlaylist()');
    expect(readSource('palette/default-commands.ts')).toContain("id: 'archivo.importar-audio'");
  });
});
