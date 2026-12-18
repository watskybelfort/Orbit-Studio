import { beatsInBar, tr, type Project } from '@orbit/core';
/**
 * Panel de Export/Render: elige qué y cómo, abre el diálogo de guardado y deja
 * que `run-export.ts` haga el trabajo (render offline con el mismo kernel que
 * suena en vivo + escritura por el puente de Electron).
 *
 * Tres fuentes: la canción entera, un patrón suelto o **la selección de la
 * playlist** (la región marcada en la regla, la misma del loop del transporte).
 *
 * El último export queda guardado: el botón "Repetir" —y el atajo Ctrl+E, que
 * llama a `repeatLastExport()`— lo repiten sin diálogo con sufijo incremental.
 * Y el panel ARRANCA con esas opciones (antes volvía a las de fábrica en cada
 * apertura y había que remarcar las casillas).
 *
 * Arriba, tres tarjetas por destino (`export-presets.ts`): Streaming, Seguir
 * en FL y Demo MP3. Solo rellenan opciones; el detalle sigue en «Opciones
 * avanzadas». Antes de renderizar se ve el loudness medido del master y qué
 * va a pasar con él. El botón Exportar va fijo abajo: ya no queda escondido
 * debajo de la lista de formatos.
 *
 * v0.1: el render corre en el hilo del renderer; antes de cada tramo
 * bloqueante se cede un frame para que la UI pinte el estado "Renderizando…".
 */

import { useEffect, useMemo, useState } from 'react';
import { compileProject, type WavDepth } from '@orbit/engine';
import { planStemTargets } from './stem-targets';
import { useRecorderStore } from '../state/recorder';
import { acquireLiveLoudness, useLiveLoudness } from '../state/live-loudness';
import {
  EXPORT_PRESETS,
  exportPreset,
  initialExportOptions,
  loudnessHint,
  matchPreset,
  measurementFor,
  pickMeasurement,
  presetOptions,
} from './export-presets';
import { cancelLoudnessMeasure, measureProjectLoudness, type OfflineLoudness } from './measure-loudness';
import {
  cancelExport,
  ExportCancelledError,
  fileNameOf,
  loadLastExport,
  nextExportPath,
  rememberExport,
  repeatLastExport,
  runExport,
  SAMPLE_RATES,
  suggestedExportName,
  useLastExportStore,
  usedMixerTracks,
  type ExportCancelledSummary,
  type ExportOptions,
  type ExportSummary,
} from './run-export';
import { store } from '../state/app';
import { useProject } from '../state/useProject';
import { useUiStore } from '../state/ui';
import './export.css';

type ExportStatus =
  | { kind: 'idle' }
  | { kind: 'busy'; label: string }
  | { kind: 'done'; summary: ExportSummary }
  | { kind: 'cancelled'; partial: ExportCancelledSummary }
  | { kind: 'error'; message: string };

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

/** Beat → compás legible (1-based, como la regla de la playlist). */
function barOf(beat: number, beatsPerBar: number): string {
  return (beat / beatsPerBar + 1).toFixed(beat % beatsPerBar === 0 ? 0 : 2);
}

// ── Panel ────────────────────────────────────────────────────────────────────

/** Pausa antes de medir el tema offline: una ráfaga de ediciones mide una vez. */
const MEASURE_DEBOUNCE_MS = 400;

