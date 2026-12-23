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
import { tr, trCount } from '@orbit/core';
import { Button, EmptyState, Form, ListGroup, ListRow, PopupButton, Progress, Segmented, SwitchRow } from '../../kit';
import { useUiStyle } from '../../kit/use-ui-style';
import { IconSpark, IconWave } from '../../icons';
import { importAudioToPlaylist } from '../../palette/import-audio';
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
  type StemPreviewRow,
} from './stems-view';
import './stems.css';

/** Las tres casillas de stems melódicos, en el orden en que salen las pistas. */
const MELODIC_STEMS = ['vocals', 'melody', 'bass'] as const;

export function StemsPanel() {
  const soft = useUiStyle() === 'soft';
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

  const row = { row: 'stems-row', label: 'stems-label' };
  const block = { title: 'stems-heading', note: 'stems-note', box: 'stems-block' };
  const bar = { track: 'stems-progress', fill: 'stems-progress__fill' };
  const missing = desktop && modelsLoaded && !modelInstalled;
  const size = model && model.bytesTotal > 0 ? formatBytes(model.bytesTotal) : '';

  // Con el modelo por bajar, el botón lleno es el de bajarlo: es lo que toca.
  const separate = (
    <Button
      look={missing ? 'gray' : 'fill'}
      size="lg"
      classic="stems-primary"
      disabled={blocker !== null}
      title={blocker ?? undefined}
      onClick={() => void runStemSeparation()}
    >
      {tr('Separar', 'Separate')}
    </Button>
  );
  const aiSettings = (
    <Button size="lg" classic="tbtn" onClick={() => openSettingsSection('ai')}>
      {tr('Ajustes de IA…', 'AI settings…')}
    </Button>
  );
  const cancel = (
    <Button size="lg" classic="tbtn" onClick={() => void cancelStemSeparation()}>
      {tr('Cancelar', 'Cancel')}
    </Button>
  );
  const working = busy && (
    <div className={soft ? 'stems-working' : 'stems-progress-line'} aria-live="polite">
      <Progress label={STEM_PHASE_TEXT[phase]} value={fraction} classic={bar} />
      <span className={soft ? 'o-say' : 'stems-progress__text'}>
        {STEM_PHASE_TEXT[phase]} · {percentText(fraction)}
      </span>
      {!soft && cancel}
    </div>
  );
  const said = !busy && (
    <>
      {notice && (
        <p className={soft ? 'o-say' : 'stems-notice'} role="status">
          {notice} {tr('Ctrl+Z lo deshace todo de una vez.', 'Ctrl+Z undoes it all at once.')}
        </p>
      )}
      {error && (
        <p className={soft ? 'o-say' : 'stems-error'} data-kind="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
  const privacy = (
    <p className={soft ? 'o-say' : 'stems-privacy'}>
      {tr('Todo se procesa en este equipo; el audio no sale de aquí.', 'Everything is processed on this computer; the audio never leaves it.')}
    </p>
  );

  const downloadButton = modelStatus.downloadLabel && (
    <Button look="fill" classic="tbtn" onClick={() => void downloadAiModel('htdemucs')}>
      {soft ? tr('Descargar', 'Download') : modelStatus.downloadLabel}
    </Button>
  );
  const cancelDownload = modelStatus.canCancel && (
    <Button classic="tbtn" onClick={() => void cancelAiDownload('htdemucs')}>
      {tr('Cancelar', 'Cancel')}
    </Button>
  );
  const downloading = modelStatus.kind === 'downloading' && (
    <div className="stems-progress-line">
      <Progress label={tr('Descarga del modelo', 'Model download')} value={downloadPercent(download) / 100} classic={bar} />
      <span className="stems-progress__text">{modelStatus.label}</span>
    </div>
  );
  const modelNote = (
    <>
      {model?.label ?? 'HT-Demucs'}{' '}
      {tr('separa la mezcla en este equipo. Se baja una sola vez', 'separates the mix on this computer. It is downloaded only once')}
      {size && !soft ? ` (${size})` : ''}
      {model?.license ? tr(` · licencia ${model.license}`, ` · ${model.license} license`) : ''}.
    </>
  );

  return (
    <Form
      above={
        <>
          {working}
          {said}
          {soft && blocker && !busy && !missing && <p className="o-say">{blocker}</p>}
          {privacy}
        </>
      }
      start={!busy && aiSettings}
      end={busy ? cancel : separate}
      classic={{
        panel: 'stems',
        body: 'stems-body',
        foot: (
          <footer className="stems-foot">
            {working}
            {said}
            {!busy && (
              <div className="stems-actions">
                {separate}
                {aiSettings}
                {blocker && <span className="stems-blocker">{blocker}</span>}
              </div>
            )}
            {privacy}
          </footer>
        ),
      }}
    >
      {/* Si falta el modelo va lo primero: es lo único que impide separar y
          bajarlo tarda; que no quede escondido bajo la lista de pistas. */}
      {missing &&
        (soft ? (
          <ListGroup note={modelNote} error={modelError}>
            <ListRow
              tile={<IconSpark size={20} />}
              label={
                size ? tr(`Falta el modelo (${size}, una vez)`, `The model is missing (${size}, once)`) : tr('Falta el modelo de separación', 'The separation model is missing')
              }
            >
              {downloadButton}
              {cancelDownload}
            </ListRow>
            {downloading && <div className="o-cell">{downloading}</div>}
          </ListGroup>
        ) : (
          <section className="stems-block stems-model" aria-label={tr('Modelo de separación', 'Separation model')}>
            <h3 className="stems-heading">{tr('Falta el modelo de separación', 'The separation model is missing')}</h3>
            <p className="stems-note">{modelNote}</p>
            {downloading}
            <div className="stems-actions">
              {downloadButton}
              {cancelDownload}
            </div>
            {modelError && (
              <p className="stems-error" role="alert">
                {modelError}
              </p>
            )}
          </section>
        ))}

      <ListGroup
        title={tr('Origen', 'Source')}
        classic={block}
        note={trackId && !hasSource && tracks.length > 0 ? tr('Esa pista ya no tiene audio. Elige otra.', 'That track no longer has audio. Pick another one.') : undefined}
      >
        {tracks.length > 0 ? (
          <ListRow label={tr('Pista', 'Track')} classic={row}>
            <PopupButton
              id="stems-track"
              label={tr('Pista', 'Track')}
              search={tr('Buscar pista', 'Search tracks')}
              classic="stems-select"
              value={trackId ?? ''}
              disabled={busy}
              options={[
                ...(trackId ? [] : [{ value: '', label: tr('Elige una pista…', 'Pick a track…'), disabled: true }]),
                ...tracks.map((t) => ({ value: t.id, label: t.name })),
              ]}
              onChange={(id) => id && prepareStemSource(id)}
            />
          </ListRow>
        ) : soft ? (
          <EmptyState
            icon={<IconWave size={32} />}
            title={tr('No hay ninguna pista con audio', 'No track has audio yet')}
            actions={
              <Button look="tint" onClick={() => void importAudioToPlaylist()}>
                {tr('Importar audio…', 'Import audio…')}
              </Button>
            }
          >
            {tr('Trae el beat o la mezcla que quieras separar.', 'Bring in the beat or mix you want to separate.')}
          </EmptyState>
        ) : (
          <p className="stems-note">
            {tr(
              'No hay pistas con audio en esta playlist. Lleva el beat o la mezcla a una pista y elígela aquí.',
              'There are no tracks with audio in this Playlist. Put the beat or the mix on a track and pick it here.',
            )}
          </p>
        )}
        {trackId && samples.length > 1 && (
          <ListRow label="Audio" classic={row}>
            <PopupButton
              id="stems-sample"
              label="Audio"
              search={tr('Buscar audio', 'Search audio')}
              classic="stems-select"
              value={sampleId ?? ''}
              disabled={busy}
              options={samples.map((s) => ({ value: s.id, label: `${s.name} · ${formatDuration(s.duration)}` }))}
              onChange={(id) => prepareStemSource(trackId, id)}
            />
          </ListRow>
        )}
        {source && (
          <p className={soft ? 'o-cell stems-from' : 'stems-source'}>
            <span className="stems-source__name" title={source.name}>{source.name}</span>
            <span className="stems-source__dur">{formatDuration(source.duration)}</span>
          </p>
        )}
      </ListGroup>

      {soft ? (
        <ListGroup title={tr('Qué separar', 'What to separate')}>
          {MELODIC_STEMS.map((kind) => (
            <SwitchRow
              key={kind}
              label={STEM_LABELS[kind]}
              checked={selection[kind]}
              disabled={busy}
              onChange={(on) => setStemSelection({ [kind]: on })}
            />
          ))}
          <ListRow label={tr('Batería', 'Drums')} wide>
            <Segmented
              label={tr('Batería', 'Drums')}
              wide
              value={selection.drums}
              disabled={busy}
              options={DRUM_MODE_OPTIONS.map((o) => ({ value: o.value, label: o.short, title: o.hint }))}
              onChange={(drums) => setStemSelection({ drums })}
            />
          </ListRow>
          <SwitchRow
            label={tr('Omitir los vacíos', 'Skip the empty ones')}
            detail={tr('Si un beat no tiene voz, no se crea una pista muda', 'If a beat has no vocals, no silent track is created')}
            checked={skipSilent}
            disabled={busy}
            onChange={(on) => useStems.setState({ skipSilent: on })}
          />
        </ListGroup>
      ) : (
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
          <StemPreview rows={preview} />
        </section>
      )}
      {soft && <StemPreview rows={preview} />}
    </Form>
  );
}

/** Las pistas que van a salir, con el nombre que llevarán. */
function StemPreview({ rows }: { rows: readonly StemPreviewRow[] }) {
  const soft = useUiStyle() === 'soft';
  if (rows.length === 0) return <p className={soft ? 'o-grp__note' : 'stems-note'}>{tr('Marca al menos un stem.', 'Check at least one stem.')}</p>;
  if (soft) {
    return (
      <ListGroup bare title={trCount(rows.length, 'pista nueva', 'pistas nuevas', 'new track', 'new tracks')} note={tr('Salen debajo de la original.', 'They land below the original.')}>
        <ul className="stems-out">
          {rows.map((row) => (
            <li key={row.kind} title={row.trackName}>{row.trackName}</li>
          ))}
        </ul>
      </ListGroup>
    );
  }
  return (
    <div className="stems-preview">
      <p className="stems-note">
        {rows.length === 1
          ? tr('Se creará 1 pista debajo de la original:', '1 track will be created below the original:')
          : tr(`Se crearán ${rows.length} pistas debajo de la original:`, `${rows.length} tracks will be created below the original:`)}
      </p>
      <ul className="stems-preview__list">
        {rows.map((row) => (
          <li key={row.kind}>{row.trackName}</li>
        ))}
      </ul>
    </div>
  );
}
