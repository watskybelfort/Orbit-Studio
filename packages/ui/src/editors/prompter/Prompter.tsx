/**
 * Apuntador de letras (antes «Teleprompter»): la letra de una pista de la Playlist, colocada donde suena.
 *
 * La pista se elige arriba o se arrastra desde su cabecera en la Playlist (el
 * panel entero es zona de soltar). La letra sale de `prompterLines` de core, que
 * ya la recoloca si el clip se mueve, se recorta o se estira; aquí solo se pinta,
 * se sigue al playhead y se edita.
 *
 * Toda edición vuelve al proyecto por `setTranscript` (un paso de undo, viaja en
 * el .orbit y por la colaboración): la letra es del SAMPLE, así que corregir una
 * palabra la corrige en todos los clips de ese audio.
 *
 * Las reglas que no son dibujo (qué línea va centrada, qué rango del transcript
 * es una línea, aceptar un drop, el tamaño de letra) viven en `prompter-model.ts`
 * y tienen sus tests.
 */

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { prompterLines, tr, type Id, type PrompterLine, type Transcript } from '@orbit/core';
import { PopupButton } from '../../kit';
import { currentBeat, engine, store } from '../../state/app';
import { useProject } from '../../state/useProject';
import { useUiStore } from '../../state/ui';
import {
  audioSamplesOfTrack,
  cancelTranscription,
  transcribeTrack,
  useTranscription,
} from '../../state/transcription';
import { downloadAiModel, formatBytes, loadAiLocal, useAiLocal } from '../../state/ai-local';
import { IconClose, IconLyrics, IconPencil } from '../../icons';
import { EmptyState, PopupButton } from '../../kit';
import { TRACK_DRAG_MIME } from './track-drag';
import {
  FONT_SCALE_KEY,
  LINE_NUDGE_SECONDS,
  MANUAL_SCROLL_HOLD_MS,
  acceptTrackDrop,
  autoscrollPaused,
  canJoinWithNext,
  deleteLine,
  fullLyricsText,
  isTrackDrag,
  joinWithNext,
  lineEditResult,
  lineEditTarget,
  lineKey,
  lineTone,
  nudgeLine,
  nudgeMergeKey,
  parseFontScale,
  prompterCursor,
  prompterTrackOptions,
  prompterTrackState,
  replaceFullLyrics,
  sameCursor,
  scrollTopFor,
  stepFontScale,
  type LineTarget,
  type LineTone,
  type PrompterCursor,
} from './prompter-model';
import './prompter.css';

const NO_CURSOR: PrompterCursor = { activeLine: -1, activeWord: -1, focus: -1 };

function readFontScale(): number {
  try {
    return parseFontScale(globalThis.localStorage?.getItem(FONT_SCALE_KEY));
  } catch {
    return parseFontScale(null);
  }
}

/** Guarda una letra nueva del sample: un paso de undo (o fundido, con mergeKey). */
function commitTranscript(sampleId: Id, next: Transcript, label: string, mergeKey?: string): void {
  store.dispatch(
    { type: 'setTranscript', sampleId, transcript: next },
    mergeKey ? { label, mergeKey } : { label },
  );
}

/** La letra AL DÍA del store (no la del render): entre dos clics pudo cambiar. */
function liveTranscript(sampleId: Id): Transcript | undefined {
  return store.project.transcripts?.[sampleId];
}

function seekTo(beat: number): void {
  engine.seek(beat);
  // Reflejo inmediato del caret sin esperar al frame de medidores (como la Playlist).
  useUiStore.setState({ positionBeats: beat });
}

