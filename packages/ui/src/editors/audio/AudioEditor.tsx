/**
 * Editor de audio (Edison mini): forma de onda del sample de un clip de audio
 * con recorte por asas (audioOffset + length del clip, no destructivo),
 * ganancia del clip, escucha, y operaciones destructivas (normalizar,
 * reverse, fades) que generan un sample procesado NUEVO — se guarda como
 * grabación, se registra y el clip pasa a apuntarle, todo en un undo.
 *
 * Ese "se guarda como grabación" deja un `.wav` en disco por operación, y de
 * ahí salen las dos cosas que este archivo hace además de dibujar: el nombre va
 * por CONTENIDO (`editFileName`, que de paso cierra un pisado silencioso) y
 * cada escritura se ANOTA (`noteRecordingWritten`) para que la política de
 * disco de `state/sample-gc.ts` pueda decidir después, en un momento seguro, si
 * alguna vez sobra.
 *
 * «Afinar al tema» vive en su panel (`TunePanel.tsx`) y su vista de notas
 * (`VocalNotesView.tsx`); se abre con el botón de la barra o desde el menú
 * Audio / la paleta (`state/flow-tune.ts`, que pide el panel al frente por
 * `useTuneFlowStore`). Nada de afinar corre en el hilo de UI. Al abrir el
 * panel sobre una toma sin afinar, la vista de notas sale en VISTA PREVIA: qué
 * va a corregir, antes de pulsar «Aplicar».
 *
 * En una toma de voz (`isVocalTake`) no se ofrece cambiar el tempo del tema por
 * el que «detectó» en la voz: el pulso de una voz no es el tempo.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatGain, formatUnit, newId, tr, vocalTuneOf, type Clip, type Command, type ProjectKey, type SampleRef } from '@orbit/core';
import { detectTransients } from '@orbit/engine';
import {
  analyzeSampleRef,
  confidenceLabel,
  formatBpm,
  retimedLengthBeats,
  summaryKeyName,
  tempoToApply,
  useAudioAnalysisError,
  useAudioAnalysisFor,
  useAudioAnalysisPending,
} from '../../state/audio-analysis';
import { IconMinus, IconPlay, IconPlus, IconTrim } from '../../icons';
import { Button, EmptyState, IconButton } from '../../kit';
import { useUiStyle } from '../../kit/use-ui-style';
import { EditorBar } from '../bar/EditorBar';
import { readableOn } from '../playlist/clip-ink';
import { zoomedWidth } from '../bar/zoom';
import { importAudioToPlaylist } from '../../palette/import-audio';
import { openVoicePrep } from '../../state/record-prep';
import { engine, ensureAudioReady, store } from '../../state/app';
import { notifyBanner } from '../../state/bounce';
import { useTuneFlowStore } from '../../state/flow-tune';
import { useProject } from '../../state/useProject';
import { useUiStore } from '../../state/ui';
import { useThemeVersion } from '../../theme/useThemeVersion';
import { capturePointer } from '../../widgets/pointer';
import { Knob } from '../../widgets/Knob';
import { naturalRatePieces, projectTempoMap, sourceSecAtSongBeat, trimAudioWindow, trimStartShift } from '../clip-slice';
import { fitCanvas, identityOf, TokenCache } from '../canvas/canvas-paint';
import { watchCanvasEnvironment } from '../canvas/canvas-env';
import { playheadSignature, playheadWidth, snapToDevice } from '../canvas/playhead-layer';
import { createAudioEditActions, type AudioChannels as Channels } from './audio-edit-actions';
import { useMissingSamples } from '../../state/missing-samples';
import { clearEditorPcm, loadSampleChannels } from './audio-pcm';
import { isVocalTake, joinPitch, PITCH_SEMITONES_MAX, pitchLabel, splitPitch } from './tune-panel-model';
import { TunePanel } from './TunePanel';
import { VocalNotesView } from './VocalNotesView';
import './audio-editor.css';

/** Misma tonalidad (raíz + escala)? Una deducida llega como objeto nuevo. */
function sameKey(a: ProjectKey | null, b: ProjectKey | null): boolean {
  return a === b || (!!a && !!b && a.root === b.root && a.scale === b.scale);
}

/** Distancia al asa de recorte que cuenta como "quiero estirar", en px. */
const TRIM_EDGE_PX = 8;

type AudioOp = 'normalize' | 'reverse' | 'fadein' | 'fadeout';

/** Nombres del glosario (`shell/glossary.ts`): Invertir, Entrada suave, Salida suave. */
const OP_LABELS: Record<AudioOp, string> = {
  normalize: tr('Normalizar', 'Normalize'),
  reverse: tr('Invertir', 'Reverse'),
  fadein: tr('Entrada suave', 'Fade in'),
  fadeout: tr('Salida suave', 'Fade out'),
};

