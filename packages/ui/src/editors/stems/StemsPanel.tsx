/**
 * Ventana «Separar stems»: parte un audio del proyecto (un beat entero, una
 * mezcla) en voz, melodía, 808/bajo y batería —entera o en kick, snare/clap y
 * hi-hats—, cada stem en su pista debajo de la original.
 *
 * Aquí solo se dibuja y se recogen gestos. El trabajo y su estado viven en
 * `state/stem-separation.ts` (que hace todo en un paso de undo y mutea el
 * original); qué se puede pulsar y qué dice cada fase, en `stems-view.ts`,
 * que se prueba sin DOM.
 */

import { useEffect, useMemo } from 'react';
import { tr } from '@orbit/core';
import { cancelAiDownload, downloadAiModel, formatBytes, loadAiLocal, useAiLocal } from '../../state/ai-local';
import { STEM_LABELS } from '../../state/stem-plan';
import {
  cancelStemSeparation,
  prepareStemSource,
  runStemSeparation,
  setStemSelection,
  useStems,
} from '../../state/stem-separation';
import { audioSamplesOfTrack } from '../../state/transcription';
import { useProject } from '../../state/useProject';
import { aiModelStatus, downloadPercent } from '../../settings/ai-section-model';
import { openSettingsSection } from '../../settings/settings-nav';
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
} from './stems-view';
import './stems.css';

/** Las tres casillas de stems melódicos, en el orden en que salen las pistas. */
const MELODIC_STEMS = ['vocals', 'melody', 'bass'] as const;

