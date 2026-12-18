/**
 * Vista de notas de voz («Melodyne ligero»): la curva de tono de la toma, cada
 * nota cantada y su destino. Arrastrar el destino en vertical lo mueve por
 * semitonos (`patchTunedNote` con `mergeKey`: un arrastre = un paso de undo, y
 * la nota queda `locked` para que un re-análisis no la cambie); doble clic deja
 * la nota sin corregir o la vuelve a corregir. Las flechas mueven la nota
 * elegida. Cambiar notas no cambia el audio hasta «Re-sintetizar».
 *
 * Antes de afinar hay VISTA PREVIA (`preview`): la curva de la toma sobre su
 * onda y, para cada nota cantada, el destino al que la llevaría la tonalidad
 * en uso (`previewTuneNotes`). Ahí no se edita nada: es para ver qué va a
 * corregir antes de pulsar «Aplicar».
 *
 * Toda la aritmética (encuadre, qué nota coge un clic, a qué semitono cae un
 * arrastre) vive en `vocal-notes-model.ts`; aquí solo se pinta y se despacha.
 * La paleta es `--vt-*`, literal por tema en `vocal-notes.css` (regla 4).
 */

import { useEffect, useRef, useState } from 'react';
import { projectKeyPitchClasses, tr, type ProjectKey, type TunedNote, type VocalTune } from '@orbit/core';
import { store } from '../../state/app';
import { TuneCancelledError } from '../../state/tune-worker-protocol';
import { useThemeVersion } from '../../theme/useThemeVersion';
import { capturePointer } from '../../widgets/pointer';
import { fitCanvas, TokenCache } from '../canvas/canvas-paint';
import { watchCanvasEnvironment } from '../canvas/canvas-env';
import type { AudioChannels } from './audio-edit-actions';
import { loadSampleChannels } from './audio-pcm';
import { notesBreakdown, shortKeyLabel } from './tune-panel-model';
import { analyzePitchCurve } from './tune-run';
import {
  curvePolylines,
  describeSung,
  dragTargetKey,
  fitNotesView,
  hitNote,
  noteBoxes,
  previewTuneNotes,
  semitoneRows,
  targetName,
  tuneNoteMergeKey,
  type NotesView,
  type PitchCurve,
} from './vocal-notes-model';
import './vocal-notes.css';

/** Vista previa antes de afinar: el PCM que suena y la tonalidad que se usaría. */
export interface NotesPreview {
  clipId: string;
  channels: AudioChannels;
  key: ProjectKey | null;
}

type Props =
  | {
      tune: VocalTune;
      preview?: undefined;
      /** Se tocó una nota (para avisar de que hay cambios sin re-sintetizar). */
      onEdited: () => void;
    }
  | { tune?: undefined; preview: NotesPreview; onEdited?: undefined };

/** Una nota vacía para los manejadores en vista previa (no se despacha nada). */
const NO_NOTES: TunedNote[] = [];

function patchNote(tune: VocalTune, noteId: string, patch: { targetKey?: number; bypass?: boolean; locked?: boolean }, label: string) {
  store.dispatch(
    { type: 'patchTunedNote', clipId: tune.clipId, noteId, patch },
    { label, mergeKey: tuneNoteMergeKey(tune.clipId, noteId, patch) },
  );
}

