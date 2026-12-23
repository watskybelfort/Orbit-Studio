import { beatsInBar, formatDb, formatNumber, formatUnit, patternInUse, tr, trCount, type Project } from '@orbit/core';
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
 * en FL y Demo MP3. Solo rellenan opciones; el detalle sigue en «Más
 * opciones». Antes de renderizar se ve el loudness medido del master y qué
 * va a pasar con él. El botón Exportar va fijo abajo: ya no queda escondido
 * debajo de la lista de formatos.
 *
 * v0.1: el render corre en el hilo del renderer; antes de cada tramo
 * bloqueante se cede un frame para que la UI pinte el estado "Renderizando…".
 */

import { useEffect, useMemo, useState } from 'react';
import { compileProject, type WavDepth } from '@orbit/engine';
import { Button, Choices, Form, ListGroup, ListRow, More, PopupButton, Progress, Segmented, SwitchRow } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import { IconHeadphones, IconMixer, IconWave } from '../icons';
import { useRecorderStore } from '../state/recorder';
import { acquireLiveLoudness, useLiveLoudness } from '../state/live-loudness';
import {
  EXPORT_PRESETS,
  exportPreset,
  initialExportOptions,
  loudnessHint,
  loudnessPosition,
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
  TARGET_LUFS,
  useLastExportStore,
  exportStemPlan,
  type ExportCancelledSummary,
  type ExportOptions,
  type ExportSummary,
} from './run-export';
import { store } from '../state/app';
import { useProject } from '../state/useProject';
import { useProjectFile } from '../state/project-file';
import { toast } from '../state/toasts';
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
  return `${m}:${formatNumber(s, 1).padStart(4, '0')}`;
}

/** Beat → compás legible (1-based, como la regla de la playlist). */
function barOf(beat: number, beatsPerBar: number): string {
  return formatNumber(beat / beatsPerBar + 1, beat % beatsPerBar === 0 ? 0 : 2);
}

// ── Panel ────────────────────────────────────────────────────────────────────

/** Pausa antes de medir el tema offline: una ráfaga de ediciones mide una vez. */
const MEASURE_DEBOUNCE_MS = 400;

