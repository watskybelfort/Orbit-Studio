/**
 * Info del proyecto: título, autor y notas, más el recuento de lo que hay
 * dentro y la duración estimada.
 *
 * El título no es decorativo — es el nombre con el que se guarda el `.orbit`
 * y el que usa el export para nombrar el WAV, así que conviene tenerlo a mano
 * y no enterrado en un diálogo de guardado.
 */

import { useMemo } from 'react';
import { PROJECT_GENRES, formatUnit, tr, type ProjectGenre, type ProjectMeta } from '@orbit/core';
import { GENRE_PRESETS, songGenre } from '@orbit/sound-library';
import { useCollabStore } from '../../collab/collab-state';
import { canSaveGenre } from '../../collab/room-accepts';
import { store } from '../../state/app';
import { useLastBeat } from '../../state/last-beat';
import { useProject } from '../../state/useProject';
import './project-info.css';

export function ProjectInfo() {
  const project = useProject();
  const lastBeat = useLastBeat((s) => s.beat);
  // Entrar o salir de una sala cambia `canSaveGenre`.
  useCollabStore((s) => s.phase);
  const genreLocked = !canSaveGenre();
  // Lo guardado, si se puede guardar: un beat hecho en la sala no lo está.
  const genre = genreLocked ? songGenre(project, lastBeat) : project.meta.genre;

  const stats = useMemo(() => {
    const clips = Object.values(project.clips);
    const tracks = Object.values(project.playlistTracks).filter(
      (t) => t.arrangementId === project.activeArrangementId,
    );
    let notes = 0;
    for (const pattern of Object.values(project.patterns)) {
      for (const list of Object.values(pattern.notes)) notes += list.length;
    }
    const endBeat = clips.reduce((max, c) => Math.max(max, c.start + c.length), 0);
    const seconds = (endBeat * 60) / Math.max(1, project.tempo);
    const usedEffects = project.mixer.reduce(
      (n, t) => n + t.slots.filter((s) => s !== null).length,
      0,
    );
    return {
      channels: project.channelOrder.length,
      patterns: project.patternOrder.length,
      clips: clips.length,
      tracks: tracks.length,
      notes,
      samples: Object.keys(project.samples).length,
      lfos: Object.keys(project.lfos).length,
      effects: usedEffects,
      arrangements: project.arrangementOrder.length,
      duration: seconds,
    };
  }, [project]);

  const setMeta = (patch: Partial<ProjectMeta>) => {
    // Una mergeKey por CAMPO, no `'meta'` a secas: escribir el título y el
    // autor con menos de 800 ms de diferencia (la ventana de fusión del store)
    // fundía las dos ráfagas en una, y su inverso solo devolvía UNO de los dos
    // campos. Mismo criterio que `SendMenu.patch` (ver `send-merge.test.ts`).
    const fields = Object.keys(patch).sort().join('+');
    store.dispatch(
      { type: 'setMeta', patch },
      { label: tr('Info del proyecto', 'Project info'), mergeKey: `meta:${fields}` },
    );
  };

  return (
    <div className="pinfo">
      <label className="pinfo-field">
        {tr('Título', 'Title')}
        <input
          value={project.meta.title}
          placeholder={tr('Sin título', 'Untitled')}
          onChange={(e) => setMeta({ title: e.target.value })}
        />
      </label>
      <label className="pinfo-field">
        {tr('Autor', 'Author')}
        <input
          value={project.meta.author}
          placeholder={tr('Tú', 'You')}
          onChange={(e) => setMeta({ author: e.target.value })}
        />
      </label>
      <label className="pinfo-field">
        {tr('Género', 'Genre')}
        <select
          value={genre ?? ''}
          disabled={genreLocked}
          title={
            genreLocked
              ? tr('En una sala lo pone el beat que compongas: hay versiones que no saben guardarlo', 'In a room it comes from the beat you compose: some versions can’t save it')
              : tr('Decide el Autotune que se pone solo y cómo se masteriza', 'Sets the automatic Autotune and how it’s mastered')
          }
          onChange={(e) => setMeta({ genre: (e.target.value || undefined) as ProjectGenre | undefined })}
        >
          <option value="">{tr('Sin elegir', 'Not set')}</option>
          {PROJECT_GENRES.map((g) => (
            <option key={g} value={g}>{GENRE_PRESETS[g].name}</option>
          ))}
        </select>
      </label>
      <label className="pinfo-field pinfo-notes">
        {tr('Notas', 'Notes')}
        <textarea
          value={project.meta.comments}
          placeholder={tr('Ideas, qué falta, referencias…', 'Ideas, what’s missing, references…')}
          rows={5}
          onChange={(e) => setMeta({ comments: e.target.value })}
        />
      </label>

      <div className="pinfo-stats">
        <Stat label={tr('Duración', 'Length')} value={formatDuration(stats.duration)} />
        <Stat label="Tempo" value={formatUnit(project.tempo, 'BPM', 1, { trim: true })} />
        <Stat label={tr('Compás', 'Time sig.')} value={`${project.timeSig.num}/${project.timeSig.den}`} />
        <Stat label={tr('Canales', 'Channels')} value={stats.channels} />
        <Stat label={tr('Patrones', 'Patterns')} value={stats.patterns} />
        <Stat label={tr('Notas', 'Notes')} value={stats.notes} />
        <Stat label={tr('Pistas', 'Tracks')} value={stats.tracks} />
        <Stat label="Clips" value={stats.clips} />
        <Stat label={tr('Arreglos', 'Arrangements')} value={stats.arrangements} />
        <Stat label={tr('Efectos', 'Effects')} value={stats.effects} />
        <Stat label="LFOs" value={stats.lfos} />
        <Stat label="Samples" value={stats.samples} />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="pinfo-stat">
      <span className="pinfo-stat-value">{value}</span>
      <span className="pinfo-stat-label">{label}</span>
    </div>
  );
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '—';
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds - m * 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