/** La confianza del análisis (`confidenceLabel` devuelve la clave), dicha. */
const CONFIDENCE_TEXT: Record<'alta' | 'media' | 'baja', string> = {
  alta: tr('alta', 'high'),
  media: tr('media', 'medium'),
  baja: tr('baja', 'low'),
};

function applyOp(op: AudioOp, ch: Channels): { left: Float32Array; right: Float32Array } {
  const left = ch.left.slice();
  const right = ch.right.slice();
  const n = left.length;
  if (op === 'normalize') {
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
      if (a > peak) peak = a;
    }
    const g = peak > 0 ? 0.97 / peak : 1;
    for (let i = 0; i < n; i++) {
      left[i]! *= g;
      right[i]! *= g;
    }
  } else if (op === 'reverse') {
    left.reverse();
    right.reverse();
  } else {
    // Fades lineales: 100 ms de entrada, 300 ms de salida.
    const len = Math.min(n, Math.round(ch.rate * (op === 'fadein' ? 0.1 : 0.3)));
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const idx = op === 'fadein' ? i : n - 1 - i;
      left[idx]! *= t;
      right[idx]! *= t;
    }
  }
  return { left, right };
}

export function AudioEditor() {
  const project = useProject();
  const audioClipId = useUiStore((s) => s.audioClipId);
  const themeVersion = useThemeVersion();

  const clip = audioClipId ? project.clips[audioClipId] : undefined;
  const sample = clip?.sampleId ? project.samples[clip.sampleId] : undefined;
  const analysis = useAudioAnalysisFor(sample);
  const analysisPending = useAudioAnalysisPending(sample);
  const analysisError = useAudioAnalysisError(sample);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const drag = useRef<'start' | 'end' | null>(null);
  const [channels, setChannels] = useState<Channels | null>(null);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(1);
  const classic = useUiStyle() === 'classic';
  /** El de la pista donde está el clip: es el mismo que tiene en la Playlist. */
  const waveColor = clip ? clip.color ?? project.playlistTracks[clip.playlistTrackId]?.color ?? null : null;
  const [loadedSample, setLoadedSample] = useState<SampleRef | null>(null);
  const [editActions] = useState(() => createAudioEditActions(setBusy));

  // Cerrar o cambiar el clip invalida la operación anterior inmediatamente
  // en su controlador; el listener de reemplazo también cubre mismos IDs.
  useEffect(() => () => editActions.cancel(), [editActions, audioClipId, sample]);
  /** Transientes detectados (segundos desde el inicio del sample). */
  const [slices, setSlices] = useState<number[] | null>(null);
  /** Panel «Afinar al tema» y su vista de notas (en lugar de la onda). */
  const [tuneOpen, setTuneOpen] = useState(false);
  const [notesShown, setNotesShown] = useState(false);
  const [notesDirty, setNotesDirty] = useState(false);
  /** La tonalidad con la que afinaría el panel (la usa la vista previa de notas). */
  const [previewKey, setPreviewKey] = useState<ProjectKey | null>(null);
  const onKeyInUse = useCallback(
    (key: ProjectKey | null) => setPreviewKey((prev) => (sameKey(prev, key) ? prev : key)),
    [],
  );
  const tuneRequest = useTuneFlowStore((s) => s.request);

  /**
   * Abre (o cierra) el panel de afinar. Sobre una toma sin afinar abre ya con
   * la vista previa de lo que va a corregir en lugar de la onda.
   */
  const openTune = useCallback(
    (open: boolean) => {
      setTuneOpen(open);
      if (open && audioClipId && !vocalTuneOf(store.project, audioClipId)) setNotesShown(true);
    },
    [audioClipId],
  );

  // «Afinar al tema…» del menú Audio o de la paleta: panel al frente.
  useEffect(() => {
    if (tuneRequest && tuneRequest.clipId === audioClipId) {
      setTuneOpen(true);
      // Sin afinar todavía: abre con la vista previa de lo que va a corregir.
      if (!vocalTuneOf(store.project, tuneRequest.clipId)) setNotesShown(true);
      // Atendida: volver a este clip más tarde no reabre el panel solo.
      useTuneFlowStore.setState({ request: null });
    }
  }, [tuneRequest, audioClipId]);

  // Otro clip: la vista de notas y sus cambios pendientes eran del anterior.
  useEffect(() => {
    setNotesShown(false);
    setNotesDirty(false);
  }, [audioClipId]);

  // Carga (cacheada) del PCM al cambiar de sample.
  const missing = useMissingSamples((s) => sample !== undefined && s.refs[sample.id] !== undefined);
  useEffect(() => {
    let alive = true;
    setChannels(null);
    setLoadedSample(null);
    setSlices(null);
    if (!sample) return;
    void loadSampleChannels(sample).then((ch) => {
      if (alive) { setChannels(ch); setLoadedSample(sample); }
    });
    return () => {
      alive = false;
    };
    // `missing`: al recuperarlo con «Buscar carpeta…» el sample es el mismo y hay que releerlo.
  }, [sample, missing]);

  // El análisis se pide al abrir el editor: cubre los audios que ya estaban en
  // el proyecto (o que entraron antes de que existiera el disparo al colocar) y
  // reutiliza el caché por hash si ya se midió. Nunca bloquea: va en worker.
  useEffect(() => {
    if (sample && !missing) void analyzeSampleRef(sample);
  }, [sample, missing]);

  /**
   * Aplica un BPM al proyecto. El clip abierto se reajusta para conservar sus
   * segundos de audio: al cambiar el tempo, un largo fijo en beats acortaría el
   * tema y se comería el final. Con time-stretch no se toca — ahí el audio se
   * estira para llenar el clip por diseño.
   */
  const applyBpm = useCallback(
    (bpm: number) => {
      if (!clip) return;
      const tempo = tempoToApply(bpm);
      if (Math.abs(project.tempo - tempo) < 1e-6) return;
      const commands: Command[] = [{ type: 'setTempo', tempo }];
      if (!clip.audioStretch) {
        commands.push({
          type: 'patchClips',
          patches: [
            { id: clip.id, length: retimedLengthBeats(clip.length, project.tempo, tempo) },
          ],
        });
      }
      const label = tr(`Tempo detectado: ${formatBpm(tempo)} BPM`, `Detected tempo: ${formatBpm(tempo)} BPM`);
      store.dispatch(
        commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
        { label },
      );
      notifyBanner(tr(`Tempo del proyecto: ${formatBpm(tempo)} BPM.`, `Project tempo: ${formatBpm(tempo)} BPM.`));
    },
    [clip, project.tempo],
  );

  // Al cerrarse el editor, su caché PCM se queda sin lector: `loadSampleChannels`
  // es el único que la lee, y fuera del editor solo la usa de paso «Afinar al
  // tema» lanzado desde el menú o desde Claude. Hasta ahora esas dos entradas
  // sobrevivían al panel y esperaban al próximo CAMBIO DE PROYECTO, que es el
  // barrido de otra cosa — el mismo patrón de los otros dos huecos de esta
  // tarjeta: alta garantizada, baja a cargo de nadie.
  //
  // Va en un efecto propio con deps vacías, no en el `cleanup` del de arriba, y
  // ahí está la diferencia que importa: aquel corre en CADA cambio de sample y
  // tirar allí la entrada mataría justo el par que el tope de recencia existe
  // para conservar (Normalizar y Ctrl+Z, `AUDIO_EDITOR_PCM_ENTRIES`). Este
  // corre solo al desmontar, que es el único momento en que el consumidor de
  // verdad se fue (`InternalWindow` desmonta al cerrar la ventana). Reabrir
  // cuesta una relectura de disco de UN sample: lo mismo que abrirlo la primera
  // vez, y es un gesto explícito del usuario.
  useEffect(
    () => () => {
      clearEditorPcm();
    },
    [],
  );

  const secPerBeat = 60 / project.tempo;
  const offsetSec = clip?.audioOffset ?? 0;
  const clipSec = clip?.audioStretch
    ? clip.audioSourceLength ?? Math.max(0, (channels?.duration ?? sample?.duration ?? 0) - offsetSec)
    : (clip?.length ?? 0) * secPerBeat;

  // ── Dibujo ────────────────────────────────────────────────────────────────

  /** Capa del cursor de reproducción (03-H12), encima de la onda y sin eventos. */
  const overlayRef = useRef<HTMLCanvasElement>(null);
  /** Lo que enseña ahora la capa del cursor (`playheadSignature`). */
  const playheadShown = useRef('');
  /** Tokens del tema, una lectura por versión de tema y documento. */
  const [tokens] = useState(() => new TokenCache());
  const tokenReader = useCallback(
    (canvas: HTMLCanvasElement) => {
      tokens.sync(themeVersion, canvas.ownerDocument);
      let style: CSSStyleDeclaration | null = null;
      const read = (name: string) => (style ??= getComputedStyle(canvas)).getPropertyValue(name);
      return (name: string) => tokens.get(name, read);
    },
    [tokens, themeVersion],
  );

  /*
   * El lienzo se ajusta con `fitCanvas` (03-H6, 00-H1): búfer redondeado y
   * escala exacta, con el dpr de la ventana DUEÑA (el editor desacoplado en
   * otra pantalla). Comparando el búfer con el ancho por dpr sin redondear, a 1,25/1,5 el
   * búfer se reasignaba —y se borraba— en cada dibujo y salía borroso.
   */
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w === 0 || h === 0) return;
    const size = fitCanvas(canvas, w, h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
    const col = tokenReader(canvas);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = col('--surface');
    ctx.fillRect(0, 0, w, h);

    if (!channels) {
      ctx.fillStyle = col('--text-dim');
      ctx.font = `600 11px ${col('font-family')}`;
      ctx.fillText(tr('Cargando forma de onda…', 'Loading waveform…'), 12, h / 2);
      return;
    }

    // Forma de onda (mono para pintar): min/max por columna.
    const { left, right } = channels;
    const n = left.length;
    ctx.strokeStyle = col('--border');
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
    // Dos tonos: el pico, y encima el nivel medio (RMS), que es lo que se oye fuerte.
    // En «Clásico», la de siempre: el pico, entero y del acento.
    ctx.fillStyle = waveColor && !classic ? readableOn(waveColor, col('--surface')) : col('--accent-mark');
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((x / w) * n);
      const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * n));
      let min = 1;
      let max = -1;
      let power = 0;
      let count = 0;
      for (let i = i0; i < i1; i += Math.max(1, Math.floor((i1 - i0) / 64))) {
        const s = (left[i]! + right[i]!) * 0.5;
        if (s < min) min = s;
        if (s > max) max = s;
        power += s * s;
        count++;
      }
      const y0 = h / 2 - max * (h / 2 - 4);
      const y1 = h / 2 - min * (h / 2 - 4);
      ctx.globalAlpha = classic ? 1 : 0.38;
      ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      if (classic) continue;
      const rms = Math.sqrt(power / count) * (h / 2 - 4);
      ctx.globalAlpha = 0.7;
      ctx.fillRect(x, h / 2 - rms, 1, Math.max(1, rms * 2));
    }

    ctx.globalAlpha = 1;

    // Región del clip + asas.
    const dur = channels.duration;
    const x0 = (offsetSec / dur) * w;
    const x1 = (Math.min(dur, offsetSec + clipSec) / dur) * w;
    ctx.fillStyle = col('--text');
    ctx.globalAlpha = 0.08;
    ctx.fillRect(0, 0, x0, h);
    ctx.fillRect(x1, 0, w - x1, h);
    ctx.globalAlpha = 1;
    ctx.fillStyle = col('--meter-hot');
    ctx.fillRect(x0, 0, 2, h);
    ctx.fillRect(x1 - 2, 0, 2, h);
    ctx.fillRect(x0, 0, 8, 8);
    ctx.fillRect(x1 - 8, h - 8, 8, 8);

    // Transientes detectados: línea punteada por corte.
    if (slices && slices.length > 0) {
      ctx.strokeStyle = col('--meter');
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      for (const t of slices) {
        const x = (t / dur) * w;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Si el tamaño cambió, la capa del cursor crece con el lienzo.
    playheadRef.current();
  }, [channels, offsetSec, clipSec, tokenReader, slices, waveColor, classic]);

  const tempoMap = useMemo(
    () => projectTempoMap(Object.values(project.markers), project.tempo),
    [project],
  );

  /**
   * El cursor de reproducción sobre la onda (03-H12): dónde va la canción
   * DENTRO de este clip, pasado a segundos del sample con la misma aritmética
   * que el motor (`sourceSecAtSongBeat`). Solo sonando en modo canción y con
   * el cursor dentro del clip; solo repinta si cambia su columna de píxel.
   */
  const drawPlayhead = useCallback(() => {
    const canvas = overlayRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w === 0 || h === 0) return;
    const size = fitCanvas(canvas, w, h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const ui = useUiStore.getState();
    const c = audioClipId ? store.project.clips[audioClipId] : undefined;
    const dur = channels?.duration ?? 0;
    const sec =
      c && dur > 0 && ui.playing && ui.playMode === 'song'
        ? sourceSecAtSongBeat(c, ui.positionBeats, dur, tempoMap, store.project.tempo)
        : null;
    const visible = sec !== null;
    const x = visible ? (sec / dur) * w : 0;
    const signature = playheadSignature({
      canvas: identityOf(canvas),
      width: size.width,
      height: size.height,
      theme: themeVersion,
      visible,
      line: true,
      x,
      scale: size.scaleX,
    });
    if (signature === playheadShown.current) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    playheadShown.current = signature;
    ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!visible) return;
    ctx.fillStyle = tokenReader(canvas)('--warn');
    ctx.fillRect(snapToDevice(x, size.scaleX), 0, playheadWidth(size.scaleX), h);
  }, [audioClipId, channels, tempoMap, themeVersion, tokenReader]);
  const playheadRef = useRef(drawPlayhead);
  playheadRef.current = drawPlayhead;

  const playing = useUiStore((s) => s.playing);
  const playMode = useUiStore((s) => s.playMode);
  // Sonando: cada fotograma solo mueve la capa del cursor. Al parar, una
  // última pasada lo quita.
  useEffect(() => {
    drawPlayhead();
    if (!playing || playMode !== 'song') return;
    let raf = 0;
    const loop = () => {
      drawPlayhead();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, playMode, drawPlayhead]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [draw]);

  // El dpr (ventana a otra pantalla) y las fuentes que terminan de cargar.
  useEffect(
    () => watchCanvasEnvironment(wrapRef.current?.ownerDocument.defaultView ?? window, draw),
    [draw],
  );

  // ── Asas de recorte ───────────────────────────────────────────────────────

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas || !channels || !clip) return;
      // Solo el botón izquierdo recorta: el derecho abre menús/gestos del
      // sistema y antes bastaba un clic derecho sobre la onda para trimearla.
      if (e.button !== 0) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const dur = channels.duration;
      const x0 = (offsetSec / dur) * rect.width;
      const x1 = (Math.min(dur, offsetSec + clipSec) / dur) * rect.width;
      /*
       * El recorte tiene ASAS, no "la mitad más cercana": antes cualquier clic
       * sobre la onda elegía un borde y el primer move ya recortaba, así que un
       * clic con un píxel de temblor se comía el clip hasta el cursor. Ahora
       * hay que caer a 8 px del borde; fuera de ahí el clic no hace nada.
       */
      const nearStart = Math.abs(x - x0) <= TRIM_EDGE_PX;
      const nearEnd = Math.abs(x - x1) <= TRIM_EDGE_PX;
      if (!nearStart && !nearEnd) return;
      drag.current =
        nearStart && (!nearEnd || Math.abs(x - x0) <= Math.abs(x - x1)) ? 'start' : 'end';
      capturePointer(canvas, e.pointerId);
    },
    [channels, clip, offsetSec, clipSec],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const canvas0 = canvasRef.current;
      if (canvas0 && channels && clip) {
        // El cursor solo se anuncia sobre las asas; fuera de ellas no hay gesto.
        const r = canvas0.getBoundingClientRect();
        const x = e.clientX - r.left;
        const dur = channels.duration;
        const x0 = (offsetSec / dur) * r.width;
        const x1 = (Math.min(dur, offsetSec + clipSec) / dur) * r.width;
        canvas0.style.cursor =
          Math.abs(x - x0) <= TRIM_EDGE_PX || Math.abs(x - x1) <= TRIM_EDGE_PX
            ? 'ew-resize'
            : 'default';
      }
      const d = drag.current;
      const canvas = canvasRef.current;
      if (!d || !canvas || !channels || !clip) return;
      const rect = canvas.getBoundingClientRect();
      const sec = Math.max(
        0,
        Math.min(channels.duration, ((e.clientX - rect.left) / rect.width) * channels.duration),
      );
      if (d === 'start') {
        const newOffset = Math.min(sec, offsetSec + clipSec - 0.02);
        // Recortar por la IZQUIERDA también mueve el clip en el timeline: el
        // material que queda sonaba después, no donde estaba el borde viejo.
        store.dispatch(
          {
            type: 'patchClips',
            patches: [
              {
                id: clip.id,
                ...trimAudioWindow(clip, newOffset, offsetSec + clipSec, clipSec),
                start: Math.max(0, clip.start + trimStartShift(clip, newOffset, clipSec)),
              },
            ],
          },
          { label: tr('Recortar audio', 'Trim audio'), mergeKey: `ae:trim:${clip.id}` },
        );
      } else {
        const newEnd = Math.max(sec, offsetSec + 0.02);
        store.dispatch(
          {
            type: 'patchClips',
            patches: [{ id: clip.id, ...trimAudioWindow(clip, offsetSec, newEnd, clipSec) }],
          },
          { label: tr('Recortar audio', 'Trim audio'), mergeKey: `ae:trim:${clip.id}` },
        );
      }
    },
    [channels, clip, offsetSec, clipSec],
  );

  const onPointerUp = useCallback(() => {
    drag.current = null;
  }, []);

  // ── Operaciones destructivas → sample procesado nuevo ─────────────────────

  const runOp = useCallback(
    async (op: AudioOp) => {
      if (!channels || !clip || !sample || loadedSample !== sample) return;
      await editActions.run({
        clip, sample, channels, fileKind: OP_LABELS[op],
        sampleName: `${sample.name} · ${OP_LABELS[op].toLowerCase()}`,
        label: `${OP_LABELS[op]} "${sample.name}"`,
        process: () => applyOp(op, channels),
      });
    },
    [channels, clip, sample, loadedSample, editActions],
  );

  /** Busca los golpes del sample y los deja marcados sobre la onda. */
  const findTransients = useCallback(() => {
    if (!channels) return;
    const found = detectTransients(channels.left, channels.right, channels.rate, {
      sensitivity: 0.5,
      minSpacingSec: 0.04,
    });
    setSlices(found.times);
  }, [channels]);

  /**
   * Trocea el clip por las marcas: un clip por trozo, en la misma pista y
   * empezando donde estaba, todo en un solo undo. No toca el sample — cada
   * trozo es el mismo audio con su offset y su largo.
   *
   * Se trocea solamente la ventana audible de fuente, también tras un corte
   * en Playlist. Las piezas de esta herramienta usan velocidad natural.
   */
  const sliceClip = useCallback(() => {
    if (!clip || !channels || !slices || slices.length === 0) return;
    const dur = channels.duration;
    const from = offsetSec;
    const to = Math.min(dur, offsetSec + clipSec);
    const pieces = naturalRatePieces(from, to, slices);
    if (pieces.length === 0) return;
    const clips: Clip[] = pieces.map((p, i) => ({
      ...clip,
      id: newId(),
      start: clip.start + p.at / secPerBeat,
      length: p.seconds / secPerBeat,
      audioOffset: p.offset,
      audioSourceLength: p.seconds,
      audioGrainOffset: (clip.audioGrainOffset ?? 0) + p.offset - offsetSec,
      audioStretch: false,
      // Los fundidos son del clip ENTERO: repartirlos a todas las piezas hacía
      // que cada trozo entrara y saliera de cero (cuatro blips en vez del audio
      // continuo). La cabeza se queda el de entrada y la cola el de salida,
      // igual que al cortar en la Playlist.
      fadeIn: i === 0 ? (clip.fadeIn ?? 0) : 0,
      fadeOut: i === pieces.length - 1 ? (clip.fadeOut ?? 0) : 0,
    }));
    const label = tr(`Trocear "${sample?.name ?? 'audio'}" en ${clips.length}`, `Slice "${sample?.name ?? 'audio'}" into ${clips.length}`);
    store.dispatch(
      {
        type: 'batch',
        label,
        commands: [
          { type: 'removeClips', clipIds: [clip.id] },
          { type: 'addClips', clips },
        ],
      },
      { label },
    );
    useUiStore.setState({ audioClipId: clips[0]!.id });
    setSlices(null);
  }, [clip, channels, slices, offsetSec, clipSec, secPerBeat, sample]);

  const listen = useCallback(() => {
    if (!clip?.sampleId) return;
    ensureAudioReady();
    engine.previewSample(clip.sampleId, clip.audioGain ?? 1);
  }, [clip]);

  if (!clip || clip.kind !== 'audio' || !sample) {
    return (
      <EmptyState
        icon={<IconTrim size={32} />}
        title={tr('Ningún clip abierto', 'No clip open')}
        actions={
          <>
            <Button look="fill" classic="au-create" onClick={() => void importAudioToPlaylist()}>{tr('Importar audio…', 'Import audio…')}</Button>
            <Button classic="au-create" onClick={() => openVoicePrep()}>{tr('Grabar…', 'Record…')}</Button>
          </>
        }
      >
        {tr('Doble clic en un clip de audio de la Playlist lo abre aquí.', 'Double-click an audio clip in the Playlist to open it here.')}
      </EmptyState>
    );
  }

  const tune = vocalTuneOf(project, clip.id);
  const pitch = splitPitch(clip.audioPitch);
  const setPitch = (semitones: number, cents: number) =>
    store.dispatch(
      { type: 'patchClips', patches: [{ id: clip.id, audioPitch: joinPitch(semitones, cents) }] },
      { label: tr('Tono del clip', 'Clip pitch'), mergeKey: `ae:pitch:${clip.id}` },
    );

  const bpmConf = confidenceLabel(analysis?.bpmConfidence);
  const keyConf = confidenceLabel(analysis?.keyConfidence);
  const bpmInUse =
    analysis?.bpm !== undefined && Math.abs(project.tempo - tempoToApply(analysis.bpm)) < 0.05;
  // Una toma de voz no marca el tempo del tema: ni el BPM ni sus botones.
  const showTempo = !isVocalTake(project, clip);
  const pcmReady = !!channels && loadedSample === sample;
  const notesMode: 'edit' | 'preview' | null =
    !tuneOpen || !notesShown ? null : tune ? 'edit' : pcmReady && channels ? 'preview' : null;

  return (
    <div className="audio-editor">
      <EditorBar
        title={sample.name}
        color={waveColor ?? undefined}
        zoom={{ value: zoom, onChange: setZoom, onFit: () => setZoom(1) }}
        more={() => [
          ...(Object.keys(OP_LABELS) as AudioOp[]).map((op) => ({
            label: OP_LABELS[op],
            title: tr('Crea un sonido nuevo; Ctrl+Z vuelve al de antes', 'Creates a new sound; Ctrl+Z goes back to the previous one'),
            disabled: busy || !channels,
            action: () => void runOp(op),
          })),
        ]}
      >
        <IconButton size="sm" label={tr('Escuchar el sonido', 'Listen to the sound')} classic={{ className: 'tbtn', content: <IconPlay size={12} /> }} onClick={listen}>
          <IconPlay size={14} />
        </IconButton>
        <Button
          size="sm"
          classic={`tbtn${slices ? ' active' : ''}`}
          aria-pressed={slices !== null}
          disabled={!channels}
          title={tr('Detecta dónde empieza cada golpe y lo marca sobre la onda', 'Detects where each hit starts and marks it on the waveform')}
          onClick={findTransients}
        >
          {tr('Transientes', 'Transients')}
        </Button>
        {slices && slices.length > 0 && (
          <Button
            size="sm"
            look="tint"
            classic="tbtn"
            title={tr('Parte el clip por las marcas: un clip por trozo, en un solo undo', 'Splits the clip at the marks: one clip per slice, in a single undo')}
            onClick={sliceClip}
          >
            {tr('Trocear', 'Slice')} ({slices.length})
          </Button>
        )}
        <Button
          size="sm"
          classic={`tbtn${tuneOpen ? ' active' : ''}`}
          aria-pressed={tuneOpen}
          title={tr('Afinar al tema: lee la tonalidad y los acordes del proyecto y lleva cada nota de la voz a la que encaja', 'Tune to song: reads the project key and chords and takes each vocal note to the one that fits')}
          onClick={() => openTune(!tuneOpen)}
        >
          {tr('Afinar al tema', 'Tune to song')}
        </Button>
      </EditorBar>
      <div className="ebar-row ae-values">
        <Knob
          value={clip.audioGain ?? 1}
          min={0}
          max={2}
          defaultValue={1}
          neutral={1}
          size={22}
          label={tr('Ganancia', 'Gain')}
          format={formatGain}
          onChange={(v) =>
            store.dispatch(
              { type: 'patchClips', patches: [{ id: clip.id, audioGain: v }] },
              { label: tr('Ganancia del clip', 'Clip gain'), mergeKey: `ae:gain:${clip.id}` },
            )
          }
        />
        <Button
          size="sm"
          classic={`tbtn${clip.audioStretch ? ' active' : ''}`}
          aria-pressed={clip.audioStretch === true}
          title={tr(
            'Estirar (time-stretch): el audio se estira, con el tono intacto, para llenar el largo del clip — redimensiona el clip en la Playlist y el audio lo sigue',
            'Stretch (time-stretch): the audio is stretched, pitch intact, to fill the clip length — resize the clip in the Playlist and the audio follows',
          )}
          onClick={() =>
            store.dispatch(
              { type: 'patchClips', patches: [{ id: clip.id, audioStretch: !clip.audioStretch }] },
              { label: clip.audioStretch ? tr('Quitar estirado', 'Remove stretch') : tr('Estirar al clip', 'Stretch to clip') },
            )
          }
        >
          {tr('Estirar', 'Stretch')}
        </Button>
        <span className="ae-pitch" title={tr(
            `Tono del clip (pitch-shift, el tiempo no cambia): ${pitchLabel(clip.audioPitch)}`,
            `Clip pitch (pitch-shift, timing unchanged): ${pitchLabel(clip.audioPitch)}`,
          )}>
          <span className="ae-pitch-label">{tr('Tono', 'Pitch')}</span>
          <IconButton
            size="sm"
            label={tr('Bajar un semitono', 'Down one semitone')}
            classic={{ className: 'tbtn', content: <IconMinus size={12} /> }}
            disabled={pitch.semitones <= -PITCH_SEMITONES_MAX}
            onClick={() => setPitch(pitch.semitones - 1, pitch.cents)}
          >
            <IconMinus size={14} />
          </IconButton>
          <span className="ae-pitch-value">{formatUnit(pitch.semitones, 'st', 0, { signed: true })}</span>
          <IconButton
            size="sm"
            label={tr('Subir un semitono', 'Up one semitone')}
            classic={{ className: 'tbtn', content: <IconPlus size={12} /> }}
            disabled={pitch.semitones >= PITCH_SEMITONES_MAX}
            onClick={() => setPitch(pitch.semitones + 1, pitch.cents)}
          >
            <IconPlus size={14} />
          </IconButton>
          <Knob
            value={pitch.cents}
            min={-50}
            max={50}
            step={1}
            defaultValue={0}
            size={20}
            label="Cents"
            format={(v) => formatUnit(v, '¢', 0, { signed: true })}
            onChange={(v) => setPitch(pitch.semitones, v)}
          />
        </span>
      </div>
      <div className="ae-analysis">
        {analysisPending && (
          <span className="ae-analysis-status">{tr('Buscando tempo y tonalidad…', 'Looking for tempo and key…')}</span>
        )}
        {!analysisPending && analysis && (
          <>
            {showTempo && analysis.bpm !== undefined && (
              <span className="ae-fact">
                <b>{formatBpm(analysis.bpm)}</b> BPM
                {bpmConf && <span className="ae-conf">{CONFIDENCE_TEXT[bpmConf]}</span>}
              </span>
            )}
            {summaryKeyName(analysis) && (
              <span className="ae-fact">
                {summaryKeyName(analysis)}
                {analysis.camelot && <span className="ae-badge">{analysis.camelot}</span>}
                {keyConf && <span className="ae-conf">{CONFIDENCE_TEXT[keyConf]}</span>}
              </span>
            )}
            {analysis.tuningCents !== undefined && Math.abs(analysis.tuningCents) >= 3 && (
              <span className="ae-dim">
                {tr('afinación', 'tuning')} {analysis.tuningCents > 0 ? '+' : ''}
                {analysis.tuningCents} ¢
              </span>
            )}
            {(!showTempo || analysis.bpm === undefined) && !summaryKeyName(analysis) && (
              <span className="ae-dim">{showTempo
                  ? tr('Sin pulso ni tonalidad claros', 'No clear beat or key')
                  : tr('Sin tonalidad clara', 'No clear key')}</span>
            )}
            {showTempo && analysis.bpm !== undefined && (
              <button
                className="tbtn"
                disabled={bpmInUse}
                onClick={() => applyBpm(analysis.bpm!)}
                title={tr('Cambia el tempo del proyecto y conserva los segundos de audio de este clip', 'Changes the project tempo and keeps this clip’s audio seconds')}
              >
                {bpmInUse
                  ? tr(`Ya está a ${formatBpm(analysis.bpm)} BPM`, `Already at ${formatBpm(analysis.bpm)} BPM`)
                  : tr(`Usar ${formatBpm(analysis.bpm)} BPM`, `Use ${formatBpm(analysis.bpm)} BPM`)}
              </button>
            )}
            {(showTempo ? (analysis.bpmAlternatives ?? []) : []).map((alt) => {
              const detected = analysis.bpm!;
              const altLabel =
                alt < detected * 0.75
                  ? `½ ${formatBpm(alt)}`
                  : alt > detected * 1.5
                    ? `2× ${formatBpm(alt)}`
                    : formatBpm(alt);
              return (
                <button
                  key={alt}
                  className="tbtn ae-alt"
                  onClick={() => applyBpm(alt)}
                  title={tr(`Aplicar ${formatBpm(alt)} BPM`, `Apply ${formatBpm(alt)} BPM`)}
                >
                  {altLabel}
                </button>
              );
            })}
          </>
        )}
        {!analysisPending && !analysis && analysisError && (
          <span className="ae-analysis-error" title={analysisError}>
            {tr('No se pudo analizar este audio.', 'Could not analyze this audio.')}
          </span>
        )}
      </div>
      {tuneOpen && (
        <TunePanel
          project={project}
          clip={clip}
          channels={channels}
          ready={!!channels && loadedSample === sample}
          editActions={editActions}
          busy={busy}
          notesShown={notesMode !== null}
          onToggleNotes={() => setNotesShown(notesMode === null)}
          notesDirty={notesDirty}
          onNotesRendered={() => setNotesDirty(false)}
          onKeyInUse={onKeyInUse}
        />
      )}
      {notesMode === 'edit' && tune && <VocalNotesView tune={tune} onEdited={() => setNotesDirty(true)} />}
      {notesMode === 'preview' && channels && (
        <VocalNotesView preview={{ clipId: clip.id, channels, key: previewKey }} />
      )}
      {/* Oculta y no desmontada: su ResizeObserver repinta al volver a verse. */}
      <div className="ae-wave-scroll" hidden={notesMode !== null}>
      <div className="ae-wave-wrap" ref={wrapRef} style={{ width: zoomedWidth(zoom) }}>
        <canvas
          ref={canvasRef}
          className="ae-wave"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          // Sin captura el asa se quedaba "agarrada" tras un gesto cortado.
          onPointerCancel={onPointerUp}
          onLostPointerCapture={onPointerUp}
        />
        <canvas ref={overlayRef} className="ae-wave-overlay" aria-hidden="true" />
      </div>
      </div>
      <div className="ae-hint">
        {tr(
          'Arrastra las asas para recortar (no destructivo) · las operaciones crean un sample nuevo con undo',
          'Drag the handles to trim (non-destructive) · operations create a new sample, with undo',
        )}
      </div>
    </div>
  );
}