export function StemsPanel() {
  const project = useProject();
  const trackId = useStems((s) => s.trackId);
  const sampleId = useStems((s) => s.sampleId);
  const selection = useStems((s) => s.selection);
  const skipSilent = useStems((s) => s.skipSilent);
  const phase = useStems((s) => s.phase);
  const fraction = useStems((s) => s.fraction);
  const error = useStems((s) => s.error);
  const notice = useStems((s) => s.notice);
  const model = useAiLocal((s) => s.models.htdemucs);
  const download = useAiLocal((s) => s.downloads.htdemucs);
  const modelError = useAiLocal((s) => s.errors.htdemucs);
  const modelsLoaded = useAiLocal((s) => s.loaded);
  const desktop = typeof window !== 'undefined' && Boolean(window.orbit?.ai);

  useEffect(() => {
    void loadAiLocal();
  }, []);

  const tracks = useMemo(() => stemTrackOptions(project, trackId), [project, trackId]);
  const trackSampleIds = useMemo(() => (trackId ? audioSamplesOfTrack(project, trackId) : []), [project, trackId]);
  const samples = useMemo(() => stemSampleOptions(project, trackSampleIds), [project, trackSampleIds]);

  const busy = phase !== 'idle';
  const hasSource = hasLiveSource(project, trackId, sampleId, trackSampleIds);
  const source = hasSource ? samples.find((s) => s.id === sampleId) : undefined;
  const trackName = (trackId && project.playlistTracks[trackId]?.name) || '';
  const preview = stemPreview(selection, trackName || 'pista');
  const modelStatus = aiModelStatus(model, download);
  const modelInstalled = model?.installed === true;
  const blocker = separateBlocker({
    desktop,
    modelsLoaded,
    hasSource,
    modelInstalled,
    modelDownloading: modelStatus.kind === 'downloading',
    stemCount: preview.length,
    busy,
  });

  return (
    <div className="stems">
      <div className="stems-body">
        {/* Si falta el modelo va lo primero: es lo único que impide separar y
            bajarlo tarda; que no quede escondido bajo la lista de pistas. */}
        {desktop && modelsLoaded && !modelInstalled && (
          <section className="stems-block stems-model" aria-label={tr('Modelo de separación', 'Separation model')}>
            <h3 className="stems-heading">{tr('Falta el modelo de separación', 'The separation model is missing')}</h3>
            <p className="stems-note">
              {model?.label ?? 'HT-Demucs'}{' '}
              {tr('separa la mezcla en este equipo. Se baja una sola vez', 'separates the mix on this computer. It is downloaded only once')}
              {model && model.bytesTotal > 0 ? ` (${formatBytes(model.bytesTotal)})` : ''}
              {model?.license ? tr(` · licencia ${model.license}`, ` · ${model.license} license`) : ''}.
            </p>
            {modelStatus.kind === 'downloading' && (
              <div className="stems-progress-line">
                <div
                  className="stems-progress"
                  role="progressbar"
                  aria-label={tr('Descarga del modelo', 'Model download')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={downloadPercent(download)}
                >
                  <span className="stems-progress__fill" style={{ width: `${downloadPercent(download)}%` }} />
                </div>
                <span className="stems-progress__text">{modelStatus.label}</span>
              </div>
            )}
            <div className="stems-actions">
              {modelStatus.downloadLabel && (
                <button className="tbtn" onClick={() => void downloadAiModel('htdemucs')}>
                  {modelStatus.downloadLabel}
                </button>
              )}
              {modelStatus.canCancel && (
                <button className="tbtn" onClick={() => void cancelAiDownload('htdemucs')}>
                  {tr('Cancelar', 'Cancel')}
                </button>
              )}
            </div>
            {modelError && (
              <p className="stems-error" role="alert">
                {modelError}
              </p>
            )}
          </section>
        )}
        <section className="stems-block" aria-label={tr('Origen', 'Source')}>
          <h3 className="stems-heading">{tr('Origen', 'Source')}</h3>
          {tracks.length === 0 ? (
            <p className="stems-note">
              {tr(
                'No hay pistas con audio en esta playlist. Lleva el beat o la mezcla a una pista y elígela aquí.',
                'There are no tracks with audio in this Playlist. Put the beat or the mix on a track and pick it here.',
              )}
            </p>
          ) : (
            <div className="stems-row">
              <label className="stems-label" htmlFor="stems-track">
                {tr('Pista', 'Track')}
              </label>
              <select
                id="stems-track"
                className="stems-select"
                value={trackId ?? ''}
                disabled={busy}
                onChange={(e) => {
                  if (e.target.value) prepareStemSource(e.target.value);
                }}
              >
                {!trackId && (
                  <option value="" disabled>
                    {tr('Elige una pista…', 'Pick a track…')}
                  </option>
                )}
                {tracks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {trackId && samples.length > 1 && (
            <div className="stems-row">
              <label className="stems-label" htmlFor="stems-sample">
                Audio
              </label>
              <select
                id="stems-sample"
                className="stems-select"
                value={sampleId ?? ''}
                disabled={busy}
                onChange={(e) => prepareStemSource(trackId, e.target.value)}
              >
                {samples.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {formatDuration(s.duration)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {source && (
            <p className="stems-source">
              <span className="stems-source__name">{source.name}</span>
              <span className="stems-source__dur">{formatDuration(source.duration)}</span>
            </p>
          )}
          {trackId && !hasSource && tracks.length > 0 && (
            <p className="stems-note">{tr('Esa pista ya no tiene audio. Elige otra.', 'That track no longer has audio. Pick another one.')}</p>
          )}
        </section>

        <section className="stems-block" aria-label={tr('Qué stems', 'Which stems')}>
          <h3 className="stems-heading">{tr('Qué separar', 'What to separate')}</h3>
          <div className="stems-checks">
            {MELODIC_STEMS.map((kind) => (
              <label key={kind} className="stems-check">
                <input
                  type="checkbox"
                  checked={selection[kind]}
                  disabled={busy}
                  onChange={(e) => setStemSelection({ [kind]: e.target.checked })}
                />
                {STEM_LABELS[kind]}
              </label>
            ))}
          </div>
          <div className="stems-drums" role="radiogroup" aria-label={tr('Batería', 'Drums')}>
            {DRUM_MODE_OPTIONS.map((o) => (
              <label key={o.value} className={`stems-drum${selection.drums === o.value ? ' selected' : ''}`}>
                <input
                  type="radio"
                  name="stems-drums"
                  value={o.value}
                  checked={selection.drums === o.value}
                  disabled={busy}
                  onChange={() => setStemSelection({ drums: o.value })}
                />
                <span className="stems-drum__name">{o.label}</span>
                <span className="stems-drum__hint">{o.hint}</span>
              </label>
            ))}
          </div>
          <label className="stems-check">
            <input
              type="checkbox"
              checked={skipSilent}
              disabled={busy}
              onChange={(e) => useStems.setState({ skipSilent: e.target.checked })}
            />
            {tr('Omitir stems vacíos', 'Skip empty stems')}
            <span className="stems-check__hint">
              {tr('si un beat no tiene voz, no se crea una pista muda', 'if a beat has no vocals, no silent track is created')}
            </span>
          </label>
          {preview.length > 0 ? (
            <div className="stems-preview">
              <p className="stems-note">
                {preview.length === 1
                  ? tr('Se creará 1 pista debajo de la original:', '1 track will be created below the original:')
                  : tr(
                      `Se crearán ${preview.length} pistas debajo de la original:`,
                      `${preview.length} tracks will be created below the original:`,
                    )}
              </p>
              <ul className="stems-preview__list">
                {preview.map((row) => (
                  <li key={row.kind}>{row.trackName}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="stems-note">{tr('Marca al menos un stem.', 'Check at least one stem.')}</p>
          )}
        </section>

      </div>

      <footer className="stems-foot">
        {busy ? (
          <div className="stems-progress-line" aria-live="polite">
            <div
              className="stems-progress"
              role="progressbar"
              aria-label={STEM_PHASE_TEXT[phase]}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(fraction * 100)}
            >
              <span className="stems-progress__fill" style={{ width: `${Math.round(fraction * 100)}%` }} />
            </div>
            <span className="stems-progress__text">
              {STEM_PHASE_TEXT[phase]} · {percentText(fraction)}
            </span>
            <button className="tbtn" onClick={() => void cancelStemSeparation()}>
              {tr('Cancelar', 'Cancel')}
            </button>
          </div>
        ) : (
          <>
            {notice && (
              <p className="stems-notice" role="status">
                {notice} {tr('Ctrl+Z lo deshace todo de una vez.', 'Ctrl+Z undoes it all at once.')}
              </p>
            )}
            {error && (
              <p className="stems-error" role="alert">
                {error}
              </p>
            )}
            <div className="stems-actions">
              <button
                className="stems-primary"
                disabled={blocker !== null}
                title={blocker ?? undefined}
                onClick={() => void runStemSeparation()}
              >
                {tr('Separar', 'Separate')}
              </button>
              <button className="tbtn" onClick={() => openSettingsSection('ai')}>
                {tr('Ajustes de IA…', 'AI settings…')}
              </button>
              {blocker && <span className="stems-blocker">{blocker}</span>}
            </div>
          </>
        )}
        <p className="stems-privacy">
          {tr('Todo se procesa en este equipo; el audio no sale de aquí.', 'Everything is processed on this computer; the audio never leaves it.')}
        </p>
      </footer>
    </div>
  );
}
