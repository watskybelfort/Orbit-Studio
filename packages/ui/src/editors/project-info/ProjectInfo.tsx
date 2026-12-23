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
import { PopupButton } from '../../kit';
import { useCollabStore } from '../../collab/collab-state';
import { canSaveGenre } from '../../collab/room-accepts';
import { store } from '../../state/app';
import { useLastBeat } from '../../state/last-beat';
import { useProject } from '../../state/useProject';
import './project-info.css';

export function ProjectInfo() {
  const project = useProject();
  const lastBeat = useLastBeat((s) => s.beat);
  // Quién hay en la sala cambia `canSaveGenre`.
  useCollabStore((s) => s.roomVersion);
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
      <div className="pinfo-list">
        <label className="pinfo-field">
          <span>{tr('Título', 'Title')}</span>
          <input
            value={project.meta.title}
            placeholder={tr('Sin título', 'Untitled')}
            onChange={(e) => setMeta({ title: e.target.value })}
          />
        </label>
        <label className="pinfo-field">
          <span>{tr('Autor', 'Author')}</span>
          <input
            value={project.meta.author}
            placeholder={tr('Tú', 'You')}
            onChange={(e) => setMeta({ author: e.target.value })}
          />
        </label>
        <label className="pinfo-field">
          <span>{tr('Género', 'Genre')}</span>
          <PopupButton
            label={tr('Género', 'Genre')}
            wide
            classic=""
            value={genre ?? ''}
            disabled={genreLocked && tr('Alguien de la sala tiene una versión anterior de Orbit que no sabe guardarlo', 'Someone in the room has an older version of Orbit that can’t save it')}
            title={tr('Decide el Orbit Tune que se pone solo y cómo se masteriza', 'Sets the automatic Orbit Tune and how it’s mastered')}
            options={[{ value: '', label: tr('Sin elegir', 'Not set') }, ...PROJECT_GENRES.map((g) => ({ value: g, label: GENRE_PRESETS[g].name }))]}
            onChange={(g) => setMeta({ genre: (g || undefined) as ProjectGenre | undefined })}
          />
        </label>
        <label className="pinfo-field pinfo-notes">
          <span>{tr('Notas', 'Notes')}</span>
          <textarea
            value={project.meta.comments}
            placeholder={tr('Ideas, qué falta, referencias…', 'Ideas, what’s missing, references…')}
            rows={5}
            onChange={(e) => setMeta({ comments: e.target.value })}
          />
        </label>
      </div>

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
        <Stat label={tr('Sonidos', 'Samples')} value={stats.samples} />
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