export function VocalNotesView({ tune, preview, onEdited }: Props) {
  const themeVersion = useThemeVersion();
  const [curve, setCurve] = useState<PitchCurve | null>(null);
  const [sourceDuration, setSourceDuration] = useState<number | null>(null);
  const [curveError, setCurveError] = useState<string | null>(null);
  const sourceSampleId = tune?.sourceSampleId;
  const previewChannels = preview?.channels;

  // La curva del ORIGINAL, en el worker. No se guarda en el proyecto (son
  // decenas de miles de frames): se lee al abrir la vista y por cada original.
  // En vista previa, la del PCM que ya tiene cargado el editor.
  useEffect(() => {
    const abort = new AbortController();
    setCurve(null);
    setCurveError(null);
    const ref = sourceSampleId ? store.project.samples[sourceSampleId] : undefined;
    if (!ref && !previewChannels) return;
    void (async () => {
      try {
        const ch = previewChannels ?? (ref ? await loadSampleChannels(ref) : null);
        if (abort.signal.aborted) return;
        if (!ch) {
          setCurveError(tr('No se pudo leer el audio original.', 'Could not read the original audio.'));
          return;
        }
        setSourceDuration(ch.duration);
        const c = await analyzePitchCurve(ch, abort.signal);
        if (!abort.signal.aborted) setCurve(c);
      } catch (err) {
        if (err instanceof TuneCancelledError || abort.signal.aborted) return;
        setCurveError(err instanceof Error ? err.message : tr('No se pudo leer la curva de tono.', 'Could not read the pitch curve.'));
      }
    })();
    return () => abort.abort();
  }, [sourceSampleId, previewChannels]);

  const keyInUse = tune ? (tune.key ?? null) : (preview?.key ?? null);
  const scalePcs = keyInUse ? projectKeyPitchClasses(keyInUse) : null;
  // En vista previa las notas salen de la curva y la escala (puro y barato:
  // una pasada por la curva en cada render, como el resto de esta vista).
  const notes: readonly TunedNote[] = tune ? tune.notes : curve ? previewTuneNotes(curve, scalePcs) : NO_NOTES;
  const lastEnd = notes.reduce((m, n) => Math.max(m, n.end), 0);
  const duration = sourceDuration ?? Math.max(1, lastEnd + 0.5);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  /** Tokens `--vt-*` del tema: una lectura por versión de tema (no en cada dibujo). */
  const [tokens] = useState(() => new TokenCache());
  /** Cambió el dpr (ventana a otra pantalla) o cargó una fuente: repintar. */
  const [, setEnvTick] = useState(0);
  useEffect(
    () => watchCanvasEnvironment(wrapRef.current?.ownerDocument.defaultView ?? window, () => setEnvTick((t) => t + 1)),
    [],
  );
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<{ noteId: string; startKey: number; startY: number; lastKey: number } | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => setSize({ w: wrap.clientWidth, h: wrap.clientHeight }));
    ro.observe(wrap);
    setSize({ w: wrap.clientWidth, h: wrap.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Sin memos: el store muta el proyecto EN SITIO (ver `useProject`), así que
  // la misma `tune` llega con sus notas cambiadas tras un arrastre y un memo
  // por referencia pintaría lo viejo. Todo esto es aritmética de unas pocas
  // notas y una pasada por la curva: se recalcula en cada render.
  //
  // El encuadre se fija con lo CANTADO y la curva, no con los destinos que se
  // están arrastrando: si no, la vista se movería bajo el ratón.
  const view: NotesView = fitNotesView(
    notes.map((n) => ({ detectedCents: n.detectedCents, targetKey: Math.round(n.detectedCents / 100) })),
    curve,
    duration,
    size.w,
    size.h,
  );
  const boxes = noteBoxes(notes, view);
  const lines = curve ? curvePolylines(curve, view) : [];

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas || size.w === 0 || size.h === 0) return;
    // `fitCanvas` (03-H6, 00-H1): búfer redondeado y escala exacta con el dpr
    // de la ventana dueña. Antes, a 125/150 %, cada dibujo reasignaba (y
    // borraba) el búfer y la escala no casaba con él: borroso.
    const sz = fitCanvas(canvas, size.w, size.h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(sz.scaleX, 0, 0, sz.scaleY, 0, 0);
    tokens.sync(themeVersion, canvas.ownerDocument);
    let css: CSSStyleDeclaration | null = null;
    const read = (name: string) => (css ??= getComputedStyle(canvas)).getPropertyValue(name);
    const col = (name: string) => tokens.get(name, read);
    const { w, h } = size;
    ctx.fillStyle = col('--vt-bg');
    ctx.fillRect(0, 0, w, h);

    // Vista previa: la onda de la toma detrás, tenue, para ver DÓNDE cae cada
    // nota de lo que se va a corregir.
    if (previewChannels) {
      const { left, right } = previewChannels;
      const n = left.length;
      const total = Math.max(1e-3, view.t1 - view.t0);
      ctx.fillStyle = col('--vt-sung');
      ctx.globalAlpha = 0.5;
      for (let x = 0; x < w; x++) {
        const i0 = Math.floor(((x / w) * total * previewChannels.rate));
        const i1 = Math.min(n, Math.max(i0 + 1, Math.floor((((x + 1) / w) * total * previewChannels.rate))));
        if (i0 >= n) break;
        let peak = 0;
        const step = Math.max(1, Math.floor((i1 - i0) / 64));
        for (let i = i0; i < i1; i += step) {
          const a = Math.abs((left[i]! + right[i]!) * 0.5);
          if (a > peak) peak = a;
        }
        const half = peak * (h / 2 - 4);
        ctx.fillRect(x, h / 2 - half, 1, Math.max(1, half * 2));
      }
      ctx.globalAlpha = 1;
    }

    // Rejilla: una fila por semitono; la escala de la afinación, resaltada.
    const rows = semitoneRows(view, scalePcs);
    const rowH = Math.max(1, (100 / (view.hi - view.lo)) * h);
    for (const r of rows) {
      if (r.inScale && scalePcs) {
        ctx.fillStyle = col('--vt-row-scale');
        ctx.fillRect(0, r.y - rowH / 2, w, rowH);
      }
      ctx.fillStyle = col(r.isC ? '--vt-row-c' : '--vt-row-line');
      ctx.fillRect(0, Math.round(r.y + rowH / 2), w, 1);
    }

    // Lo cantado: barra tenue a la altura del centro detectado.
    const bar = Math.max(4, Math.min(12, rowH * 0.7));
    for (const b of boxes) {
      ctx.fillStyle = col('--vt-sung');
      ctx.fillRect(b.x0, b.yDetected - bar / 2, Math.max(2, b.x1 - b.x0), bar);
    }

    // La curva de tono.
    ctx.strokeStyle = col('--vt-curve');
    ctx.lineWidth = 1.5;
    for (const line of lines) {
      ctx.beginPath();
      ctx.moveTo(line[0]!, line[1]!);
      for (let i = 2; i < line.length; i += 2) ctx.lineTo(line[i]!, line[i + 1]!);
      ctx.stroke();
    }

    // Destinos: barra llena (sin corregir = hueca) y el salto que se corrige.
    ctx.font = `10px ${col('font-family')}`;
    ctx.textBaseline = 'middle';
    for (const b of boxes) {
      const width = Math.max(2, b.x1 - b.x0);
      if (!b.bypass && Math.abs(b.yTarget - b.yDetected) > 1) {
        ctx.strokeStyle = col('--vt-link');
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(b.x0 + width / 2, b.yDetected);
        ctx.lineTo(b.x0 + width / 2, b.yTarget);
        ctx.stroke();
      }
      const sel = b.id === selected;
      if (b.bypass) {
        ctx.strokeStyle = col('--vt-bypass');
        ctx.lineWidth = 1;
        ctx.strokeRect(b.x0 + 0.5, b.yTarget - bar / 2 + 0.5, width - 1, bar - 1);
      } else {
        ctx.fillStyle = col(sel ? '--vt-target-sel' : '--vt-target');
        ctx.fillRect(b.x0, b.yTarget - bar / 2, width, bar);
      }
      if (sel) {
        ctx.strokeStyle = col('--vt-target-sel');
        ctx.lineWidth = 2;
        ctx.strokeRect(b.x0 - 1, b.yTarget - bar / 2 - 1, width + 2, bar + 2);
      }
      if (width > 26) {
        ctx.fillStyle = col(b.bypass ? '--vt-label-dim' : '--vt-label');
        ctx.fillText(targetName(b.targetKey), b.x0 + 3, b.yTarget - bar / 2 - 7);
      }
    }
  };

  // Cada render (cambio de notas, de tema, de tamaño o de selección) repinta.
  useEffect(() => {
    draw();
  });

  const pointAt = (e: React.PointerEvent | React.MouseEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !canvasRef.current) return;
    const { x, y } = pointAt(e);
    const hit = hitNote(boxes, x, y, view);
    setSelected(hit?.id ?? null);
    // En vista previa se elige (para leer qué le pasa) pero no se arrastra.
    if (!hit || !tune) return;
    drag.current = { noteId: hit.id, startKey: hit.targetKey, startY: y, lastKey: hit.targetKey };
    capturePointer(canvasRef.current, e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { x, y } = pointAt(e);
    const d = drag.current;
    if (!d || !tune) {
      canvas.style.cursor = tune && hitNote(boxes, x, y, view) ? 'ns-resize' : 'default';
      return;
    }
    const key = dragTargetKey(view, d.startKey, d.startY, y);
    if (key === d.lastKey) return;
    d.lastKey = key;
    patchNote(tune, d.noteId, { targetKey: key, locked: true }, tr('Mover nota de la voz', 'Move vocal note'));
  };

  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (d && d.lastKey !== d.startKey) onEdited?.();
  };

  const toggleBypass = (noteId: string) => {
    if (!tune) return;
    const note = tune.notes.find((n) => n.id === noteId);
    if (!note) return;
    patchNote(
      tune,
      noteId,
      { bypass: !note.bypass, locked: true },
      note.bypass ? tr('Corregir nota de la voz', 'Correct vocal note') : tr('Dejar nota sin corregir', 'Leave note uncorrected'),
    );
    onEdited?.();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const { x, y } = pointAt(e);
    const hit = hitNote(boxes, x, y, view);
    if (hit) toggleBypass(hit.id);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!selected || !tune) return;
    const note = tune.notes.find((n) => n.id === selected);
    if (!note) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const key = Math.max(0, Math.min(127, note.targetKey + (e.key === 'ArrowUp' ? 1 : -1)));
      if (key !== note.targetKey) {
        patchNote(tune, note.id, { targetKey: key, locked: true }, tr('Mover nota de la voz', 'Move vocal note'));
        onEdited?.();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      toggleBypass(note.id);
    }
  };

  const sel = selected ? notes.find((n) => n.id === selected) : undefined;
  const previewLine = !tune && curve
    ? tr(
        `Vista previa${keyInUse ? ` en ${shortKeyLabel(keyInUse)}` : ' cromática'}: ${notesBreakdown({ notes: [...notes] })}. Nada cambia hasta «Aplicar».`,
        `${keyInUse ? `Preview in ${shortKeyLabel(keyInUse)}` : 'Chromatic preview'}: ${notesBreakdown({ notes: [...notes] })}. Nothing changes until “Apply”.`,
      )
    : null;

  return (
    <div className="vt-view">
      <div className="vt-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="vt-canvas"
          tabIndex={0}
          aria-label={
            tune
              ? tr('Notas de la voz: arrastra un destino para cambiarlo', 'Vocal notes: drag a target to change it')
              : tr(
                  'Vista previa de la afinación: la curva de la voz y la nota a la que iría cada una',
                  'Tuning preview: the vocal curve and the note each one would go to',
                )
          }
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onDoubleClick={onDoubleClick}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="vt-bar">
        {sel ? (
          <>
            <span>
              {tr('Cantada', 'Sung')} <b>{describeSung(sel.detectedCents)}</b> → {tr('destino', 'target')}{' '}
              <b>{targetName(sel.targetKey)}</b>
              {sel.bypass ? tr(' (sin corregir)', ' (uncorrected)') : ''}
            </span>
            {tune && (
              <button className="tbtn" onClick={() => toggleBypass(sel.id)}>
                {sel.bypass ? tr('Corregir esta nota', 'Correct this note') : tr('Dejar sin corregir', 'Leave uncorrected')}
              </button>
            )}
          </>
        ) : (
          <span>
            {curveError ??
              previewLine ??
              (curve
                ? tr('Elige una nota para ver qué se corrige.', 'Pick a note to see what gets corrected.')
                : tr('Leyendo la curva de tono…', 'Reading the pitch curve…'))}
          </span>
        )}
        <span className="vt-legend">
          {tune
            ? tr(
                'Arrastra un destino para cambiarlo · doble clic: sin corregir · ↑↓ mueven la nota elegida',
                'Drag a target to change it · double-click: uncorrected · ↑↓ move the selected note',
              )
            : tr(
                'Línea: lo que cantas · barra: la nota a la que se lleva · tras aplicar, cada destino se puede mover',
                'Line: what you sing · bar: the note it is taken to · after applying, each target can be moved',
              )}
        </span>
      </div>
    </div>
  );
}