export function ExportPanel() {
  const soft = useUiStyle() === 'soft';
  const project = useProject();
  const activePatternId = useUiStore((s) => s.activePatternId);
  const loopRegion = useUiStore((s) => s.loopRegion);
  const lastExport = useLastExportStore((s) => s.last);

  // `null` = el usuario aún no tocó nada: las opciones son las del último
  // export (o el preajuste de fábrica), y siguen a `lastExport` cuando
  // settings.json termina de leerse. Al primer cambio pasan a ser suyas.
  const [userOpts, setUserOpts] = useState<ExportOptions | null>(null);
  const opts = userOpts ?? initialExportOptions(lastExport);
  // Cada resultado es del proyecto que se exportó: con otro abierto, ya no se enseña.
  const [last, setLast] = useState<{ status: ExportStatus; epoch: number }>({ status: { kind: 'idle' }, epoch: 0 });
  const status: ExportStatus = last.status.kind === 'busy' || last.epoch === store.historyEpoch ? last.status : { kind: 'idle' };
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
  const liveMeasured = measurementFor(useLiveLoudness((s) => s.lastMeasured), store.historyEpoch, store.version);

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
  const selectedPattern = patternInUse(project, opts.patternId, activePatternId) ?? null;

  // Medida offline del tema al abrir (y tras cada cambio, con una pausa): el
  // render que va a salir, sin pedir play. Mientras no hay, vale la del medidor
  // en vivo; ninguna de las dos si es el suelo del silencio (`pickMeasurement`).
  const measurePattern = opts.source === 'pattern' ? selectedPattern : null;
  const measureRegion = opts.source === 'selection' ? loopRegion : null;
  const [offline, setOffline] = useState<{
    value: OfflineLoudness | null;
    project: Project;
    pattern: string | null;
    region: typeof loopRegion;
  } | null>(null);
  useEffect(() => {
    // Con un export en marcha no se mide: el CPU es suyo.
    if (busy) return undefined;
    let alive = true;
    const handle = window.setTimeout(() => {
      const source = measurePattern ? { mode: 'pattern' as const, patternId: measurePattern } : { mode: 'song' as const, region: measureRegion ?? undefined };
      measureProjectLoudness(project, source)
        .then((value) => {
          if (alive) setOffline({ value, project, pattern: measurePattern, region: measureRegion });
        })
        .catch(() => {
          // Sin medida offline (worker cortado, muestras ilegibles): queda la del medidor en vivo.
          if (alive) setOffline({ value: null, project, pattern: measurePattern, region: measureRegion });
        });
    }, MEASURE_DEBOUNCE_MS);
    return () => {
      alive = false;
      window.clearTimeout(handle);
      cancelLoudnessMeasure();
    };
  }, [project, measurePattern, measureRegion, busy]);
  const offlineNow =
    offline && offline.project === project && offline.pattern === measurePattern && offline.region === measureRegion ? offline : null;
  const measured = pickMeasurement(offlineNow?.value ?? null, liveMeasured);
  const measuring = offlineNow === null && !busy;
  const hint = loudnessHint(measured?.integrated ?? null, measured?.truePeak ?? null, opts.normalize, measuring, measured?.partial);

  // Lo que va a salir de verdad: por canal lo que va al Master, por pista lo
  // demás (C-03, `stem-targets.ts`), con la misma compilación que el export.
  const stemTracks = useMemo(() => {
    const play =
      opts.source === 'pattern' && selectedPattern
        ? ({ mode: 'pattern', patternId: selectedPattern } as const)
        : ({ mode: 'song' } as const);
    const compiled = compileProject(project, play);
    return exportStemPlan(project, compiled).targets;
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
    const epoch = store.historyEpoch;
    const setStatus = (next: ExportStatus) => setLast({ status: next, epoch });
    try {
      // Snapshot del proyecto en el momento del clic (no del render de React).
      const path = await orbit.file.saveDialog(suggestedExportName(store.project, effective, useProjectFile.getState().path));
      if (!path) return; // cancelado por el usuario (el diálogo, no el export)

      setStatus({ kind: 'busy', label: tr('Renderizando…', 'Rendering…') });
      const summary = await runExport(path, effective, {
        onProgress: (label) => setStatus({ kind: 'busy', label }),
      });
      // Base nueva: el siguiente Ctrl+E irá a "<esto>-2.wav".
      await rememberExport(summary.path, effective, 1);
      setStatus({ kind: 'done', summary });
      if (epoch !== store.historyEpoch) {
        toast({ text: tr(`Exportado ${fileNameOf(summary.path)}`, `Exported ${fileNameOf(summary.path)}`), kind: 'success', dedupeKey: 'export' });
      }
    } catch (e) {
      if (e instanceof ExportCancelledError) {
        // Sin rememberExport: un export a medias no debe ser lo que repite
        // Ctrl+E. Los archivos que sí llegaron a escribirse (e.partial) se
        // quedan en disco — runExport() no los borra, ver su comentario.
        setStatus({ kind: 'cancelled', partial: e.partial });
      } else {
        setStatus({ kind: 'error', message: errorText(e) });
        if (epoch !== store.historyEpoch) toast({ text: `${tr('Error al exportar:', 'Export error:')} ${errorText(e)}`, kind: 'error', dedupeKey: 'export' });
      }
    } finally {
      setCancelling(false);
    }
  };

  const repeatTarget = lastExport
    ? fileNameOf(nextExportPath(lastExport.path, lastExport.count + 1))
    : null;

  const loop = loopRegion && opts.source === 'selection' ? loopRegion : null;
  const row = { row: 'exp-row', label: 'exp-label' };
  const check = (text: string, off = false) => ({ row: `exp-check${off ? ' disabled' : ''}`, text });

  const exportButton = (
    <Button look="fill" size="lg" classic="exp-export" disabled={!canExport} onClick={() => void doExport()}>
      {tr('Exportar…', 'Export…')}
    </Button>
  );
  const repeatButton = (
    <Button
      size="lg"
      classic="exp-repeat"
      disabled={!isDesktop || busy || !repeatTarget}
      title={
        repeatTarget
          ? tr(`Repite el último export sin preguntar nada: ${repeatTarget}`, `Repeats the last export without asking anything: ${repeatTarget}`)
          : tr('Aún no hay ningún export que repetir', 'There is no export to repeat yet')
      }
      onClick={() => void repeatLastExport()}
    >
      {tr('Repetir (Ctrl+E)', 'Repeat (Ctrl+E)')}
    </Button>
  );
  const cancelButton = busy && (
    <Button
      size="lg"
      classic="exp-cancel"
      disabled={cancelling}
      title={tr('Corta el export ya: los stems y formatos que ya se escribieron se quedan en disco.', 'Stops the export now: stems and formats already written stay on disk.')}
      onClick={() => {
        setCancelling(true);
        cancelExport();
      }}
    >
      {cancelling ? tr('Cancelando…', 'Cancelling…') : tr('Cancelar', 'Cancel')}
    </Button>
  );

  // Qué ha pasado con el último export: en «Clásico», al final del cuerpo; en el otro,
  // en el pie, que es donde se está mirando.
  const outcome = (
    <>
      {status.kind === 'error' && (
        <p className={soft ? 'o-say' : 'exp-error'} data-kind="error" role="alert">
          {tr('Error al exportar:', 'Export error:')} {status.message}
        </p>
      )}
      {status.kind === 'cancelled' && (
        <p className={soft ? 'o-say' : 'exp-cancelled'} data-kind="warn" role="status">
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
      {!isDesktop && (
        <p className={soft ? 'o-say' : 'exp-note'}>{tr('Exportar requiere la app de escritorio.', 'Exporting requires the desktop app.')}</p>
      )}
    </>
  );

  // Tres tarjetas, y la explicación solo de la elegida: con las tres dentro, empujaban
  // lo demás fuera de la ventana.
  const about =
    activePreset === null
      ? tr('Opciones a tu medida: ninguna tarjeta coincide con lo elegido abajo.', 'Custom options: no card matches what you picked below.')
      : exportPreset(activePreset).description;

  return (
    <Form
      above={
        status.kind === 'busy' ? (
          <div className="exp-progress" role="status">
            <Progress label={tr('Exportando', 'Exporting')} value={null} />
            <span className="o-say">{status.label}</span>
          </div>
        ) : status.kind === 'done' ? (
          <div className="exp-done" role="status">
            <span className="o-say">{tr(`Exportado: ${fileNameOf(status.summary.path)}`, `Exported: ${fileNameOf(status.summary.path)}`)}</span>
            <Button size="sm" onClick={() => void window.orbit?.file.reveal(status.summary.path)}>{tr('Abrir carpeta', 'Open folder')}</Button>
          </div>
        ) : (
          (status.kind !== 'idle' || !isDesktop) && outcome
        )
      }
      start={!busy && repeatButton}
      end={busy ? cancelButton : exportButton}
      classic={{
        panel: 'export-panel',
        body: 'exp-body',
        foot: (
          // Fuera del cuerpo que hace scroll (C-02): visible siempre.
          <div className="exp-row exp-actions">
            {exportButton}
            {repeatButton}
            {cancelButton}
            {status.kind === 'busy' && <span className="exp-status">{status.label}</span>}
          </div>
        ),
      }}
    >
      {status.kind === 'done' && soft && <ExportSummaryView summary={status.summary} />}

      <ListGroup title={tr('Para qué es', 'What it is for')} classic={{ title: 'exp-heading' }} bare note={soft ? about : undefined}>
        <Choices
          label={tr('Destino del export', 'Export destination')}
          value={activePreset}
          disabled={busy}
          options={EXPORT_PRESETS.map((preset) => {
            const Icon = PRESET_ICON[preset.id];
            return { value: preset.id, label: preset.title, detail: preset.result, icon: <Icon size={20} />, title: soft ? undefined : preset.description };
          })}
          onChange={(id) => setUserOpts(presetOptions(id, opts))}
          classic={{ track: 'exp-presets', option: 'exp-preset', on: 'selected', text: 'exp-preset__title' }}
        />
        {!soft && <p className={activePreset === null ? 'exp-note' : 'exp-preset__desc'}>{about}</p>}
      </ListGroup>

      {!soft && (
        <p className={`exp-loudness exp-loudness--${hint.level}`} role="status">
          {measured?.partial && `${formatUnit(measured.integrated, 'LUFS', 1)}. `}
          {hint.text}
        </p>
      )}

      <ListGroup
        title={tr('Qué exportar', 'What to export')}
        classic={{ title: 'exp-heading', note: 'exp-note' }}
        note={
          loop
            ? tr(
                `Región marcada: compás ${barOf(loop.start, beatsPerBar)} → ${barOf(loop.end, beatsPerBar)} (${formatUnit(loop.end - loop.start, 'beats', 2, { trim: true })}). Se renderiza la canción entera y se recorta ahí, así que lo que sonaba antes entra con su cola.`,
                `Marked region: bar ${barOf(loop.start, beatsPerBar)} → ${barOf(loop.end, beatsPerBar)} (${formatUnit(loop.end - loop.start, 'beats', 2, { trim: true })}). The whole song is rendered and trimmed there, so whatever was playing before comes in with its tail.`,
              )
            : undefined
        }
      >
        <ListRow label={tr('Fuente', 'Source')} wide classic={row}>
          <Segmented
            label={tr('Fuente', 'Source')}
            wide
            value={opts.source}
            disabled={busy}
            options={[
              { value: 'song', label: soft ? tr('Canción', 'Song') : tr('Canción (playlist)', 'Song (Playlist)') },
              { value: 'pattern', label: tr('Patrón', 'Pattern'), disabled: patternOptions.length === 0 },
              {
                value: 'selection',
                label: tr('Selección', 'Selection'),
                disabled: loopRegion === null,
                title:
                  loopRegion === null
                    ? tr(
                        'Marca una región arrastrando en la mitad superior de la regla de la playlist',
                        'Mark a region by dragging on the top half of the Playlist ruler',
                      )
                    : undefined,
              },
            ]}
            onChange={(source) => set('source', source)}
            classic={{ track: 'exp-seg', option: 'exp-seg-btn', on: 'selected' }}
          />
        </ListRow>
        {opts.source === 'pattern' && (
          <ListRow label={tr('Patrón', 'Pattern')} classic={row}>
            {patternOptions.length > 0 ? (
              <PopupButton
                label={tr('Patrón', 'Pattern')}
                search={tr('Buscar patrón', 'Search patterns')}
                classic="exp-select"
                value={selectedPattern ?? ''}
                disabled={busy}
                options={patternOptions.map((id) => ({ value: id, label: project.patterns[id]?.name ?? id }))}
                onChange={(id) => set('patternId', id)}
              />
            ) : (
              <span className="exp-note">{tr('El proyecto no tiene patrones.', 'The project has no patterns.')}</span>
            )}
          </ListRow>
        )}
        {soft && (
          <div className="o-cell exp-lufs" role="status">
            <span className="o-cell__text">{measured?.partial ? tr('Volumen de lo que ha sonado', 'Loudness of what has played') : tr('Volumen medido', 'Measured loudness')}</span>
            <span className="exp-lufs__value">
              {measured ? formatUnit(measured.integrated, 'LUFS', 1) : measuring ? tr('Midiendo…', 'Measuring…') : '—'}
            </span>
            <span className="exp-lufs__bar" data-level={hint.level} aria-hidden="true">
              <span style={{ width: `${loudnessPosition(measured?.integrated ?? null) * 100}%` }} />
              <i style={{ left: `${loudnessPosition(TARGET_LUFS) * 100}%` }} />
            </span>
            <span className="o-cell__detail">{hint.text}</span>
          </div>
        )}
      </ListGroup>

      <More
        label={soft ? tr('Más opciones', 'More options') : tr('Opciones avanzadas', 'Advanced options')}
        open={advancedOpen || activePreset === null}
        onToggle={setAdvancedOpen}
        classic={{ box: 'exp-advanced', label: 'exp-heading exp-advanced__summary', body: 'exp-advanced__body' }}
      >
        <ListGroup title={tr('Volumen', 'Loudness')} classic={{}}>
          <SwitchRow
            label={tr('Normalizar a −14 LUFS', 'Normalize to −14 LUFS')}
            detail={tr('Lo que piden las plataformas', 'What streaming platforms ask for')}
            checked={opts.normalize}
            disabled={busy}
            onChange={(on) => set('normalize', on)}
            classic={check(tr('Normalizar a −14 LUFS (streaming)', 'Normalize to −14 LUFS (streaming)'))}
          />
          <SwitchRow
            label={tr('Margen para mezclar', 'Mixing headroom')}
            detail={tr('Si el pico pasa de −6 dBFS, baja hasta ahí', 'If the peak goes over −6 dBFS, it comes down to there')}
            checked={opts.headroom && !opts.normalize}
            disabled={busy || opts.normalize}
            title={tr(
              'Si el pico pasa de −6 dBFS, baja la mezcla y los stems hasta ahí para seguir mezclando sin recortar. Nunca sube el nivel.',
              'If the peak goes over −6 dBFS, lowers the mix and stems to there so you can keep mixing without clipping. Never raises the level.',
            )}
            onChange={(on) => set('headroom', on)}
            classic={check(tr('Margen para mezclar (pico a −6 dBFS)', 'Mixing headroom (peak at −6 dBFS)'), opts.normalize)}
          />
        </ListGroup>

        <ListGroup
          title={tr('Además del WAV', 'Along with the WAV')}
          classic={{ note: 'exp-note' }}
          note={
            opts.stems && stemTracks.length > 0
              ? `Stems, ${trCount(stemTracks.length, 'archivo', 'archivos', 'file', 'files')}: ${stemTracks.map((t) => t.name).join(', ')}. ${tr('Salen sin la dinámica del Master (compresor, limitador…): sumados, dan la mezcla antes de ella.', 'They come out without the Master’s dynamics (compressor, limiter…): together they add up to the mix before it.')}`
              : undefined
          }
        >
          <SwitchRow
            label="Stems"
            detail={tr('Un WAV por canal; lo que tiene pista propia, por pista', 'One WAV per channel; anything with its own track, per track')}
            checked={opts.stems && stemTracks.length > 0}
            disabled={busy || stemTracks.length === 0}
            onChange={(on) => set('stems', on)}
            classic={check(
              tr(
                'Exportar stems (un WAV por canal; lo que tiene pista propia, por pista)',
                'Export stems (one WAV per channel; anything with its own track, per track)',
              ),
              stemTracks.length === 0,
            )}
          />
          <SwitchRow
            label={tr('MIDI multipista', 'Multitrack MIDI')}
            checked={opts.midi}
            disabled={busy}
            onChange={(on) => set('midi', on)}
            classic={check(tr('MIDI multipista (.mid junto al WAV)', 'Multitrack MIDI (.mid next to the WAV)'))}
          />
          <SwitchRow
            label="MP3"
            detail={tr('A 192 kbps, para pasar demos', 'At 192 kbps, for sharing demos')}
            checked={opts.mp3}
            disabled={busy}
            onChange={(on) => set('mp3', on)}
            classic={check(tr('También MP3 a 192 kbps (para pasar demos)', 'Also MP3 at 192 kbps (for sharing demos)'))}
          />
          <SwitchRow
            label="FLAC"
            detail={tr('Sin pérdida', 'Lossless')}
            checked={opts.flac}
            disabled={busy}
            onChange={(on) => set('flac', on)}
            classic={check(tr('También FLAC sin pérdida (.flac junto al WAV)', 'Also lossless FLAC (.flac next to the WAV)'))}
          />
          <SwitchRow
            label="Ogg FLAC"
            detail={tr('El mismo audio sin pérdida, en contenedor Ogg', 'The same lossless audio, in an Ogg container')}
            checked={opts.ogg}
            disabled={busy}
            title={tr('Ogg FLAC: el mismo audio sin pérdida, en contenedor Ogg', 'Ogg FLAC: the same lossless audio, in an Ogg container')}
            onChange={(on) => set('ogg', on)}
            classic={check(tr('También OGG (Ogg FLAC, sin pérdida)', 'Also OGG (Ogg FLAC, lossless)'))}
          />
          <SwitchRow
            label="Opus"
            detail={tr('Con pérdida, y solo a 48 kHz', 'Lossy, and only at 48 kHz')}
            checked={opts.opus}
            disabled={busy}
            title={tr('Opus con el códec propio de Orbit. Trabaja a 48 kHz: a otra frecuencia se salta.', 'Opus with Orbit’s own codec. Works at 48 kHz: skipped at any other rate.')}
            onChange={(on) => set('opus', on)}
            classic={check(tr('También OPUS (códec propio, con pérdida)', 'Also OPUS (own codec, lossy)'))}
          />
          {opts.opus && (
            <ListRow label={tr('Bitrate Opus', 'Opus bitrate')} classic={row}>
              <PopupButton
                label={tr('Bitrate Opus', 'Opus bitrate')}
                classic="exp-select"
                value={opts.opusBitrate}
                disabled={busy}
                options={[64, 96, 128, 192, 256].map((k) => ({ value: k * 1000, label: `${k} kbps` }))}
                onChange={(bitrate) => set('opusBitrate', bitrate)}
              />
            </ListRow>
          )}
        </ListGroup>

        <ListGroup title={tr('Calidad', 'Quality')} classic={{}}>
          <ListRow label={tr('Profundidad', 'Bit depth')} classic={row}>
            <Segmented
              label={tr('Profundidad', 'Bit depth')}
              classic="exp-select"
              value={String(opts.depth)}
              disabled={busy}
              options={['16', '24', '32'].map((bits) => ({ value: bits, label: `${bits} bits`, title: bits === '32' ? 'float' : undefined }))}
              onChange={(bits) => set('depth', Number(bits) as WavDepth)}
            />
          </ListRow>
          <ListRow label={tr('Frecuencia', 'Sample rate')} classic={row}>
            <PopupButton
              label={tr('Frecuencia', 'Sample rate')}
              classic="exp-select"
              value={opts.sampleRate}
              disabled={busy}
              options={SAMPLE_RATES.map((sr) => ({ value: sr, label: formatUnit(sr / 1000, 'kHz', 1, { trim: true }) }))}
              onChange={(rate) => set('sampleRate', rate)}
            />
          </ListRow>
          <ListRow label={tr('Cola (reverb/delay)', 'Tail (reverb/delay)')} classic={row}>
            <PopupButton
              label={tr('Cola (reverb/delay)', 'Tail (reverb/delay)')}
              classic="exp-select"
              value={opts.tailSeconds}
              disabled={busy}
              options={[0, 1, 2, 4, 8].map((s) => ({ value: s, label: formatUnit(s, 's') }))}
              onChange={(s) => set('tailSeconds', s)}
            />
          </ListRow>
        </ListGroup>
      </More>

      {repeatTarget && !busy && (
        <p className={soft ? 'o-grp__note' : 'exp-note'}>
          {tr('El próximo «Repetir» escribirá', 'The next “Repeat” will write')} <strong>{repeatTarget}</strong>{' '}
          {tr('con las mismas opciones.', 'with the same options.')}
        </p>
      )}

      {!soft && outcome}
      {!soft && status.kind === 'done' && <ExportSummaryView summary={status.summary} />}
    </Form>
  );
}

const PRESET_ICON = { streaming: IconWave, fl: IconMixer, demo: IconHeadphones } as const;

/** Resumen de un export terminado (duración, picos, LUFS y archivos). */
function ExportSummaryView({ summary }: { summary: ExportSummary }) {
  const soft = useUiStyle() === 'soft';
  const files: [string, string | null | undefined][] = [
    ['MIDI', summary.midiPath],
    ['MP3', summary.mp3Path],
    ['FLAC', summary.flacPath],
    ['Opus', summary.opusPath],
    ['OGG', summary.oggPath],
  ];
  const rows: [string, string][] = [
    [tr('Duración', 'Duration'), formatDuration(summary.durationSeconds)],
    [tr('Pico', 'Peak'), formatDb(summary.peakDb, { unit: 'dBFS' })],
    [tr('LUFS integrado', 'Integrated LUFS'), formatDb(summary.lufs, { unit: 'LUFS' })],
  ];
  if (summary.gainDb !== null) rows.push([tr('Normalización', 'Normalization'), formatDb(summary.gainDb, { signed: true })]);
  if (summary.headroomDb !== null) {
    rows.push([tr('Margen', 'Headroom'), `${formatDb(summary.headroomDb)} ${tr('(pico a −6 dBFS)', '(peak at −6 dBFS)')}`]);
  }
  if (summary.stemsWritten > 0) rows.push(['Stems', trCount(summary.stemsWritten, 'archivo', 'archivos', 'file', 'files')]);
  for (const [name, path] of files) if (path) rows.push([name, fileNameOf(path)]);

  if (soft) {
    const { path } = summary;
    return (
      <ListGroup title={tr('Exportado', 'Exported')} error={summary.warnings.length > 0 ? summary.warnings.join(' ') : undefined}>
        <ListRow label={fileNameOf(path)} detail={path} />
        <div className="o-cell">
          <dl className="exp-facts">
            {rows.map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </ListGroup>
    );
  }
  return (
    <div className="exp-summary">
      {rows.map(([key, value]) => (
        <div key={key} className="exp-summary-row">
          <span className="exp-summary-key">{key}</span>
          <span className="exp-summary-val">{value}</span>
        </div>
      ))}
      <span className="exp-path">{summary.path}</span>
      {summary.warnings.map((w, i) => (
        <p key={i} className="exp-warn">
          {w}
        </p>
      ))}
    </div>
  );
}