export function Prompter() {
  const project = useProject();
  const playing = useUiStore((s) => s.playing);
  // La posición solo cuenta PARADO (el caret que mueve el usuario). Sonando,
  // `engine.onMeters` la reescribe ~20 veces/s: leerla en crudo re-renderizaba
  // el Apuntador entero y reiniciaba el rAF de abajo en cada frame de medidores,
  // el bucle que existe justo para no depender de ellos. Mismo selector que la
  // Playlist.
  const idlePos = useUiStore((s) => (s.playing ? -1 : s.positionBeats));

  const trackId = project.prompterTrackId ?? null;
  const options = useMemo(() => prompterTrackOptions(project), [project]);
  const audioSamples = useMemo(
    () => (trackId && project.playlistTracks[trackId] ? audioSamplesOfTrack(project, trackId) : []),
    [project, trackId],
  );
  const trackState = useMemo(
    () => prompterTrackState(project, trackId, audioSamples),
    [project, trackId, audioSamples],
  );
  const lines = useMemo(
    () => (trackState.kind === 'ready' && trackId ? prompterLines(project, trackId) : []),
    [project, trackId, trackState.kind],
  );

  // ── Tamaño de letra ──
  const [fontScale, setFontScale] = useState(readFontScale);
  const changeFont = (direction: 1 | -1) => {
    const next = stepFontScale(fontScale, direction);
    setFontScale(next);
    try {
      globalThis.localStorage?.setItem(FONT_SCALE_KEY, String(next));
    } catch {
      // Sin localStorage (modo privado, cuota): el tamaño dura la sesión.
    }
  };

  // ── Cursor: qué línea y qué palabra suenan ──
  const [cursor, setCursor] = useState<PrompterCursor>(NO_CURSOR);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  useEffect(() => {
    const apply = (beat: number) => {
      const next = prompterCursor(linesRef.current, beat);
      setCursor((prev) => (sameCursor(prev, next) ? prev : next));
    };
    if (!playing) {
      apply(idlePos);
      return;
    }
    // Sonando: `currentBeat()` extrapola entre frames de medidores (~46 ms), así
    // que el resaltado avanza palabra a palabra sin escalones. Solo hay render
    // cuando el cursor cambia (`sameCursor`), no en cada frame.
    let raf = 0;
    const tick = () => {
      apply(currentBeat());
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [playing, idlePos, lines]);

  // ── Selección y edición ──
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ key: string; target: LineTarget; text: string } | null>(null);
  const [fullView, setFullView] = useState<{ sampleId: Id; text: string; original: string } | null>(null);

  // ── Autoscroll ──
  const scrollerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef(new Map<string, HTMLDivElement>());
  const manualAt = useRef(-Infinity);
  const [resumeTick, setResumeTick] = useState(0);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstScroll = useRef(true);

  const markManualScroll = useCallback(() => {
    manualAt.current = performance.now();
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    // Al acabar la pausa se vuelve a centrar sin esperar a la siguiente línea.
    resumeTimer.current = setTimeout(() => setResumeTick((n) => n + 1), MANUAL_SCROLL_HOLD_MS);
  }, []);
  useEffect(
    () => () => {
      if (resumeTimer.current) clearTimeout(resumeTimer.current);
    },
    [],
  );

  const focusKey = cursor.focus >= 0 && lines[cursor.focus] ? lineKey(lines[cursor.focus]!) : null;
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !focusKey || editing || fullView) return;
    if (autoscrollPaused(manualAt.current, performance.now())) return;
    const el = lineRefs.current.get(focusKey);
    if (!el) return;
    const top = scrollTopFor(el.offsetTop, el.offsetHeight, scroller.clientHeight);
    if (Math.abs(scroller.scrollTop - top) < 2) return;
    // La primera vez (abrir el panel, cambiar de pista) salta sin animar: un
    // scroll suave desde arriba de una letra larga marea.
    scroller.scrollTo({ top, behavior: firstScroll.current ? 'auto' : 'smooth' });
    firstScroll.current = false;
  }, [focusKey, fontScale, resumeTick, editing, fullView, lines]);
  useEffect(() => {
    firstScroll.current = true;
  }, [trackId]);

  // ── Acciones ──
  const chooseTrack = (id: Id | null) => {
    if ((id ?? null) === trackId) return;
    store.dispatch({ type: 'setPrompterTrack', trackId: id }, { label: tr('Pista de la letra', 'Lyrics track') });
    setEditing(null);
    setFullView(null);
    setSelected(null);
  };

  const onWordClick = useCallback((line: PrompterLine, wordIndex: number) => {
    const word = line.words[wordIndex];
    if (!word) return;
    setSelected(lineKey(line));
    // Saltar a una palabra es pedir verla centrada: anula la pausa del scroll a mano.
    manualAt.current = -Infinity;
    seekTo(word.start);
  }, []);

  const startEdit = useCallback((line: PrompterLine) => {
    const target = lineEditTarget(line);
    if (!target) return;
    const key = lineKey(line);
    setSelected(key);
    setEditing({ key, target, text: target.text });
  }, []);

  // El guardado lee la edición de un ref y no de un updater de setState: un
  // updater con efectos (el dispatch) corre dos veces en StrictMode y metería
  // dos pasos de undo.
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const saveEdit = useCallback(() => {
    const cur = editingRef.current;
    if (!cur) return;
    const t = liveTranscript(cur.target.sampleId);
    const next = t ? lineEditResult(t, cur.target, cur.text) : null;
    if (next) commitTranscript(cur.target.sampleId, next, tr('Editar letra', 'Edit lyrics'));
    setEditing(null);
  }, []);

  const lineAction = useCallback((line: PrompterLine, action: 'earlier' | 'later' | 'join' | 'delete') => {
    const target = lineEditTarget(line);
    if (!target) return;
    const t = liveTranscript(target.sampleId);
    if (!t) return;
    setSelected(lineKey(line));
    if (action === 'earlier' || action === 'later') {
      const delta = action === 'earlier' ? -LINE_NUDGE_SECONDS : LINE_NUDGE_SECONDS;
      commitTranscript(target.sampleId, nudgeLine(t, target, delta), tr('Mover línea de letra', 'Move lyrics line'), nudgeMergeKey(target));
    } else if (action === 'join') {
      if (canJoinWithNext(t, target)) commitTranscript(target.sampleId, joinWithNext(t, target), tr('Unir líneas de letra', 'Join lyrics lines'));
    } else {
      commitTranscript(target.sampleId, deleteLine(t, target), tr('Borrar línea de letra', 'Delete lyrics line'));
    }
  }, []);

  const openFullView = (sampleId: Id) => {
    const t = liveTranscript(sampleId);
    if (!t) return;
    const text = fullLyricsText(t);
    setEditing(null);
    setFullView({ sampleId, text, original: text });
  };

  const saveFullView = () => {
    if (!fullView) return;
    const t = liveTranscript(fullView.sampleId);
    const next = t ? replaceFullLyrics(t, fullView.text) : null;
    if (next) commitTranscript(fullView.sampleId, next, tr('Editar letra', 'Edit lyrics'));
    setFullView(null);
  };

  // ── Zona de soltar ──
  const [dragOver, setDragOver] = useState(false);
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!isTrackDrag(e.dataTransfer.types)) return;
    e.preventDefault();
    if (!dragOver) setDragOver(true);
  };
  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    // dragleave salta también al pasar a un hijo: solo cuenta salir del panel.
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    setDragOver(false);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    setDragOver(false);
    if (!isTrackDrag(e.dataTransfer.types)) return;
    e.preventDefault();
    const id = acceptTrackDrop(store.project, e.dataTransfer.getData(TRACK_DRAG_MIME));
    if (id) chooseTrack(id);
  };

  const transcribedSamples = trackState.kind === 'ready' ? trackState.transcribed : [];
  const pendingSamples = trackState.kind === 'ready' || trackState.kind === 'untranscribed' ? trackState.pending : [];
  const currentTrackListed = trackId !== null && options.some((o) => o.id === trackId);
  const strayTrack = trackId && !currentTrackListed ? project.playlistTracks[trackId] : undefined;

  return (
    <div
      className={`prompter${dragOver ? ' is-drop' : ''}`}
      style={{ '--tp-scale': fontScale } as CSSProperties}
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="prompter-bar">
        <PopupButton
          label={tr('Pista de la letra', 'Lyrics track')}
          search={tr('Buscar pista', 'Search tracks')}
          size="sm"
          classic="prompter-select"
          value={trackId ?? ''}
          title={tr('Pista cuya letra se lee aquí', 'Track whose lyrics are read here')}
          options={[
            { value: '', label: tr('Elegir pista…', 'Choose track…') },
            ...(strayTrack ? [{ value: strayTrack.id, label: `${strayTrack.name} ${tr('(otro arreglo)', '(other arrangement)')}` }] : []),
            ...options.map((o) => ({ value: o.id, label: o.hasAudio ? o.name : tr(`${o.name} · sin audio`, `${o.name} · no audio`) })),
          ]}
          onChange={(id) => chooseTrack(id || null)}
        />
        <div className="prompter-bar-spacer" />
        {transcribedSamples.length > 0 && !fullView && (
          <button
            className="prompter-btn"
            onClick={() => openFullView(transcribedSamples[0]!)}
            title={tr('Editar toda la letra de una vez', 'Edit all the lyrics at once')}
          >
            {tr('Toda la letra', 'All lyrics')}
          </button>
        )}
        <div className="prompter-zoom" role="group" aria-label={tr('Tamaño de letra', 'Text size')}>
          <button className="prompter-btn" onClick={() => changeFont(-1)} title={tr('Letra más pequeña', 'Smaller text')}>
            A−
          </button>
          <button className="prompter-btn" onClick={() => changeFont(1)} title={tr('Letra más grande', 'Larger text')}>
            A+
          </button>
        </div>
      </div>

      {(trackState.kind === 'untranscribed' || (trackState.kind === 'ready' && pendingSamples.length > 0)) &&
        trackId && (
          <TranscribeBox
            trackId={trackId}
            samples={audioSamples}
            pending={pendingSamples}
            compact={trackState.kind === 'ready'}
          />
        )}
      {trackState.kind === 'ready' && pendingSamples.length === 0 && (
        <TranscribeErrors samples={audioSamples} />
      )}

      {fullView ? (
        <FullLyricsEditor
          sampleIds={transcribedSamples}
          value={fullView}
          onPick={openFullView}
          onChange={(text) => setFullView((v) => (v ? { ...v, text } : v))}
          onSave={saveFullView}
          onCancel={() => setFullView(null)}
        />
      ) : trackState.kind === 'none' ? (
        <EmptyState
          icon={<IconLyrics size={32} />}
          title={tr('Elige la pista de la voz', 'Pick the vocal track')}
          actions={
            <PopupButton
              label={tr('Pista cuya letra se lee aquí', 'Track whose lyrics are read here')}
              value=""
              options={[
                { value: '', label: tr('Elegir pista…', 'Choose track…') },
                ...options.map((o) => ({ value: o.id, label: o.hasAudio ? o.name : tr(`${o.name} · sin audio`, `${o.name} · no audio`) })),
              ]}
              onChange={(id) => chooseTrack(id || null)}
            />
          }
        >
          {tr('También puedes arrastrarla desde la Playlist.', 'You can also drag it from the Playlist.')}
        </EmptyState>
      ) : trackState.kind === 'no-audio' ? (
        <p className="prompter-empty">
          {tr(
            'Esta pista no tiene audio. Graba o suelta una voz en ella para leer su letra.',
            'This track has no audio. Record or drop a vocal on it to read its lyrics.',
          )}
        </p>
      ) : trackState.kind === 'untranscribed' ? null : lines.length === 0 ? (
        <p className="prompter-empty">
          {tr(
            'La letra está vacía en lo que suena de esta pista. Abre «Toda la letra» para escribirla.',
            'The lyrics are empty in what plays on this track. Open “All lyrics” to write them.',
          )}
        </p>
      ) : (
        <div
          className="prompter-scroll"
          ref={scrollerRef}
          onWheel={markManualScroll}
          onTouchMove={markManualScroll}
          onPointerDown={(e) => {
            // Agarrar la barra de scroll: el evento cae en el propio contenedor.
            if (e.target === e.currentTarget) markManualScroll();
          }}
        >
          <div className="prompter-spacer-top" />
          {lines.map((line, i) => {
            const key = lineKey(line);
            const t = liveTranscript(line.words[0]!.sampleId);
            const target = lineEditTarget(line);
            return (
              <PrompterLineRow
                key={key}
                line={line}
                tone={lineTone(i, cursor.focus, cursor.focus === cursor.activeLine)}
                activeWord={i === cursor.activeLine ? cursor.activeWord : -1}
                selected={selected === key}
                canJoin={!!t && !!target && canJoinWithNext(t, target)}
                editText={editing?.key === key ? editing.text : null}
                registerRef={lineRefs.current}
                onWordClick={onWordClick}
                onStartEdit={startEdit}
                onEditChange={(text) => setEditing((cur) => (cur ? { ...cur, text } : cur))}
                onEditSave={saveEdit}
                onEditCancel={() => setEditing(null)}
                onAction={lineAction}
              />
            );
          })}
          <div className="prompter-spacer-bottom" />
        </div>
      )}

      {dragOver && <div className="prompter-drop-hint">{tr('Suelta para leer esta pista', 'Drop to read this track')}</div>}
    </div>
  );
}