export function ExportPanel() {
  const project = useProject();
  const activePatternId = useUiStore((s) => s.activePatternId);
  const loopRegion = useUiStore((s) => s.loopRegion);
  const lastExport = useLastExportStore((s) => s.last);

  // `null` = el usuario aún no tocó nada: las opciones son las del último
  // export (o el preajuste de fábrica), y siguen a `lastExport` cuando
  // settings.json termina de leerse. Al primer cambio pasan a ser suyas.
  const [userOpts, setUserOpts] = useState<ExportOptions | null>(null);
  const opts = userOpts ?? initialExportOptions(lastExport);
  const [status, setStatus] = useState<ExportStatus>({ kind: 'idle' });
  // Distinto de `status`: una vez pedida la cancelación se deshabilita el
  // botón (no tiene sentido pedirla dos veces) mientras se espera a que el
  // checkpoint en curso —o el worker, si `cancelExport` lo tiró— la note.
  const [cancelling, setCancelling] = useState(false);

  // El último export vive en settings.json: se lee una vez para poder ofrecer
  // "Repetir" nada más abrir el panel.
  useEffect(() => {
    void loadLastExport();
  }, []);

  // Medidor del master mientras el panel está abierto (préstamo con recuento,
  // igual que el Mixer): si suena la canción con Exportar delante, el aviso de
  // loudness se actualiza solo. Si sonó antes con el Mixer, queda la última.
  useEffect(() => acquireLiveLoudness(), []);
  // `project` (arriba) re-pinta al reemplazar el proyecto, así que leer aquí
  // `store.historyEpoch` está al día: una medida de otra canción no se enseña.
  const liveMeasured = measurementFor(useLiveLoudness((s) => s.lastMeasured), store.historyEpoch);

  const set = <K extends keyof ExportOptions>(key: K, value: ExportOptions[K]): void => {
    setUserOpts((o) => ({ ...(o ?? opts), [key]: value }));
  };
  const activePreset = matchPreset(opts);
  // Plegadas salvo que el usuario las abra o que ninguna tarjeta coincida.
  // Con estado propio (sincronizado por `onToggle`), no con `open` derivado
  // solo de `activePreset`: así, al volver a coincidir con una tarjeta
  // mientras se edita una casilla, el bloque NO se cierra bajo el cursor.
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const isDesktop = typeof window !== 'undefined' && !!window.orbit;
  const busy = status.kind === 'busy';
  // Mientras la toma se está guardando todavía no está en el proyecto: un
  // export ahora saldría sin la voz recién grabada y sin avisar.
  const recording = useRecorderStore((s) => s.phase !== 'idle');

  const patternOptions = useMemo(
    () => project.patternOrder.filter((id) => project.patterns[id]),
    [project],
  );
  const selectedPattern =
    (opts.patternId && project.patterns[opts.patternId] ? opts.patternId : null) ??
    (activePatternId && project.patterns[activePatternId] ? activePatternId : null) ??
    patternOptions[0] ??
    null;

  // Medida offline del tema al abrir (y tras cada cambio, con una pausa): el
  // render que va a salir, sin pedir play. Mientras no hay, vale la del medidor
  // en vivo; ninguna de las dos si es el suelo del silencio (`pickMeasurement`).
  // La selección se mide como la canción: el recorte apenas mueve el integrado.
  const measurePattern = opts.source === 'pattern' ? selectedPattern : null;
  const [offline, setOffline] = useState<{
    value: OfflineLoudness | null;
    project: Project;
    pattern: string | null;
  } | null>(null);
  useEffect(() => {
    // Con un export en marcha no se mide: el CPU es suyo.
    if (busy) return undefined;
    let alive = true;
    const handle = window.setTimeout(() => {
      const source = measurePattern ? { mode: 'pattern' as const, patternId: measurePattern } : { mode: 'song' as const };
      measureProjectLoudness(project, source)
        .then((value) => {
          if (alive) setOffline({ value, project, pattern: measurePattern });
        })
        .catch(() => {
          // Sin medida offline (worker cortado, muestras ilegibles): queda la del medidor en vivo.
          if (alive) setOffline({ value: null, project, pattern: measurePattern });
        });
    }, MEASURE_DEBOUNCE_MS);
    return () => {
      alive = false;
      window.clearTimeout(handle);
      cancelLoudnessMeasure();
    };
  }, [project, measurePattern, busy]);
  const offlineNow = offline && offline.project === project && offline.pattern === measurePattern ? offline : null;
  const measured = pickMeasurement(offlineNow?.value ?? null, liveMeasured);
  const measuring = offlineNow === null && !busy;
  const hint = loudnessHint(measured?.integrated ?? null, measured?.truePeak ?? null, opts.normalize, measuring);

  // Lo que va a salir de verdad: por canal lo que va al Master, por pista lo
  // demás (C-03, `stem-targets.ts`), con la misma compilación que el export.
  const stemTracks = useMemo(() => {
    const play =
      opts.source === 'pattern' && selectedPattern
        ? ({ mode: 'pattern', patternId: selectedPattern } as const)
        : ({ mode: 'song' } as const);
    const compiled = compileProject(project, play);
    return planStemTargets(compiled, usedMixerTracks(project, compiled), (id) => project.channels[id]?.name ?? id).targets;
  }, [project, opts.source, selectedPattern]);
  const beatsPerBar = beatsInBar(project.timeSig);

  /** Lo que se exporta de verdad: las opciones del panel + lo que hay vivo. */
  const effective: ExportOptions = {
    ...opts,
    patternId: selectedPattern,
    region: opts.source === 'selection' ? loopRegion : null,
  };

  const canExport =
    isDesktop &&
    !busy &&
    !recording &&
    (opts.source === 'song' ||
      (opts.source === 'pattern' && selectedPattern !== null) ||
      (opts.source === 'selection' && loopRegion !== null));

  const doExport = async () => {
    if (!canExport) return;
    const orbit = window.orbit;
    if (!orbit) return;
    try {
      // Snapshot del proyecto en el momento del clic (no del render de React).
      const path = await orbit.file.saveDialog(suggestedExportName(store.project, effective));
      if (!path) return; // cancelado por el usuario (el diálogo, no el export)

      setStatus({ kind: 'busy', label: tr('Renderizando…', 'Rendering…') });
      const summary = await runExport(path, effective, {
        onProgress: (label) => setStatus({ kind: 'busy', label }),
      });
      // Base nueva: el siguiente Ctrl+E irá a "<esto>-2.wav".
      await rememberExport(summary.path, effective, 1);
      setStatus({ kind: 'done', summary });
    } catch (e) {
      if (e instanceof ExportCancelledError) {
        // Sin rememberExport: un export a medias no debe ser lo que repite
        // Ctrl+E. Los archivos que sí llegaron a escribirse (e.partial) se
        // quedan en disco — runExport() no los borra, ver su comentario.
        setStatus({ kind: 'cancelled', partial: e.partial });
      } else {
        setStatus({ kind: 'error', message: errorText(e) });
      }
    } finally {
      setCancelling(false);
    }
  };

  const repeatTarget = lastExport
    ? fileNameOf(nextExportPath(lastExport.path, lastExport.count + 1))
    : null;

  return (
    <div className="export-panel">
      {/* Cuerpo con scroll propio y pie FUERA de él (C-02): el botón Exportar y
          Repetir no dependen de hasta dónde se haya bajado. */}
      <div className="exp-body">
        <h3 className="exp-heading">{tr('Para qué es', 'What it is for')}</h3>
        {/* Tarjetas compactas en una fila (el título); la descripción, solo la
            del destino elegido, debajo. Con las tres descripciones dentro, las
            tarjetas ocupaban dos filas y empujaban «Opciones avanzadas» fuera. */}
        <div className="exp-presets" role="radiogroup" aria-label={tr('Destino del export', 'Export destination')}>
          {EXPORT_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={activePreset === preset.id}
              className={`exp-preset${activePreset === preset.id ? ' selected' : ''}`}
              title={preset.description}
              disabled={busy}
              onClick={() => setUserOpts(presetOptions(preset.id, opts))}
            >
              <span className="exp-preset__title">{preset.title}</span>
            </button>
          ))}
        </div>
        {activePreset === null ? (
          <p className="exp-note">
            {tr('Opciones a tu medida: ninguna tarjeta coincide con lo elegido abajo.', 'Custom options: no card matches what you picked below.')}
          </p>
        ) : (
          <p className="exp-preset__desc">{exportPreset(activePreset).description}</p>
        )}

        <p className={`exp-loudness exp-loudness--${hint.level}`} role="status">
          {hint.text}
        </p>

        <h3 className="exp-heading">{tr('Qué exportar', 'What to export')}</h3>

        <div className="exp-row">
          <span className="exp-label">{tr('Fuente', 'Source')}</span>
          <div className="exp-seg">
            <button
              className={`exp-seg-btn${opts.source === 'song' ? ' selected' : ''}`}
              disabled={busy}
              onClick={() => set('source', 'song')}
            >
              {tr('Canción (playlist)', 'Song (Playlist)')}
            </button>
            <button
              className={`exp-seg-btn${opts.source === 'pattern' ? ' selected' : ''}`}
              disabled={busy || patternOptions.length === 0}
              onClick={() => set('source', 'pattern')}
            >
              {tr('Patrón', 'Pattern')}
            </button>
            <button
              className={`exp-seg-btn${opts.source === 'selection' ? ' selected' : ''}`}
              disabled={busy || loopRegion === null}
              title={
                loopRegion === null
                  ? tr(
                      'Marca una región arrastrando en la mitad superior de la regla de la playlist',
                      'Mark a region by dragging on the top half of the Playlist ruler',
                    )
                  : undefined
              }
              onClick={() => set('source', 'selection')}
            >
              {tr('Selección', 'Selection')}
            </button>
          </div>
        </div>

        {opts.source === 'selection' && loopRegion && (
          <p className="exp-note">
            {tr(
              `Región marcada: compás ${barOf(loopRegion.start, beatsPerBar)} → ${barOf(loopRegion.end, beatsPerBar)} (${(loopRegion.end - loopRegion.start).toFixed(2)} beats). Se renderiza la canción entera y se recorta ahí, así que lo que sonaba antes entra con su cola.`,
              `Marked region: bar ${barOf(loopRegion.start, beatsPerBar)} → ${barOf(loopRegion.end, beatsPerBar)} (${(loopRegion.end - loopRegion.start).toFixed(2)} beats). The whole song is rendered and trimmed there, so whatever was playing before comes in with its tail.`,
            )}
          </p>
        )}

        {opts.source === 'pattern' && (
          <div className="exp-row">
            <span className="exp-label">{tr('Patrón', 'Pattern')}</span>
            {patternOptions.length > 0 ? (
              <select
                className="exp-select"
                disabled={busy}
                value={selectedPattern ?? ''}
                onChange={(e) => set('patternId', e.target.value)}
              >
                {patternOptions.map((id) => (
                  <option key={id} value={id}>
                    {project.patterns[id]?.name ?? id}
                  </option>
                ))}
              </select>
            ) : (
              <span className="exp-note">{tr('El proyecto no tiene patrones.', 'The project has no patterns.')}</span>
            )}
          </div>
        )}

        <details
          className="exp-advanced"
          open={advancedOpen || activePreset === null}
          onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}
        >
          <summary className="exp-heading exp-advanced__summary">{tr('Opciones avanzadas', 'Advanced options')}</summary>
          <div className="exp-advanced__body">
            <label className="exp-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={opts.normalize}
                onChange={(e) => set('normalize', e.target.checked)}
              />
              {tr('Normalizar a −14 LUFS (streaming)', 'Normalize to −14 LUFS (streaming)')}
            </label>

            <label
              className={`exp-check${opts.normalize ? ' disabled' : ''}`}
              title={tr(
                'Si el pico pasa de −6 dBFS, baja la mezcla y los stems hasta ahí para seguir mezclando sin recortar. Nunca sube el nivel.',
                'If the peak goes over −6 dBFS, lowers the mix and stems to there so you can keep mixing without clipping. Never raises the level.',
              )}
            >
              <input
                type="checkbox"
                disabled={busy || opts.normalize}
                checked={opts.headroom && !opts.normalize}
                onChange={(e) => set('headroom', e.target.checked)}
              />
              {tr('Margen para mezclar (pico a −6 dBFS)', 'Mixing headroom (peak at −6 dBFS)')}
            </label>

            <label className={`exp-check${stemTracks.length === 0 ? ' disabled' : ''}`}>
              <input
                type="checkbox"
                disabled={busy || stemTracks.length === 0}
                checked={opts.stems && stemTracks.length > 0}
                onChange={(e) => set('stems', e.target.checked)}
              />
              {tr(
                'Exportar stems (un WAV por canal; lo que tiene pista propia, por pista)',
                'Export stems (one WAV per channel; anything with its own track, per track)',
              )}
            </label>
            {opts.stems && stemTracks.length > 0 && (
              <p className="exp-note">
                {stemTracks.length}{' '}
                {stemTracks.length === 1 ? tr('archivo', 'file') : tr('archivos', 'files')}:{' '}
                {stemTracks.map((t) => t.name).join(', ')}
              </p>
            )}

            <label className="exp-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={opts.midi}
                onChange={(e) => set('midi', e.target.checked)}
              />
              {tr('MIDI multipista (.mid junto al WAV)', 'Multitrack MIDI (.mid next to the WAV)')}
            </label>

            <label className="exp-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={opts.mp3}
                onChange={(e) => set('mp3', e.target.checked)}
              />
              {tr('También MP3 a 192 kbps (para pasar demos)', 'Also MP3 at 192 kbps (for sharing demos)')}
            </label>

            <label className="exp-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={opts.flac}
                onChange={(e) => set('flac', e.target.checked)}
              />
              {tr('También FLAC sin pérdida (.flac junto al WAV)', 'Also lossless FLAC (.flac next to the WAV)')}
            </label>

            <label className="exp-check" title={tr('Ogg FLAC: el mismo audio sin pérdida, en contenedor Ogg', 'Ogg FLAC: the same lossless audio, in an Ogg container')}>
              <input
                type="checkbox"
                disabled={busy}
                checked={opts.ogg}
                onChange={(e) => set('ogg', e.target.checked)}
              />
              {tr('También OGG (Ogg FLAC, sin pérdida)', 'Also OGG (Ogg FLAC, lossless)')}
            </label>

            <label
              className="exp-check"
              title={tr('Opus con el códec propio de Orbit. Trabaja a 48 kHz: a otra frecuencia se salta.', 'Opus with Orbit’s own codec. Works at 48 kHz: skipped at any other rate.')}
            >
              <input
                type="checkbox"
                disabled={busy}
                checked={opts.opus}
                onChange={(e) => set('opus', e.target.checked)}
              />
              {tr('También OPUS (códec propio, con pérdida)', 'Also OPUS (own codec, lossy)')}
            </label>

            {opts.opus && (
              <div className="exp-row">
                <span className="exp-label">{tr('Bitrate Opus', 'Opus bitrate')}</span>
                <select
                  className="exp-select"
                  disabled={busy}
                  value={String(opts.opusBitrate)}
                  onChange={(e) => set('opusBitrate', Number(e.target.value))}
                >
                  <option value="64000">64 kbps</option>
                  <option value="96000">96 kbps</option>
                  <option value="128000">128 kbps</option>
                  <option value="192000">192 kbps</option>
                  <option value="256000">256 kbps</option>
                </select>
              </div>
            )}

            <div className="exp-row">
              <span className="exp-label">{tr('Profundidad', 'Bit depth')}</span>
              <select
                className="exp-select"
                disabled={busy}
                value={String(opts.depth)}
                onChange={(e) => set('depth', Number(e.target.value) as WavDepth)}
              >
                <option value="16">16 bits</option>
                <option value="24">24 bits</option>
                <option value="32">32 bits (float)</option>
              </select>
            </div>

            <div className="exp-row">
              <span className="exp-label">{tr('Frecuencia', 'Sample rate')}</span>
              <select
                className="exp-select"
                disabled={busy}
                value={String(opts.sampleRate)}
                onChange={(e) => set('sampleRate', Number(e.target.value))}
              >
                {SAMPLE_RATES.map((sr) => (
                  <option key={sr} value={sr}>
                    {sr === 44100 ? '44.1 kHz' : `${sr / 1000} kHz`}
                  </option>
                ))}
              </select>
            </div>

            <div className="exp-row">
              <span className="exp-label">{tr('Cola (reverb/delay)', 'Tail (reverb/delay)')}</span>
              <select
                className="exp-select"
                disabled={busy}
                value={String(opts.tailSeconds)}
                onChange={(e) => set('tailSeconds', Number(e.target.value))}
              >
                {[0, 1, 2, 4, 8].map((s) => (
                  <option key={s} value={s}>
                    {s} s
                  </option>
                ))}
              </select>
            </div>
          </div>
        </details>

        {repeatTarget && !busy && (
          <p className="exp-note">
            {tr('El próximo «Repetir» escribirá', 'The next “Repeat” will write')} <strong>{repeatTarget}</strong>{' '}
            {tr('con las mismas opciones.', 'with the same options.')}
          </p>
        )}

        {!isDesktop && <p className="exp-note">{tr('Exportar requiere la app de escritorio.', 'Exporting requires the desktop app.')}</p>}

        {status.kind === 'error' && <p className="exp-error">
            {tr('Error al exportar:', 'Export error:')} {status.message}
          </p>}

        {status.kind === 'cancelled' && (
          <p className="exp-cancelled">
            {tr('Export cancelado.', 'Export cancelled.')}{' '}
            {status.partial.path
              ? tr(
                  `El WAV principal (${fileNameOf(status.partial.path)}) ya se había escrito y se queda.`,
                  `The main WAV (${fileNameOf(status.partial.path)}) had already been written and is kept.`,
                )
              : tr('El WAV principal no llegó a escribirse.', 'The main WAV was never written.')}
            {status.partial.totalStems > 0 &&
              tr(
                ` Stems: ${status.partial.stemsWritten}/${status.partial.totalStems} escritos antes de cortar.`,
                ` Stems: ${status.partial.stemsWritten}/${status.partial.totalStems} written before stopping.`,
              )}
          </p>
        )}

        {status.kind === 'done' && <ExportSummaryView summary={status.summary} />}
      </div>

      {/* Pie fijo, fuera del cuerpo que hace scroll: visible siempre. */}
      <div className="exp-row exp-actions">
        <button className="exp-export" disabled={!canExport} onClick={() => void doExport()}>
          {tr('Exportar…', 'Export…')}
        </button>
        <button
          className="exp-repeat"
          disabled={!isDesktop || busy || !repeatTarget}
          title={
            repeatTarget
              ? tr(`Repite el último export sin preguntar nada: ${repeatTarget}`, `Repeats the last export without asking anything: ${repeatTarget}`)
              : tr('Aún no hay ningún export que repetir', 'There is no export to repeat yet')
          }
          onClick={() => void repeatLastExport()}
        >
          {tr('Repetir (Ctrl+E)', 'Repeat (Ctrl+E)')}
        </button>
        {busy && (
          <button
            className="exp-cancel"
            disabled={cancelling}
            title={tr('Corta el export ya: los stems y formatos que ya se escribieron se quedan en disco.', 'Stops the export now: stems and formats already written stay on disk.')}
            onClick={() => {
              setCancelling(true);
              cancelExport();
            }}
          >
            {cancelling ? tr('Cancelando…', 'Cancelling…') : tr('Cancelar', 'Cancel')}
          </button>
        )}
        {busy && <span className="exp-status">{status.label}</span>}
      </div>
    </div>
  );
}