// ── Una línea ────────────────────────────────────────────────────────────────

interface LineRowProps {
  line: PrompterLine;
  tone: LineTone;
  activeWord: number;
  selected: boolean;
  canJoin: boolean;
  /** Texto en edición, o null si la línea no se está editando. */
  editText: string | null;
  registerRef: Map<string, HTMLDivElement>;
  onWordClick: (line: PrompterLine, wordIndex: number) => void;
  onStartEdit: (line: PrompterLine) => void;
  onEditChange: (text: string) => void;
  onEditSave: () => void;
  onEditCancel: () => void;
  onAction: (line: PrompterLine, action: 'earlier' | 'later' | 'join' | 'delete') => void;
}

/**
 * memo: mientras suena, solo cambian `tone`/`activeWord` de dos o tres líneas;
 * el resto no se vuelve a pintar en cada palabra. (Los manejadores de edición
 * cambian de identidad, pero solo importan en la línea que se edita.)
 */
const PrompterLineRow = memo(
  function PrompterLineRow({
    line,
    tone,
    activeWord,
    selected,
    canJoin,
    editText,
    registerRef,
    onWordClick,
    onStartEdit,
    onEditChange,
    onEditSave,
    onEditCancel,
    onAction,
  }: LineRowProps) {
    const key = lineKey(line);
    const setRef = (el: HTMLDivElement | null) => {
      if (el) registerRef.set(key, el);
      else registerRef.delete(key);
    };

    if (editText !== null) {
      const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        // Que Espacio o Suprimir no disparen los atajos globales mientras se escribe.
        e.stopPropagation();
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          onEditSave();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onEditCancel();
        }
        // Shift+Enter: el salto de línea por defecto del textarea, que
        // `replaceTranscriptRange` convierte en un corte de línea de la letra.
      };
      return (
        <div ref={setRef} className="prompter-line is-editing">
          <textarea
            className="prompter-edit"
            value={editText}
            rows={Math.max(1, editText.split('\n').length)}
            autoFocus
            spellCheck={false}
            onChange={(e) => onEditChange(e.target.value)}
            onKeyDown={onKeyDown}
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="prompter-edit-help">
            {tr('Enter guarda · Shift+Enter parte la línea · Esc cancela', 'Enter saves · Shift+Enter splits the line · Esc cancels')}
            <button className="prompter-btn" onMouseDown={(e) => e.preventDefault()} onClick={onEditSave}>
              {tr('Guardar', 'Save')}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        ref={setRef}
        className={`prompter-line is-${tone}${selected ? ' is-selected' : ''}`}
        onDoubleClick={() => onStartEdit(line)}
      >
        <div className="prompter-words">
          {line.words.map((word, i) => {
            const state = activeWord < 0 ? '' : i < activeWord ? ' is-sung' : i === activeWord ? ' is-now' : '';
            return (
              <button
                key={`${word.index}`}
                className={`prompter-word${state}`}
                onClick={() => onWordClick(line, i)}
                tabIndex={-1}
              >
                {word.text}
              </button>
            );
          })}
        </div>
        <div className="prompter-line-tools">
          <button className="prompter-tool" title={tr('Adelantar la línea 0.1 s', 'Move the line 0.1 s earlier')} onClick={() => onAction(line, 'earlier')}>
            ‹
          </button>
          <button className="prompter-tool" title={tr('Atrasar la línea 0.1 s', 'Move the line 0.1 s later')} onClick={() => onAction(line, 'later')}>
            ›
          </button>
          <button className="prompter-tool" title={tr('Editar la línea (doble clic)', 'Edit the line (double-click)')} onClick={() => onStartEdit(line)}>
            <IconPencil size={14} />
          </button>
          <button
            className="prompter-tool"
            title={tr('Unir con la siguiente', 'Join with the next one')}
            disabled={!canJoin}
            onClick={() => onAction(line, 'join')}
          >
            ⤵
          </button>
          <button className="prompter-tool" title={tr('Borrar la línea', 'Delete the line')} onClick={() => onAction(line, 'delete')}>
            <IconClose size={14} />
          </button>
        </div>
      </div>
    );
  },
  (a, b) =>
    a.line === b.line &&
    a.tone === b.tone &&
    a.activeWord === b.activeWord &&
    a.selected === b.selected &&
    a.canJoin === b.canJoin &&
    a.editText === b.editText &&
    // Mientras se edita, los manejadores cambian de identidad con cada tecla.
    (a.editText === null || (a.onEditChange === b.onEditChange && a.onEditCancel === b.onEditCancel)),
);

// ── Transcribir ──────────────────────────────────────────────────────────────

function sampleName(sampleId: Id): string {
  return store.project.samples[sampleId]?.name ?? 'Audio';
}

/** Descargar el modelo (si falta), transcribir, progreso por audio y errores. */
function TranscribeBox({
  trackId,
  samples,
  pending,
  compact,
}: {
  trackId: Id;
  samples: readonly Id[];
  pending: readonly Id[];
  compact: boolean;
}) {
  const ai = useAiLocal();
  const jobs = useTranscription((s) => s.jobs);
  useEffect(() => {
    void loadAiLocal();
  }, []);

  const desktop = !!globalThis.window?.orbit?.ai;
  const model = ai.models[ai.whisperModel];
  const installed = model?.installed === true;
  const download = ai.downloads[ai.whisperModel];
  const downloadError = ai.errors[ai.whisperModel];
  const running = samples.filter((id) => jobs[id]);

  let action: ReactNode = null;
  if (!desktop) {
    action = <span className="prompter-note">{tr('Transcribir requiere la app de escritorio.', 'Transcribing requires the desktop app.')}</span>;
  } else if (!ai.loaded) {
    action = <span className="prompter-note">{tr('Comprobando el modelo de transcripción…', 'Checking the transcription model…')}</span>;
  } else if (download) {
    const fraction = download.bytesTotal > 0 ? download.bytesDone / download.bytesTotal : 0;
    action = (
      <div className="prompter-progress-row">
        <span className="prompter-note">
          {tr('Descargando modelo…', 'Downloading model…')} {formatBytes(download.bytesDone)}
          {download.bytesTotal > 0 ? tr(` de ${formatBytes(download.bytesTotal)}`, ` of ${formatBytes(download.bytesTotal)}`) : ''}
        </span>
        <Progress fraction={fraction} />
      </div>
    );
  } else if (!installed) {
    const size = model && model.bytesTotal > 0 ? ` (${formatBytes(model.bytesTotal)})` : '';
    action = (
      <button className="prompter-btn is-primary" onClick={() => void downloadAiModel(ai.whisperModel)}>
        {tr('Descargar modelo', 'Download model')}
        {size}
      </button>
    );
  } else if (running.length === 0) {
    action = (
      <button className="prompter-btn is-primary" onClick={() => void transcribeTrack(trackId)}>
        {compact
          ? tr(`Transcribir lo que falta (${pending.length})`, `Transcribe what is missing (${pending.length})`)
          : tr('Transcribir la pista', 'Transcribe the track')}
      </button>
    );
  }

  return (
    <div className={`prompter-transcribe${compact ? ' is-compact' : ''}`}>
      {!compact && (
        <p className="prompter-note">
          {pending.length === 1
            ? tr('El audio de esta pista aún no tiene letra.', 'The audio on this track has no lyrics yet.')
            : tr(
                `Los ${pending.length} audios de esta pista aún no tienen letra.`,
                `The ${pending.length} audio files on this track have no lyrics yet.`,
              )}
          {desktop && !installed && !download && ai.loaded
            ? tr(
                ' Para transcribir hace falta el modelo de voz; se descarga una vez y funciona sin conexión.',
                ' Transcribing needs the speech model; it is downloaded once and works offline.',
              )
            : ''}
        </p>
      )}
      {action}
      {downloadError && <p className="prompter-error">{downloadError}</p>}
      {running.map((id) => (
        <div key={id} className="prompter-progress-row">
          <span className="prompter-note">
            {tr(`Transcribiendo «${sampleName(id)}»`, `Transcribing “${sampleName(id)}”`)}
          </span>
          <Progress fraction={jobs[id]!.fraction} />
          <button className="prompter-btn" onClick={() => void cancelTranscription(id)}>
            {tr('Cancelar', 'Cancel')}
          </button>
        </div>
      ))}
      <TranscribeErrors samples={samples} />
    </div>
  );
}