/** Resumen de un export terminado (duración, picos, LUFS y archivos). */
function ExportSummaryView({ summary }: { summary: ExportSummary }) {
  return (
    <div className="exp-summary">
      <div className="exp-summary-row">
        <span className="exp-summary-key">{tr('Duración', 'Duration')}</span>
        <span className="exp-summary-val">
          {formatDuration(summary.durationSeconds)}
        </span>
      </div>
      <div className="exp-summary-row">
        <span className="exp-summary-key">{tr('Pico', 'Peak')}</span>
        <span className="exp-summary-val">{summary.peakDb.toFixed(1)} dBFS</span>
      </div>
      <div className="exp-summary-row">
        <span className="exp-summary-key">{tr('LUFS integrado', 'Integrated LUFS')}</span>
        <span className="exp-summary-val">{summary.lufs.toFixed(1)} LUFS</span>
      </div>
      {summary.gainDb !== null && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">{tr('Normalización', 'Normalization')}</span>
          <span className="exp-summary-val">
            {summary.gainDb >= 0 ? '+' : ''}
            {summary.gainDb.toFixed(1)} dB
          </span>
        </div>
      )}
      {summary.headroomDb !== null && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">{tr('Margen', 'Headroom')}</span>
          <span className="exp-summary-val">
            {summary.headroomDb.toFixed(1)} dB {tr('(pico a −6 dBFS)', '(peak at −6 dBFS)')}
          </span>
        </div>
      )}
      {summary.stemsWritten > 0 && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">Stems</span>
          <span className="exp-summary-val">
            {summary.stemsWritten}{' '}
            {summary.stemsWritten === 1 ? tr('archivo', 'file') : tr('archivos', 'files')}
          </span>
        </div>
      )}
      {summary.midiPath && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">MIDI</span>
          <span className="exp-summary-val">{fileNameOf(summary.midiPath)}</span>
        </div>
      )}
      {summary.mp3Path && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">MP3</span>
          <span className="exp-summary-val">{fileNameOf(summary.mp3Path)}</span>
        </div>
      )}
      {summary.flacPath && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">FLAC</span>
          <span className="exp-summary-val">{fileNameOf(summary.flacPath)}</span>
        </div>
      )}
      {summary.opusPath && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">Opus</span>
          <span className="exp-summary-val">{fileNameOf(summary.opusPath)}</span>
        </div>
      )}
      {summary.oggPath && (
        <div className="exp-summary-row">
          <span className="exp-summary-key">OGG</span>
          <span className="exp-summary-val">{fileNameOf(summary.oggPath)}</span>
        </div>
      )}
      <span className="exp-path">{summary.path}</span>
      {summary.warnings.map((w, i) => (
        <p key={i} className="exp-warn">
          {w}
        </p>
      ))}
    </div>
  );
}