function TranscribeErrors({ samples }: { samples: readonly Id[] }) {
  const errors = useTranscription((s) => s.errors);
  const shown = samples.filter((id) => errors[id]);
  if (shown.length === 0) return null;
  return (
    <div className="prompter-errors">
      {shown.map((id) => (
        <p key={id} className="prompter-error">
          «{sampleName(id)}»: {errors[id]}
        </p>
      ))}
    </div>
  );
}

function Progress({ fraction }: { fraction: number }) {
  const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return (
    <div className="prompter-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="prompter-progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

// ── Toda la letra ────────────────────────────────────────────────────────────

function FullLyricsEditor({
  sampleIds,
  value,
  onPick,
  onChange,
  onSave,
  onCancel,
}: {
  sampleIds: readonly Id[];
  value: { sampleId: Id; text: string; original: string };
  onPick: (sampleId: Id) => void;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const dirty = value.text !== value.original;
  return (
    <div className="prompter-full">
      <div className="prompter-full-head">
        {sampleIds.length > 1 ? (
          <PopupButton
            label={tr('Audio de la letra', 'Lyrics audio')}
            search={tr('Buscar audio', 'Search audio')}
            size="sm"
            classic="prompter-select"
            value={value.sampleId}
            options={sampleIds.map((id) => ({ value: id, label: sampleName(id) }))}
            onChange={onPick}
          />
        ) : (
          <span className="prompter-full-title">{sampleName(value.sampleId)}</span>
        )}
        <div className="prompter-bar-spacer" />
        <button className="prompter-btn" onClick={onCancel}>
          {tr('Cancelar', 'Cancel')}
        </button>
        <button className="prompter-btn is-primary" onClick={onSave} disabled={!dirty}>
          {tr('Guardar', 'Save')}
        </button>
      </div>
      <textarea
        className="prompter-full-text"
        value={value.text}
        spellCheck={false}
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSave();
          }
        }}
      />
      <p className="prompter-note">
        {tr(
          'Una línea por renglón. Al guardar, los tiempos de todas las palabras se reparten de nuevo sobre el audio; para corregir una sola línea sin perder sus tiempos, edítala con doble clic. Ctrl+Enter guarda.',
          'One line per row. When saving, the timing of every word is spread over the audio again; to fix a single line without losing its timing, edit it with a double-click. Ctrl+Enter saves.',
        )}
      </p>
    </div>
  );
}
