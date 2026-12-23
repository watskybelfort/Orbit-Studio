import { beatsInBar, formatUnit } from '@orbit/core';
/**
 * Playlist — arreglo de canción estilo FL Studio (canvas).
 *
 * Columna izquierda: cabeceras de pista de la versión del arreglo activa (LED de mute,
 * nombre editable con doble clic, swatch que abre la paleta o cualquier color).
 * El color de una pista pinta sus clips que no tengan color propio, y la barra
 * de selección pinta los clips marcados con un solo comando. Regla superior:
 * números de compás; un clic en CUALQUIER punto de la regla hace seek del
 * transporte, y arrastrar en la mitad superior define la región de loop.
 * Rejilla: clic izquierdo pinta clips del patrón activo (arrastrando coloca
 * varios seguidos), arrastrar un clip lo mueve (pista y start), sus dos bordes
 * lo redimensionan —el izquierdo solo en audio, moviendo el offset de fuente—,
 * Ctrl+arrastre lo duplica, Shift+clic lo corta donde pulsas y el botón
 * «Dividir»/S lo corta en el playhead. El clic derecho lo borra. Doble clic
 * abre el clip en su editor (el patrón, según `pattern-editor.ts`).
 * Rejilla a beat por defecto (selector en la toolbar; Alt = sin rejilla). El
 * zoom, la rejilla y el scroll (por proyecto) se recuerdan entre sesiones
 * (`state/editor-view-prefs.ts`: preferencia de la máquina, no del proyecto).
 * Antes de grabar se ve dónde entra la próxima toma (`take-marker.ts`) y la
 * cabecera de cada pista lleva su punto de armado.
 * Ctrl+rueda hace zoom horizontal; rueda = scroll vertical; Shift+rueda =
 * scroll horizontal. Playhead vertical en reproducción (modo SONG).
 *
 * Toda mutación pasa por store.dispatch (bus de comandos de @orbit/core);
 * las ráfagas de arrastre se funden en un solo undo con mergeKey
 * ('pl:move:<clipId>' / 'pl:resize:<clipId>'), como las perillas.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  TRACK_ICONS,
  automationCurveValue,
  projectKeyLabel,
  clampFades,
  clipsInSpan,
  createPlaylistTrack,
  newId,
  patternInUse,
  pickColor,
  tr,
  type Clip,
  type Command,
  type Id,
  type Marker,
  type PlaylistTrack,
  type Project,
} from '@orbit/core';
import { PopupButton } from '../../kit';
import { hasSystemFiles, importTriaged, triageDrop } from '../../browser/dropped-audio';
import {
  addAudioClips,
  getDragEntries,
  runSoundLoadAction,
  SOUND_MIME,
} from '../../browser/sound-actions';
import {
  analysisBadge,
  summaryForSample,
  useAudioAnalysis,
} from '../../state/audio-analysis';
import { notifyBanner } from '../../state/bounce';
import { IconChevron, IconClose, IconPencil, IconPlaylist, IconPlus, IconTrack } from '../../icons';
import { Button, EmptyState } from '../../kit';
import { useCollabStore } from '../../collab/collab-state';
import { reportActivity } from '../../collab/presence';
import { engine, ensureAudioReady, setActivePattern, store } from '../../state/app';
import {
  bounceTrack,
  bounceableClipsOfTrack,
  freezeTrack,
  frozenClipOfTrack,
  unfreezeTrack,
  useBounceStore,
} from '../../state/bounce';
import { packClips, readClipboard, setClipboard, unpackClips } from '../../state/clipboard';
import { claimEditFocus, registerEditActions, activeEditTarget } from '../../state/edit-focus';
import { useMissingSamples } from '../../state/missing-samples';
import { onPeaksReady, requestPeaks, type Peaks } from '../../state/sample-peaks';
import { liveRecordingView, nextTakePlan, setRecordSelection, useRecorderStore } from '../../state/recorder';
import { chooseTakePatches, compactTakeLanePatches, heightForTakeLanes, laneBand, TAKE_LANE_MIN_H, takeBadgeText, takeClockFromPath, takeLaneCount, takeLaneCountCompact, takeLaneLabel, takeRows, takesAfterRemoval, takeStacks, type TakeStackSlot } from '../../state/take-stack';
import { currentInputRoutes, useInputMonitorStore } from '../../state/input-monitor';
import { recordingInView } from '../../state/record-plan';
import { localizedDefaultName } from '../../i18n/default-names';
import { clipLabel, missingClipLabel } from './clip-label';
import { registerEditorPaletteProvider, type PaletteCommand } from '../../palette/registry';
import { playlistPaletteCommands } from './palette-actions';
import {
  clampHeaderWidth,
  getViewPrefs,
  PLAYLIST_HEADER_W,
  projectScroll,
  setEditorView,
  setPlaylistHeaderWidth,
  setProjectScroll,
  subscribeViewPrefs,
} from '../../state/editor-view-prefs';
import { openTuneToSong } from '../../state/flow-tune';
import { adoptTempoFromClip, matchClipToProject } from '../../state/flow-match';
import { importAudioToPlaylist } from '../../palette/import-audio';
import { windowName } from '../../shell/window-catalog';
import { useProjectParts } from '../../state/project-parts';
import { useUiStore } from '../../state/ui';
import { audioSamplesOfTrack, transcribeTrack } from '../../state/transcription';
import { prepareStemSource } from '../../state/stem-separation';
import { TRACK_DRAG_MIME } from '../prompter/track-drag';
import { defaultTrackColor, TRACK_COLOR_PRESETS } from '../../theme/track-palette';
import { useUiStyle } from '../../kit/use-ui-style';
import { useThemeVersion } from '../../theme/useThemeVersion';
import { capturePointer } from '../../widgets/pointer';
import { MenuPortal } from '../../widgets/MenuPortal';
import { useEditorKeys } from '../../hooks/editor-keys';
import { PLAYLIST_KEYS, type PlaylistKey } from './playlist-keys';
import { makeClipsUnique } from './unique-clips';
import { projectTempoMap, trimAudioStartAtBeat } from '../clip-slice';
import {
  commonClipColor,
  normalizeHexColor,
  readableInk,
  resolveClipColor,
} from './color-tools';
import { SectionLane } from './SectionLane';
import {
  clampGroupMove,
  clipsInMarquee,
  type MoveAnchor,
  type SelectableClip,
} from './selection';
import { msToBeats, NUDGE_FINE_MS, NUDGE_MS, nudgePatches } from './nudge';
import { sliceClipCommands, sliceClipsAt } from './slice-clip';
import { PlaylistScrollbar } from './PlaylistScrollbar';
import { TakeButtons } from './TakeButtons';
import { armState, armTrackCommands, followRecording, nextTakeMarker, selectionSpan, type ArmState } from './take-marker';
import type { MenuItem } from '../../shell/menu-model';
import { clipMenuItems, clipMenuTitle, printedTakeContext, printedTakeLabel } from './clip-actions';
import { useJack } from './route-jack';
import { mixerTargetLabel } from '../../state/route-cable';
import { playlistContentBeats } from './scrollbar';
import { fitCanvas, identityOf, isBackingStale, TokenCache } from '../canvas/canvas-paint';
import { clipBox, fitTitle, noteThickness } from './clip-box';
import { ClipInkCache } from './clip-ink';
import { watchCanvasEnvironment } from '../canvas/canvas-env';
import { wheelIntent, zoomAnchored } from '../canvas/wheel';
import { editorForPattern } from './pattern-editor';
import { clipMenu as clipMenuRows, clipMenuFacts, sameClips } from './clip-menu';
import { isTrackSolo, toggleTrackSolo } from './track-solo';
import { dockSide, SelectionBar } from '../canvas/SelectionBar';
import { PatternPreviewCache } from './pattern-preview';
import { frameWork, playheadSignature, playheadWidth, snapToDevice } from '../canvas/playhead-layer';
import {
  fillEnvelope,
  liveColumnRange,
  LruBudget,
  sampleColumnRange,
  tileColumns,
  tileWidth,
  traceEnvelope,
  visibleTiles,
  WAVE_CACHE_BUDGET,
  WAVE_TILE_CSS,
  waveTileKey,
  type SampleWaveGeometry,
} from './wave-paint';
import './playlist.css';

/** Altura de la regla en px; debe coincidir con .pl-corner del CSS. */
const RULER_H = 26;
/** La fila de añadir pista, debajo de la última. */
const ADD_ROW_H = 40;
/** Ancho de la caja de edición de marcador; debe coincidir con el CSS. */
const MARKER_EDIT_W = 330;
/** Zona sensible del borde derecho de un clip (resize), en px. */
const RESIZE_EDGE = 7;
/** Límites de la altura de pista (px) y valor al que vuelve con doble clic. */
const TRACK_H_MIN = 30;
const TRACK_H_MAX = 420;
const TRACK_H_DEFAULT = 56;
const MIN_ZOOM = 6;
const MAX_ZOOM = 120;

/** 'bar' se resuelve al compás actual (num * 4 / den negras). */
type SnapValue = number | 'bar' | null;

const SNAPS: { label: string; value: SnapValue }[] = [
  { label: 'Beat', value: 1 },
  { label: tr('Compás', 'Bar'), value: 'bar' },
  { label: '1/2', value: 0.5 },
  { label: '1/4', value: 0.25 },
  { label: tr('Libre', 'Free'), value: null },
];

/** Cuantiza un beat a la rejilla (floor al pintar, round al mover/seek). */
function quant(beat: number, snap: number | null, round: boolean): number {
  if (snap === null) return Math.max(0, beat);
  const q = round ? Math.round(beat / snap) : Math.floor(beat / snap);
  return Math.max(0, q * snap);
}

interface RowLayout {
  track: PlaylistTrack;
  /** Offset vertical acumulado (px) dentro de la rejilla, sin scroll. */
  top: number;
}

type DragState =
  | { mode: 'paint'; trackId: Id; length: number; patternId: Id }
  /**
   * Mueve la SELECCIÓN entera. `clipId` es el clip agarrado (el que se pega a
   * la rejilla) y `orig` la foto de dónde estaban todos al empezar: los
   * desplazamientos se calculan contra esa foto, nunca acumulando, que es lo
   * que evita que un arrastre rápido descuadre el grupo.
   */
  | { mode: 'move'; clipId: Id; grabOffset: number; orig: Map<Id, MoveAnchor> }
  | { mode: 'resize'; clipId: Id; edge: 'start' | 'end' }
  | { mode: 'seek' }
  | { mode: 'loop'; anchor: number; moved: boolean; x0: number }
  /** Rectángulo de selección. `add` = suma a lo ya seleccionado (Shift). */
  | { mode: 'marquee'; x0: number; y0: number; x1: number; y1: number; add: boolean }
  /**
   * Ctrl sobre un clip: aún no se sabe qué quiere el usuario. Si suelta sin
   * moverse es "añadir/quitar de la selección"; si arrastra, el duplicado de
   * siempre. Se resuelve en el primer movimiento que pase del umbral.
   */
  | { mode: 'ctrlpick'; clipId: Id; x: number; y: number }
  /** Arrastre de un tirador de fundido (entrada o salida) de un clip de audio. */
  | { mode: 'fade'; clipId: Id; which: 'in' | 'out' }
  /**
   * Clic derecho MANTENIDO: borra todo lo que toca el cursor sin soltar. Los
   * clips desaparecen de la vista al momento pero se borran todos juntos al
   * soltar, en UN comando: fundir borrados sueltos con `mergeKey` dejaría un
   * Ctrl+Z que solo devuelve el primero (el historial guarda el inverso del
   * primer comando de la ráfaga).
   */
  | { mode: 'erase'; ids: Set<Id>; x: number; y: number };

/** Píxeles que hay que mover para que un Ctrl+clic pase a ser Ctrl+arrastre. */
const CTRL_DRAG_PX = 4;
/** Radio del tirador de fundido en px, y alto de la banda donde se coge. */
const FADE_HANDLE_R = 3.5;
const FADE_GRAB_PX = 9;
/** Banda superior del clip reservada a los tiradores de fundido. */
const FADE_BAND_H = 11;

/** Borrar clips y, si alguno era la toma que sonaba, dejar sonando otra versión. */
function removalOf(clipIds: Id[]): { commands: Command[]; now: Clip[] } {
  const now = takesAfterRemoval(Object.values(store.project.clips), new Set(clipIds));
  const commands: Command[] = [{ type: 'removeClips', clipIds }];
  if (now.length > 0) commands.push({ type: 'patchClips', patches: now.map(({ id }) => ({ id, muted: false })) });
  return { commands, now };
}

function sayTake([clip]: readonly Clip[]): void {
  if (!clip) return;
  const name = store.project.samples[clip.sampleId ?? '']?.name ?? '';
  notifyBanner(tr(`Has borrado la toma que sonaba: ahora suena «${name}».`, `You deleted the take that was playing: “${name}” plays now.`));
}

function removeClips(clipIds: Id[], label: string): void {
  const { commands, now } = removalOf(clipIds);
  store.dispatch(now.length > 0 ? { type: 'batch', label, commands } : commands[0]!, { label });
  sayTake(now);
}

export function Playlist() {
  // Los patrones enteros: los clips dibujan sus notas.
  const project = useProjectParts('Playlist', [
    'structure', 'song', 'clips', 'tracks', 'marks', 'samples', 'voice', 'patterns', 'channels:shape', 'mixer:shape',
  ]);
  const soft = useUiStyle() === 'soft';
  // El dibujo pinta el BPM/clave detectados en la tira del clip de audio; se
  // suscribe para que el badge aparezca en cuanto termina el worker.
  const analysisEntries = useAudioAnalysis((s) => s.entries);
  const missingSamples = useMissingSamples((s) => s.refs);
  const activePatternId = useUiStore((s) => s.activePatternId);
  const playing = useUiStore((s) => s.playing);
  const playMode = useUiStore((s) => s.playMode);
  // Posición para el caret parado (durante reproducción redibuja el RAF).
  const idlePos = useUiStore((s) => (s.playing ? -1 : s.positionBeats));
  // Señal de repintado para la toma en vivo: al terminar de guardar (o fallar)
  // la vista en vivo se suelta y hay que borrarla aunque el transporte pare.
  const recPhase = useRecorderStore((s) => s.phase);
  // Conectados de la sesión (para pintar sus cursores remotos).
  const peers = useCollabStore((s) => s.peers);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  /**
   * Capa del cursor de reproducción, encima de `canvasRef` y sin eventos de
   * puntero: es lo único que se repinta en cada fotograma mientras suena
   * (ver `playhead-layer.ts`).
   */
  const overlayRef = useRef<HTMLCanvasElement>(null);
  /** Lo que muestra ahora la capa del cursor (`playheadSignature`). */
  const playheadShown = useRef('');
  /** El último dibujo completo pintó una toma en vivo (`frameWork`). */
  const liveShown = useRef(false);
  /**
   * Cachés del dibujo, una por Playlist montada (identidad estable): tokens
   * del tema, vistas de patrones, trozos de onda y los búferes de la
   * envolvente (crecen, no se encogen).
   */
  const [paint] = useState(() => ({
    tokens: new TokenCache(),
    previews: new PatternPreviewCache(),
    inks: new ClipInkCache(),
    waves: new LruBudget<Path2D>(WAVE_CACHE_BUDGET),
    scratch: { top: new Float32Array(0), bot: new Float32Array(0) },
  }));
  const wrapRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  /** Clips pendientes del gesto de pintado (un solo addClips al soltar). */
  const paintGhost = useRef<Clip[] | null>(null);
  /** El clip que había debajo en las dos últimas pulsaciones (ver `onDoubleClick`). */
  const pressed = useRef<[Id | undefined, Id | undefined]>([undefined, undefined]);

  /** Clips seleccionados. Vacío = se trabaja sobre el clip bajo el cursor. */
  const [selection, setSelection] = useState<Set<Id>>(new Set());
  /** Menú «Color» de la barra de selección (coordenadas de viewport). */
  const [clipColorMenu, setClipColorMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  /** Menú de un clip de audio (Shift+clic derecho o el botón «Clip»). */
  const [clipMenu, setClipMenu] = useState<{ clipId: Id; x: number; y: number; anchor: Element } | null>(null);
  /** El clip bajo el ratón: enseña el punto de su menú. */
  const [clipHover, setClipHover] = useState<Id | null>(null);

  // Vista
  // El zoom, la rejilla y el scroll salen de lo recordado (ver más abajo).
  const [zoom, setZoom] = useState(() => getViewPrefs().playlist.zoom); // px por beat
  const [scrollX, setScrollX] = useState(() => projectScroll(getViewPrefs(), project.id, 'playlist')?.x ?? 0); // beats
  const [scrollY, setScrollY] = useState(() => projectScroll(getViewPrefs(), project.id, 'playlist')?.y ?? 0); // px
  /** Tamaño del lienzo, para las barras de scroll (lo mide el ResizeObserver). */
  const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
  const [snapIdx, setSnapIdx] = useState(() => getViewPrefs().playlist.snapIdx);
  /**
   * Ancho de la columna de cabeceras (C-09): se arrastra su borde derecho y se
   * recuerda por máquina. Llega al CSS como `--pl-head-w`, que también usa la
   * esquina de la franja de secciones para que la rejilla quede alineada.
   */
  const [headW, setHeadW] = useState(() => getViewPrefs().playlistHeaderW);
  const headDrag = useRef<{ x: number; w: number } | null>(null);
  const applyHeadW = useCallback((w: number) => {
    const next = clampHeaderWidth(w);
    setHeadW(next);
    setPlaylistHeaderWidth(next);
  }, []);
  /**
   * Marcador en edición (caja flotante sobre la regla). NO guarda la x: la
   * posición se deriva del beat del marcador en cada render. Guardarla dejaba
   * la caja clavada donde se abrió mientras la bandera se iba con el scroll o
   * el zoom.
   */
  const [markerEdit, setMarkerEdit] = useState<{ id: Id; name: string } | null>(null);
  /** Región de loop del transporte (estado de motor, no de proyecto). */
  // La región de loop vive en el estado global (el export la ofrece como fuente).
  const loopRegion = useUiStore((s) => s.loopRegion);
  const setLoopRegion = useCallback(
    (region: { start: number; end: number } | null) => useUiStore.setState({ loopRegion: region }),
    [],
  );

  const barLen = beatsInBar(project.timeSig);

  /**
   * Compases visibles teniendo en cuenta los cambios de compás por marcador:
   * la rejilla ya no puede asumir que todos los compases miden lo mismo. Sin
   * marcadores de compás sale exactamente la rejilla de siempre.
   */
  const meterMap = useMemo(() => {
    const map: { beat: number; num: number }[] = [{ beat: 0, num: barLen }];
    for (const m of Object.values(project.markers).sort((a, b) => a.time - b.time)) {
      const num = m.timeSigNum ? beatsInBar({ num: m.timeSigNum, den: project.timeSig.den }) : 0;
      if (num <= 0) continue;
      if (m.time <= 0) map[0]!.num = num;
      else if (num !== map[map.length - 1]!.num) map.push({ beat: m.time, num });
    }
    return map;
  }, [project, barLen]);

  /** Inicios de compás dentro de [from, to), con su número (1-based). */
  const barsIn = useCallback(
    (from: number, to: number): { beat: number; index: number; num: number }[] => {
      const out: { beat: number; index: number; num: number }[] = [];
      let beat = 0;
      let index = 0;
      let seg = 0;
      // Recorre compás a compás desde el 0: son unos pocos miles como mucho y
      // así el número de compás que se ve es el de verdad.
      while (beat <= to && out.length < 4096) {
        while (seg + 1 < meterMap.length && meterMap[seg + 1]!.beat <= beat + 1e-9) seg++;
        const num = meterMap[seg]!.num;
        if (beat >= from - num) out.push({ beat, index, num });
        beat += num;
        index++;
        if (index > 20000) break;
      }
      return out;
    },
    [meterMap],
  );
  const rawSnap = SNAPS[snapIdx]?.value ?? 1;
  const snapBeats = rawSnap === 'bar' ? barLen : rawSnap;
  /** Snap efectivo del evento (Alt lo desactiva). */
  const snapOf = useCallback(
    (e: { altKey: boolean }): number | null => (e.altKey ? null : snapBeats),
    [snapBeats],
  );

  // Patrón en uso: es lo que pinta el clic izquierdo.
  const patternId = patternInUse(project, activePatternId);
  const activePattern = patternId !== undefined ? project.patterns[patternId] : undefined;

  // ── Pistas y clips del arrangement activo ─────────────────────────────────

  const tracks = useMemo(
    () =>
      Object.values(project.playlistTracks)
        .filter((t) => t.arrangementId === project.activeArrangementId)
        .sort((a, b) => a.order - b.order),
    [project],
  );

  const rows = useMemo<RowLayout[]>(() => {
    let top = 0;
    return tracks.map((track) => {
      const row = { track, top };
      top += track.height;
      return row;
    });
  }, [tracks]);

  const totalH = useMemo(() => {
    const last = rows[rows.length - 1];
    return last ? last.top + last.track.height : 0;
  }, [rows]);
  /** Lo que se desplaza: en «Suave», con la fila de añadir pista al final. */
  const scrollH = totalH + (soft ? ADD_ROW_H : 0);

  /**
   * El scroll vertical nunca puede quedar más abajo que el contenido.
   *
   * El único clamp vivía en `onWheel`, así que al borrar pistas (o reducir la
   * altura de una, o cambiar de arreglo) el `scrollY` viejo dejaba todas las
   * filas fuera de la vista: rejilla y cabeceras en blanco hasta girar la
   * rueda. Un scroll que apunta a la nada no es un estado válido.
   */
  const clampScrollY = useCallback(() => {
    const viewH = (wrapRef.current?.clientHeight ?? 0) - RULER_H;
    setScrollY((s) => Math.max(0, Math.min(s, Math.max(0, scrollH - viewH))));
  }, [scrollH]);

  useEffect(() => {
    clampScrollY();
  }, [clampScrollY]);

  /*
   * Al empezar una toma, la pista donde cae tiene que estar a la vista: grabar
   * con la toma pintándose debajo de lo visible es grabar a ciegas otra vez.
   * Se espera al primer trozo de audio (antes no hay toma que ubicar) y se
   * baja UNA vez; después el scroll es del usuario.
   */
  useEffect(() => {
    if (recPhase !== 'recording') return;
    const timer = window.setInterval(() => {
      const live = liveRecordingView()[0];
      if (!live) return;
      window.clearInterval(timer);
      const row = rows.find((r) => r.track.id === live.trackId);
      if (!row) return;
      const viewH = (wrapRef.current?.clientHeight ?? 0) - RULER_H;
      setScrollY((s) =>
        row.top >= s && row.top + row.track.height <= s + viewH
          ? s
          : Math.max(0, Math.min(row.top, totalH - viewH)),
      );
    }, 100);
    return () => window.clearInterval(timer);
  }, [recPhase, rows, totalH]);

  /*
   * Y en horizontal: al arrancar la toma (cuenta incluida) la vista va a
   * donde entra, y mientras se graba sigue al cursor pasando página. Antes la
   * toma caía en el compás 109 con la vista clavada en los compases 1–10.
   * `followRecording` (pura) no mueve nada mientras el cursor se vea.
   */
  const lastTakeStart = useRef<number | null>(null);
  const viewBeats = zoom > 0 ? viewSize.w / zoom : 0;
  useEffect(() => {
    if (recPhase === 'idle') return;
    const jump = lastTakeStart.current;
    if (jump !== null) setScrollX((s) => followRecording(s, viewBeats, jump));
    const timer = window.setInterval(() => {
      const beat = useUiStore.getState().positionBeats;
      setScrollX((s) => followRecording(s, viewBeats, beat));
    }, 100);
    return () => window.clearInterval(timer);
  }, [recPhase, viewBeats]);

  const clipsByTrack = useMemo(() => {
    const m = new Map<Id, Clip[]>();
    for (const t of tracks) m.set(t.id, []);
    for (const c of Object.values(project.clips)) m.get(c.playlistTrackId)?.push(c);
    for (const list of m.values()) list.sort((a, b) => a.start - b.start);
    return m;
  }, [project, tracks]);

  /** Dónde acaba lo último que hay en el arreglo, para el largo de la barra horizontal. */
  const songEnd = useMemo(() => {
    let last = 0;
    for (const list of clipsByTrack.values()) for (const c of list) last = Math.max(last, c.start + c.length);
    return last;
  }, [clipsByTrack]);

  /** Índice de fila de cada pista (el arrastre de grupo se mueve por índices). */
  const trackIndexOf = useMemo(() => {
    const m = new Map<Id, number>();
    tracks.forEach((t, i) => m.set(t.id, i));
    return m;
  }, [tracks]);

  // ── Selección ─────────────────────────────────────────────────────────────

  /**
   * Selección viva: la poda contra los clips que existen AHORA. Deshacer un
   * borrado, cambiar de arrangement o recibir cambios de la sala dejan ids
   * muertos dentro, y un "borrar selección" con basura silenciaría el gesto.
   */
  const selectedIds = useMemo(() => {
    const out: Id[] = [];
    for (const t of tracks) {
      for (const c of clipsByTrack.get(t.id) ?? []) if (selection.has(c.id)) out.push(c.id);
    }
    return out;
  }, [selection, tracks, clipsByTrack]);

  // ── Vista recordada (zoom, rejilla y scroll por proyecto) ─────────────────

  /*
   * Preferencia de la MÁQUINA, no del proyecto: no pasa por el bus ni tiene
   * undo (ver `editor-view-prefs.ts`). El guardado lleva retardo, así que la
   * rueda del zoom no escribe settings.json en cada paso.
   */
  useEffect(() => {
    setEditorView('playlist', { zoom, snapIdx });
  }, [zoom, snapIdx]);

  /** Proyecto cuyo scroll representa el estado (al cambiar, se restaura el suyo). */
  const scrollOwner = useRef(project.id);
  /** El cambio de scroll que viene de restaurar no se vuelve a guardar. */
  const skipScrollSave = useRef(false);
  useEffect(() => {
    if (scrollOwner.current === project.id) return;
    scrollOwner.current = project.id;
    const saved = projectScroll(getViewPrefs(), project.id, 'playlist');
    skipScrollSave.current = true;
    setScrollX(saved?.x ?? 0);
    setScrollY(saved?.y ?? 0);
  }, [project.id]);
  useEffect(() => {
    if (skipScrollSave.current) {
      skipScrollSave.current = false;
      return;
    }
    setProjectScroll(project.id, 'playlist', { x: scrollX, y: scrollY });
  }, [project.id, scrollX, scrollY]);

  // Lo guardado llega tarde (lectura asíncrona de ajustes): se aplica entonces.
  useEffect(
    () =>
      subscribeViewPrefs(() => {
        const prefs = getViewPrefs();
        setZoom(prefs.playlist.zoom);
        setSnapIdx(prefs.playlist.snapIdx);
        setHeadW(prefs.playlistHeaderW);
        const saved = projectScroll(prefs, store.project.id, 'playlist');
        if (saved) {
          setScrollX(saved.x);
          setScrollY(saved.y);
        }
      }),
    [],
  );

  // ── Grabar: selección, próxima toma y armado ──────────────────────────────

  /*
   * La selección de clips es la región que re-graba «Nueva toma encima»: se
   * publica en el store del grabador para que la marca de aquí y la toma de
   * `startRecording` usen la MISMA (antes la toma no la recibía).
   */
  const recordRegion = useMemo(
    () => selectionSpan(selectedIds.map((id) => project.clips[id]).filter((c): c is Clip => c !== undefined)),
    [selectedIds, project],
  );
  useEffect(() => {
    setRecordSelection(recordRegion);
  }, [recordRegion]);
  useEffect(() => () => setRecordSelection(null), []);

  const recMode = useRecorderStore((s) => s.mode);
  const recGrid = useRecorderStore((s) => s.grid);
  const recCountIn = useRecorderStore((s) => s.countInBars);
  const recSelection = useRecorderStore((s) => s.selection);
  const inputKey = useInputMonitorStore((s) => `${s.channelCount}|${s.trackIndex}|${s.monitor}|${s.gain}`);
  /** Rutas de entrada resueltas (para el punto de armado de cada cabecera). */
  const inputRoutes = useMemo(() => {
    // Las rutas salen del proyecto (declaradas) y del monitor (implícita).
    void project;
    void inputKey;
    return currentInputRoutes();
  }, [project, inputKey]);
  /**
   * La próxima toma, con la MISMA función que `startRecording`. Las deps son
   * lo que la cambia; `nextTakePlan` las lee de sus stores al llamarla.
   */
  const takePlan = useMemo(() => {
    void project;
    void recMode;
    void recGrid;
    void recCountIn;
    void recSelection;
    void loopRegion;
    void idlePos;
    void inputRoutes;
    return recPhase === 'idle' && !playing ? nextTakePlan() : null;
  }, [project, recPhase, playing, idlePos, loopRegion, recMode, recGrid, recCountIn, recSelection, inputRoutes]);
  /*
   * La línea roja de «próxima toma» sale con la MISMA regla que el aviso del
   * transporte (C-30): solo con intención de grabar —algo armado, una pista de
   * voz, el micro abierto o una toma en marcha—. En un proyecto de beat era
   * ruido fijo sobre la rejilla. (El punto de armado de cada cabecera sigue
   * usando `takePlan`: es el control para armar, tiene que verse siempre.)
   */
  const recListening = useInputMonitorStore((s) => s.listening);
  const recInView = recordingInView(project, { listening: recListening, phase: recPhase });
  const takeMark = useMemo(
    () => (recInView ? nextTakeMarker(takePlan, { playing, idle: recPhase === 'idle' }) : null),
    [recInView, takePlan, playing, recPhase],
  );
  // Dónde iba a entrar la toma, para llevar la vista ahí al pulsar Rec (en
  // cuanto arranca, `takeMark` ya es null).
  useEffect(() => {
    if (takePlan) lastTakeStart.current = takePlan.start;
  }, [takePlan]);

  /** Punto de armado: esta pista recibe la próxima toma (un solo undo). */
  const armTrack = useCallback((trackId: Id) => {
    const project = store.project;
    const commands = armTrackCommands(project, trackId, currentInputRoutes());
    const name = project.playlistTracks[trackId]?.name ?? tr('pista', 'track');
    if (commands.length === 0) {
      notifyBanner(tr(`La próxima toma ya cae en «${name}».`, `The next take already lands on “${name}”.`));
      return;
    }
    const label = tr(`Grabar en «${name}»`, `Record on “${name}”`);
    store.dispatch({ type: 'batch', label, commands }, { label });
  }, []);

  /**
   * Color propio común de la selección, para marcar el preset activo del
   * menú. Si los clips no comparten color (o ninguno tiene el suyo), no se
   * marca ninguno: fingir que la selección es de un color que no es sería
   * mentir en el menú.
   */
  const selectionColor = useMemo(
    () => commonClipColor(selectedIds.map((id) => project.clips[id]?.color)),
    [selectedIds, project],
  );

  const selectAll = useCallback(() => {
    const all = new Set<Id>();
    for (const t of tracks) for (const c of clipsByTrack.get(t.id) ?? []) all.add(c.id);
    setSelection(all);
  }, [tracks, clipsByTrack]);

  const clearSelection = useCallback(() => setSelection(new Set()), []);

  const deleteSelection = useCallback(() => {
    if (selectedIds.length === 0) return;
    removeClips(selectedIds, tr(`Borrar ${selectedIds.length} clip(s)`, `Delete ${selectedIds.length} clip(s)`));
    setSelection(new Set());
  }, [selectedIds]);

  /** Duplica la selección un "ancho de selección" a la derecha (Ctrl+B). */
  const duplicateSelection = useCallback(() => {
    if (selectedIds.length === 0) return;
    const clips = selectedIds.map((id) => project.clips[id]!).filter(Boolean);
    if (clips.length === 0) return;
    const from = Math.min(...clips.map((c) => c.start));
    const to = Math.max(...clips.map((c) => c.start + c.length));
    const span = Math.max(0.25, to - from);
    const copies = clips.map((c) => ({
      ...c,
      id: newId(),
      start: c.start + span,
      points: c.points?.map((p) => ({ ...p })),
    }));
    store.dispatch(
      { type: 'addClips', clips: copies },
      { label: tr(`Duplicar ${copies.length} clip(s)`, `Duplicate ${copies.length} clip(s)`) },
    );
    setSelection(new Set(copies.map((c) => c.id)));
  }, [selectedIds, project]);

  // ── Portapapeles ──────────────────────────────────────────────────────────

  /**
   * Fila donde caerá el próximo pegado: la que tiene el ratón encima.
   *
   * Sin ratón dentro (se copió, se movió el caret con el teclado y se pegó) se
   * cae a la fila de la que salió lo copiado, que es lo que uno espera de un
   * "copiar y pegar más adelante" en la misma pista.
   */
  const pasteRow = useRef<number | null>(null);

  const copySelection = useCallback(
    (cut: boolean) => {
      const items = selectedIds
        .map((id) => project.clips[id])
        .filter((c): c is Clip => c !== undefined)
        .map((clip) => ({ clip, row: trackIndexOf.get(clip.playlistTrackId) ?? 0 }));
      const payload = packClips(items);
      if (payload === null) return;
      setClipboard(payload);
      if (!cut) return;
      store.dispatch(
        { type: 'removeClips', clipIds: items.map(({ clip }) => clip.id) },
        { label: tr(`Cortar ${items.length} clip(s)`, `Cut ${items.length} clip(s)`) },
      );
      setSelection(new Set());
    },
    [selectedIds, project, trackIndexOf],
  );

  /** Pega en el caret (beat del transporte) y en la fila de destino. */
  const pasteClipboard = useCallback(() => {
    const payload = readClipboard();
    if (payload === null || payload.kind !== 'clips') return;
    const at = quant(useUiStore.getState().positionBeats, snapBeats, false);
    const row = pasteRow.current ?? payload.homeRow;
    const fresh = unpackClips(
      payload,
      at,
      row,
      tracks.map((t) => t.id),
    );
    if (fresh.length === 0) return;
    store.dispatch({ type: 'addClips', clips: fresh }, { label: tr(`Pegar ${fresh.length} clip(s)`, `Paste ${fresh.length} clip(s)`) });
    setSelection(new Set(fresh.map((c) => c.id)));
  }, [snapBeats, tracks]);

  /** Mutea o desmutea la selección entera (según el primero). */
  const toggleSelectionMuted = useCallback(() => {
    if (selectedIds.length === 0) return;
    const muted = !project.clips[selectedIds[0]!]?.muted;
    store.dispatch(
      { type: 'patchClips', patches: selectedIds.map((id) => ({ id, muted })) },
      { label: muted ? tr(`Silenciar ${selectedIds.length} clip(s)`, `Mute ${selectedIds.length} clip(s)`) : tr(`Activar ${selectedIds.length} clip(s)`, `Unmute ${selectedIds.length} clip(s)`) },
    );
  }, [selectedIds, project]);

  /**
   * Pinta la selección entera con UN solo comando.
   *
   * `undefined` (o ausente) borra el color propio del clip y lo deja ver el de
   * su pista: es el "Usar el color de la pista" del menú. El `mergeKey` es
   * estable por ids ORDENADOS porque el picker nativo dispara `change` en
   * ráfaga mientras se arrastra el pulgar: sin la fusión, cada píxel del
   * selector dejaba un Ctrl+Z que solo deshacía medio color.
   */
  const setSelectionColor = useCallback(
    (color: string | undefined) => {
      if (selectedIds.length === 0) return;
      const ids = [...selectedIds].sort();
      store.dispatch(
        { type: 'patchClips', patches: ids.map((id) => ({ id, color })) },
        {
          label: tr(`Color de ${ids.length} clip${ids.length === 1 ? '' : 's'}`, `Color of ${ids.length} clip${ids.length === 1 ? '' : 's'}`),
          mergeKey: `pl:clip-color:${ids.join(',')}`,
        },
      );
    },
    [selectedIds],
  );

  // Si la selección se vacía con el menú abierto (Supr, Esc, deshacer), el
  // menú se quedaría pintando un "Color de 0 clips" que no puede aplicar nada.
  useEffect(() => {
    if (selectedIds.length === 0) setClipColorMenu(null);
  }, [selectedIds.length]);

  /**
   * Corre la selección `ms` milisegundos (Alt+←/→, fino con Shift): cuadrar
   * una voz con el beat pide pasos más finos que un píxel. Las pulsaciones
   * seguidas sobre la misma selección se funden en un solo undo.
   */
  // Total corrido sobre la MISMA selección: es la cifra que hay que llevar a
  // Ajustes → Retardo para que las tomas siguientes caigan ya cuadradas. Se
  // reinicia si los clips ya no están donde los dejó el último toque (un
  // Ctrl+Z, o moverlos con el ratón): si no, sumaría ajustes que ya no están.
  const nudgeTotal = useRef({ key: '', ms: 0, at: '' });
  const nudgeSelection = useCallback((ms: number) => {
    if (selectedIds.length === 0) return;
    const p = store.project;
    const clips = selectedIds.map((id) => p.clips[id]).filter((c): c is Clip => c !== undefined);
    const patches = nudgePatches(clips, msToBeats(ms, p.tempo), p.tempo);
    if (patches.length === 0) return;
    // ANTES de despachar: el store cambia los clips en el sitio, así que
    // después `clips` ya diría dónde quedan y no dónde estaban.
    const key = [...selectedIds].sort().join(',');
    const where = (list: readonly { start: number; audioOffset?: number }[]) =>
      list.map((c) => `${c.start}:${c.audioOffset ?? 0}`).join('|');
    if (nudgeTotal.current.key !== key || nudgeTotal.current.at !== where(clips)) {
      nudgeTotal.current = { key, ms: 0, at: '' };
    }
    const byId = new Map(patches.map((patch) => [patch.id, patch]));
    const landed = where(clips.map((c) => ({ ...c, ...byId.get(c.id) })));
    store.dispatch(
      { type: 'patchClips', patches },
      {
        label: clips.length > 1 ? tr(`Ajustar ${clips.length} clips`, `Nudge ${clips.length} clips`) : tr('Ajustar clip', 'Nudge clip'),
        mergeKey: `pl:nudge:${key}`,
      },
    );
    nudgeTotal.current.ms += ms;
    nudgeTotal.current.at = landed;
    const total = nudgeTotal.current.ms;
    const shift = formatUnit(total, 'ms', 0, { signed: true });
    notifyBanner(tr(
      `${clips.length > 1 ? 'Clips corridos' : 'Clip corrido'} ${shift} en total`,
      `${clips.length > 1 ? 'Clips nudged' : 'Clip nudged'} ${shift} in total`,
    ));
  }, [selectedIds]);

  // El menú Editar y los atajos globales preguntan por aquí; se registra un
  // PROVEEDOR para que siempre lean la selección de ahora, no la del montaje.
  const editActionsRef = useRef({
    selectionCount: 0,
    accepts: 'clips' as const,
    noun: 'clips',
    copy: () => {},
    cut: () => {},
    paste: () => {},
    duplicate: () => {},
    selectAll: () => {},
    remove: () => {},
    unique: () => {},
  });
  editActionsRef.current = {
    selectionCount: selectedIds.length,
    accepts: 'clips',
    noun: 'clips',
    copy: () => copySelection(false),
    cut: () => copySelection(true),
    paste: pasteClipboard,
    duplicate: duplicateSelection,
    selectAll,
    remove: deleteSelection,
    unique: () => makeClipsUnique(selectedIds),
  };
  useEffect(() => registerEditActions('playlist', () => editActionsRef.current), []);

  // ── Coordenadas ───────────────────────────────────────────────────────────

  const beatToX = useCallback((b: number) => (b - scrollX) * zoom, [scrollX, zoom]);
  const xToBeat = useCallback((x: number) => x / zoom + scrollX, [scrollX, zoom]);

  /** Marcador cuya bandera cae a ±5 px de la x dada (para clic/borrar/renombrar). */
  const markerAt = useCallback(
    (x: number): Marker | null => {
      for (const m of Object.values(project.markers)) {
        if (Math.abs((m.time - scrollX) * zoom - x) <= 5) return m;
      }
      return null;
    },
    [project, scrollX, zoom],
  );

  const rowAtY = useCallback(
    (y: number): RowLayout | null => {
      const gy = y - RULER_H + scrollY;
      for (const r of rows) {
        if (gy >= r.top && gy < r.top + r.track.height) return r;
      }
      return null;
    },
    [rows, scrollY],
  );

  /**
   * Carriles de toma de una pista: se derivan de los clips (no hay ajuste que
   * mantener). Una pista normal tiene 1 y se pinta exactamente como siempre;
   * en cuanto hay tomas apiladas, la fila se divide.
   */
  const laneCount = useCallback(
    (trackId: Id): number => takeLaneCount(clipsByTrack.get(trackId) ?? []),
    [clipsByTrack],
  );

  const clipAt = useCallback(
    (x: number, y: number): { clip: Clip; row: RowLayout; edge: 'start' | 'end' | null } | null => {
      const row = rowAtY(y);
      if (!row) return null;
      const beat = xToBeat(x);
      const list = clipsByTrack.get(row.track.id) ?? [];
      // Con tomas apiladas, el clic elige el carril bajo el cursor; con una
      // sola toma el cálculo da 0 y todo funciona como siempre.
      const lanes = laneCount(row.track.id);
      const laneH = row.track.height / lanes;
      const localY = y - RULER_H + scrollY - row.top;
      const lane = Math.min(lanes - 1, Math.max(0, Math.floor(localY / laneH)));
      const hit = (wanted: number | null) => {
        for (let i = list.length - 1; i >= 0; i--) {
          const c = list[i]!;
          if (wanted !== null && (c.lane ?? 0) !== wanted) continue;
          if (beat >= c.start && beat < c.start + c.length) {
            const startX = beatToX(c.start);
            const endX = beatToX(c.start + c.length);
            const wide = c.length * zoom > 16;
            // El borde izquierdo solo recorta audio: mover el inicio de un
            // patrón sin ajustar su offset dejaría sonando el principio del
            // patrón en otro sitio. El derecho sigue valiendo para todos.
            const edge: 'start' | 'end' | null =
              wide && c.kind === 'audio' && x - startX < RESIZE_EDGE
                ? 'start'
                : wide && endX - x < RESIZE_EDGE
                  ? 'end'
                  : null;
            return { clip: c, row, edge };
          }
        }
        return null;
      };
      return hit(lane) ?? (lanes > 1 ? null : hit(null));
    },
    [rowAtY, xToBeat, beatToX, clipsByTrack, zoom, laneCount, scrollY],
  );

  /**
   * Tirador de fundido bajo el cursor.
   *
   * Los dos viven en la banda superior del clip (FADE_BAND_H) para no pelearse
   * con el borde de redimensionar, que ocupa todo el lado derecho: arriba
   * mandan los fundidos, del resto de la altura se encarga el resize.
   */
  const fadeHandleAt = useCallback(
    (x: number, y: number): { clip: Clip; which: 'in' | 'out' } | null => {
      const row = rowAtY(y);
      if (!row) return null;
      const lanes = laneCount(row.track.id);
      const laneH = row.track.height / lanes;
      const localY = y - RULER_H + scrollY - row.top;
      if (localY % laneH > FADE_BAND_H) return null;
      const lane = Math.min(lanes - 1, Math.max(0, Math.floor(localY / laneH)));
      for (const c of clipsByTrack.get(row.track.id) ?? []) {
        if (c.kind !== 'audio' || (c.lane ?? 0) !== lane) continue;
        const cw = c.length * zoom;
        if (cw <= 12) continue;
        const x0 = beatToX(c.start);
        const f = clampFades(c.fadeIn, c.fadeOut, c.length);
        if (Math.abs(x - (x0 + f.fadeIn * zoom)) <= FADE_GRAB_PX) return { clip: c, which: 'in' };
        if (Math.abs(x - (x0 + cw - f.fadeOut * zoom)) <= FADE_GRAB_PX) {
          return { clip: c, which: 'out' };
        }
      }
      return null;
    },
    [rowAtY, laneCount, clipsByTrack, scrollY, zoom, beatToX],
  );

  /** ¿Está libre [start, start+length) en la pista? (para el pintado en serie) */
  const freeAt = useCallback(
    (trackId: Id, start: number, length: number, lane?: number): boolean => {
      const list = clipsByTrack.get(trackId) ?? [];
      return !list.some(
        (c) =>
          (lane === undefined || (c.lane ?? 0) === lane) &&
          c.start < start + length && c.start + c.length > start,
      );
    },
    [clipsByTrack],
  );

  // ── Dibujo ────────────────────────────────────────────────────────────────

  const themeVersion = useThemeVersion();

  /**
   * Lector de tokens del tema para un lienzo: cacheado por versión de tema y
   * documento (`TokenCache`), así que `getComputedStyle` se hace una vez por
   * tema y no en cada dibujo. `--pl-*` son literales por tema (playlist.css).
   */
  const tokenReader = useCallback(
    (canvas: HTMLCanvasElement) => {
      paint.tokens.sync(themeVersion, canvas.ownerDocument);
      let style: CSSStyleDeclaration | null = null;
      const read = (name: string) => (style ??= getComputedStyle(canvas)).getPropertyValue(name);
      return (name: string) => paint.tokens.get(name, read);
    },
    [paint, themeVersion],
  );

  /**
   * Capa del cursor: el caret (siempre en SONG) y, reproduciendo, la raya del
   * playhead. Lo pinta el bucle de reproducción en cada fotograma, y solo
   * toca el lienzo si cambió la columna de dispositivo donde cae
   * (`playheadSignature`). Lee la posición del store al vuelo.
   */
  const drawPlayhead = useCallback(() => {
    // Señales de repintado con el transporte PARADO (con él en marcha ya
    // repinta el bucle): el caret movido con un clic o un nudge (`idlePos`),
    // el paso a parado (la raya se va) y el cambio de modo SONG/PAT.
    void idlePos;
    void playing;
    void playMode;
    const canvas = overlayRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const size = fitCanvas(canvas, w, h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const ui = useUiStore.getState();
    const visible = ui.playMode === 'song';
    const x = beatToX(ui.positionBeats);
    const signature = playheadSignature({
      canvas: identityOf(canvas),
      width: size.width,
      height: size.height,
      theme: themeVersion,
      visible,
      line: ui.playing,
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
    // Alineado a la columna de dispositivo: una raya nítida, no una de 1,5 px
    // repartida con antialias entre dos o tres columnas.
    const lw = playheadWidth(size.scaleX);
    const px = snapToDevice(x, size.scaleX);
    const cx = px + lw / 2;
    ctx.fillStyle = tokenReader(canvas)('--pl-playhead');
    ctx.beginPath();
    ctx.moveTo(cx - 4, RULER_H - 8);
    ctx.lineTo(cx + 4, RULER_H - 8);
    ctx.lineTo(cx, RULER_H - 1);
    ctx.closePath();
    ctx.fill();
    if (ui.playing) ctx.fillRect(px, RULER_H, lw, h - RULER_H);
  }, [beatToX, themeVersion, idlePos, playing, playMode, tokenReader]);
  /**
   * `draw` llama a la capa del cursor por este ref y NO la lista en sus deps
   * (03-H10): `drawPlayhead` cambia de identidad con cada seek parado y cada
   * play/stop, y arrastrarla hacía que esos gestos repintaran la rejilla entera
   * (y re-suscribieran el ResizeObserver y el entorno del lienzo). La capa ya
   * tiene su propio efecto para eso.
   */
  const drawPlayheadRef = useRef(drawPlayhead);
  drawPlayheadRef.current = drawPlayhead;

  const draw = useCallback(() => {
    // recPhase: invalida al terminar una toma (ver su declaración).
    void recPhase;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const size = fitCanvas(canvas, w, h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
    /** Píxeles de búfer por píxel CSS: la resolución a la que se calculan las ondas. */
    const scale = size.scaleX;
    /** Línea fina: un número entero de píxeles de dispositivo (1 a dpr 1–1,49). */
    const hair = Math.max(1, Math.round(scale)) / scale;

    const col = tokenReader(canvas);
    const font = col('font-family');
    const accent = col('--accent-mark');
    const paper = { ground: col('--pl-ground'), ink: col('--pl-ink'), dim: col('--pl-ink-dim') };
    /** Letra de la regla, los marcadores y las etiquetas. */
    const small = soft ? `500 11px ${font}` : `9px ${font}`;

    ctx.clearRect(0, 0, w, h);

    // Vista de notas por patrón: cacheada mientras no cambie el proyecto
    // (`pattern-preview.ts` explica por qué no por identidad del patrón).
    const patternPreview = (pid: Id) => paint.previews.get(project, pid, project.patterns[pid]);

    /** Búferes de la envolvente con sitio para `n` columnas. */
    const envelope = (n: number) => {
      const s = paint.scratch;
      if (s.top.length < n) {
        s.top = new Float32Array(Math.max(n, s.top.length * 2));
        s.bot = new Float32Array(s.top.length);
      }
      return s;
    };

    /**
     * Un trozo de la onda de un clip de audio, como figura en coordenadas del
     * trozo (origen en su esquina izquierda, a la altura de `top`). Sale de la
     * caché si nada de lo que la dibuja cambió (`waveTileKey`).
     */
    const waveTile = (pk: Peaks, g: SampleWaveGeometry, height: number, tile: number): Path2D => {
      const key = waveTileKey({
        peaks: identityOf(pk),
        offset: g.offset,
        spanSec: g.spanSec,
        clipW: g.clipW,
        height,
        dpr: scale,
        tile,
      });
      const hit = paint.waves.get(key);
      if (hit) return hit;
      const width = tileWidth(g.clipW, tile);
      const cols = tileColumns(width, scale);
      const env = envelope(cols);
      fillEnvelope(cols, sampleColumnRange(g, tile * WAVE_TILE_CSS, scale), pk, env.top, env.bot);
      const path = new Path2D();
      traceEnvelope(path, env.top, env.bot, cols, {
        dpr: scale,
        mid: height / 2,
        amp: height / 2 - 0.5,
        width,
        minThick: 1,
      });
      paint.waves.set(key, path, Math.max(1, cols));
      return path;
    };

    /** Pinta un clip (cuerpo, nombre y contenido según su kind). */
    const drawClip = (
      c: Clip,
      rowY: number,
      rowH: number,
      ghost = false,
      selected = false,
      take?: { lane: number; total: number },
    ) => {
      const x = beatToX(c.start);
      const cw = Math.max(2, c.length * zoom - 1);
      if (x + cw < 0 || x > w) return;
      const patternColor =
        c.kind === 'pattern' && c.patternId ? project.patterns[c.patternId]?.color : undefined;
      // El color de la pista manda sobre el del patrón —personalizar una pista
      // tiene que pintar lo que hay dentro— y el color propio del clip sigue
      // ganando a los dos: un clip marcado en verde se queda verde.
      const color = resolveClipColor(
        c.color,
        patternColor,
        accent,
        project.playlistTracks[c.playlistTrackId]?.color,
      );
      // En «Suave» un clip se ve callado también si lo está su pista: con una en
      // solo, se distingue de un vistazo qué suena.
      const ink = soft
        ? paint.inks.get(color, paper, {
            selected,
            muted: c.muted || project.playlistTracks[c.playlistTrackId]?.muted === true,
          })
        : null;
      const base = c.muted && !ink ? 0.45 : 1;
      const box = clipBox(rowY, rowH, soft);
      /** El archivo de este clip no está en este equipo: se ve y se lee, no sale plano. */
      const lost = c.kind === 'audio' && c.sampleId !== undefined && missingSamples[c.sampleId] !== undefined;
      /** Color de las notas, la onda y la curva. */
      const marks = ink?.marks ?? color;

      ctx.beginPath();
      ctx.roundRect(x + 0.5, box.y, cw, box.h, box.r);
      ctx.fillStyle = ink?.body ?? color;
      // Opacidad del cuerpo por tema (`--pl-clip-fill-alpha`, más alta en Claro: C-15).
      const fillAlpha = ink?.fill ?? (Number.parseFloat(col('--pl-clip-fill-alpha')) || 0.24);
      ctx.globalAlpha = base * (c.kind === 'automation' ? fillAlpha * 0.6 : fillAlpha);
      ctx.fill();
      ctx.globalAlpha = ghost ? base * 0.55 : ink ? 0.45 : base * 0.9;
      ctx.strokeStyle = ghost ? col('--pl-ghost') : marks;
      if (ghost) ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      if (lost) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = col('--pl-rec');
        ctx.setLineDash([4, 3]);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Seleccionado: velo + marco del acento. Va con el acento y no con el
      // color del clip porque un clip ya es de su color: sin un tono ajeno,
      // "seleccionado" no se distingue de "es una pista azul".
      // En «Suave», un anillo del color de la letra: la primera pista nace con el
      // azul del acento, y ahí un anillo azul no decía nada (92 §3.1).
      if (selected && ink) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = paper.ink;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x + 1.5, box.y + 1, Math.max(0, cw - 2), box.h - 2, Math.max(0, box.r - 1));
        ctx.stroke();
        ctx.lineWidth = 1;
      } else if (selected) {
        ctx.globalAlpha = 0.2;
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      // Todo el contenido queda recortado al rectángulo del clip.
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x + 0.5, box.y, cw, box.h, box.r);
      ctx.clip();

      // Franja superior con el nombre. En «Suave» no hay: el nombre va sobre el cuerpo.
      if (!ink) {
        ctx.globalAlpha = base * 0.85;
        ctx.fillStyle = color;
        ctx.fillRect(x + 0.5, box.y, cw, box.titleH);
      }
      const writeTitle = () => {
        ctx.globalAlpha = base;
        ctx.fillStyle = ink?.title ?? col('--pl-clip-text');
        ctx.font = ink ? `600 11px ${font}` : `9px ${font}`;
        // En una pista con tomas apiladas la toma va DELANTE del nombre: con el
        // carril estrecho solo se lee el principio, y «Toma 2 de 3 · Callada»
        // es justo lo que hay que saber para elegir (y por qué se ve apagada).
        // Antes era «T2», que nadie sabía leer. Sin tomas apiladas no cambia.
        const own = take === undefined
          ? clipLabel(c, project)
          : `${takeLaneLabel(take.lane, take.total, c.muted)} · ${clipLabel(c, project)}`;
        const label = lost ? missingClipLabel(own) : own;
        // Solo los clips de audio: el BPM/clave del sample se pega al nombre,
        // separado por el mismo punto medio que el número de toma. En una tira
        // estrecha el canvas recorta lo que no cabe, que es lo esperado.
        const analysis = c.kind === 'audio' && c.sampleId
          ? summaryForSample(project.samples[c.sampleId], analysisEntries)
          : undefined;
        const badge = analysis ? analysisBadge(analysis) : '';
        const title = badge ? `${label} · ${badge}` : label;
        if (ink) {
          // El nombre de un clip que empieza fuera de la vista se queda en el borde:
          // con el tema largo se veía el clip y no qué era.
          const tx = Math.max(x, 0) + 7;
          ctx.fillText(fitTitle(title, x + cw - tx - 5, (s) => ctx.measureText(s).width), tx, box.titleY);
        } else ctx.fillText(title, x + 4, box.titleY);
      };
      const titled = cw > 26 && rowH >= 12;
      if (titled && !ink) writeTitle();

      const { top, contentH: ah } = box;
      if (c.kind === 'pattern' && c.patternId && ah > 4) {
        // Mini-preview de las notas; el patrón se repite a lo ancho del clip.
        const pat = project.patterns[c.patternId];
        if (pat) {
          const pv = patternPreview(c.patternId);
          const patLen = Math.max(0.25, pat.length);
          ctx.globalAlpha = ink ? 1 : base * 0.75;
          ctx.fillStyle = marks;
          const noteH = ink ? noteThickness(ah, pv.span, scale) : 2;
          // Un patrón de una sola nota (un bombo) va al medio, no pegado abajo.
          const flat = ink !== null && pv.flat;
          // Todas las notas en UNA figura y un solo `fill()` (antes, un
          // `fillRect` por nota y repetición). Cada nota cae en una fila de
          // píxeles de dispositivo: barras nítidas, no de 2 px a medio píxel.
          ctx.beginPath();
          let tiles = 0;
          for (let tile = -(c.patternOffset ?? 0); tile < c.length && tiles < 64; tile += patLen, tiles++) {
            for (const n of pv.notes) {
              const s = tile + n.start;
              if (s + n.duration <= 0 || s >= c.length) continue;
              const nx = x + Math.max(0, s) * zoom;
              if (nx > w) continue;
              const nw = Math.max(1.5, (Math.min(c.length, s + n.duration) - Math.max(0, s)) * zoom - 0.5);
              if (nx + nw < 0) continue;
              const ny = snapToDevice(top + (flat ? 0.5 : 1 - (n.key - pv.min) / pv.span) * (ah - noteH), scale);
              ctx.rect(nx, ny, nw, noteH);
            }
          }
          ctx.fill();
        }
      } else if (c.kind === 'automation' && ah > 4) {
        // El mismo valor del editor/motor, incluso con anclas fuera del clip cortado.
        const pts = (c.points ?? []).slice().sort((a, b) => a.time - b.time);
        if (pts.length > 0) {
          const px = (t: number) => x + Math.min(c.length, Math.max(0, t)) * zoom;
          const py = (v: number) => top + (1 - Math.min(1, Math.max(0, v))) * ah;
          ctx.beginPath();
          ctx.moveTo(x, py(automationCurveValue(pts, 0)));
          const steps = Math.max(1, Math.min(256, Math.ceil(cw / 3)));
          for (let i = 1; i <= steps; i++) {
            const time = c.length * i / steps;
            ctx.lineTo(px(time), py(automationCurveValue(pts, time)));
          }
          ctx.strokeStyle = marks;
          ctx.globalAlpha = ink ? 1 : base * 0.9;
          ctx.lineWidth = ink ? 1.5 : 1.2;
          ctx.stroke();
          ctx.lineTo(x + cw, top + ah);
          ctx.lineTo(x, top + ah);
          ctx.closePath();
          ctx.globalAlpha = base * 0.2;
          ctx.fillStyle = marks;
          ctx.fill();
        }
      } else if (lost && ah > 4) {
        // Rayado en vez de onda: aquí iría el audio que falta.
        const from = Math.max(0, x);
        const to = Math.min(w, x + cw);
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = col('--pl-rec');
        ctx.lineWidth = 1;
        ctx.beginPath();
        // Fase fija al clip, para que el rayado no baile al desplazar la vista.
        for (let sx = from - ((from - x) % 10) - ah; sx < to; sx += 10) {
          ctx.moveTo(sx, top + ah);
          ctx.lineTo(sx + ah, top);
        }
        ctx.stroke();
      } else if (c.kind === 'audio' && ah > 4) {
        // Forma de onda REAL del sample, no una raya decorativa: con los FX de
        // la librería, ver dónde pega el golpe es la diferencia entre colocar
        // el clip y adivinarlo. Los picos vienen de la caché compartida;
        // mientras se decodifican se pinta la línea central de siempre, así que
        // el clip nunca sale vacío.
        const sample = c.sampleId ? project.samples[c.sampleId] : undefined;
        const pk = sample ? requestPeaks(sample) : undefined;
        ctx.globalAlpha = ink ? 1 : base * 0.7;
        ctx.fillStyle = marks;
        if (pk && pk.duration > 0) {
          const offset = c.audioOffset ?? 0;
          // Con stretch el sample (desde su offset) se estira hasta llenar el
          // clip; sin él avanza a tiempo real y puede acabarse antes.
          const spanSec = c.audioStretch
            ? Math.max(0.001, c.audioSourceLength ?? (pk.duration - offset))
            : c.length * (60 / project.tempo);
          // Una columna por píxel de DISPOSITIVO con el min/max de todo lo que
          // cubre, rellena de una vez y cacheada por trozos (`wave-paint.ts`).
          const seen = visibleTiles(x, cw, w);
          if (seen) {
            const g: SampleWaveGeometry = {
              offset,
              spanSec,
              clipW: cw,
              duration: pk.duration,
              peakCols: Math.min(pk.max.length, pk.min.length),
            };
            let shape: Path2D;
            if (seen.first === seen.last) {
              shape = waveTile(pk, g, ah, seen.first);
              ctx.translate(x + seen.first * WAVE_TILE_CSS, top);
            } else {
              // Varios trozos en una sola figura: un solo relleno, sin costura
              // de antialias entre trozos.
              shape = new Path2D();
              for (let t = seen.first; t <= seen.last; t++) {
                shape.addPath(waveTile(pk, g, ah, t), { a: 1, b: 0, c: 0, d: 1, e: t * WAVE_TILE_CSS, f: 0 });
              }
              ctx.translate(x, top);
            }
            ctx.fill(shape);
            ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
          }
        } else {
          ctx.fillRect(x + 2, top + ah / 2, cw - 4, 1.5);
        }
      }
      // Fundidos (solo audio): la recta que se aplica de verdad, con la zona
      // que se está quitando sombreada y un tirador redondo en la punta. El
      // tirador se pinta AUNQUE el fundido sea 0 — pegado a la esquina — o
      // nadie sabría que se puede arrastrar.
      if (c.kind === 'audio' && cw > 12) {
        const f = clampFades(c.fadeIn, c.fadeOut, c.length);
        const yTop = ink ? box.y + 1 : rowY + 2;
        const yBot = ink ? box.y + box.h - 1 : rowY + rowH - 3;
        /** Cuña de lo que se está quitando + la recta de la rampa. */
        const wedge = (cornerX: number, tipX: number) => {
          ctx.beginPath();
          ctx.moveTo(cornerX, yTop);
          ctx.lineTo(tipX, yTop);
          ctx.lineTo(cornerX, yBot);
          ctx.closePath();
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = ink ? paper.ground : col('--pl-row');
          ctx.fill();
          ctx.globalAlpha = 0.9;
          ctx.strokeStyle = col('--pl-fade');
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(cornerX, yBot);
          ctx.lineTo(tipX, yTop);
          ctx.stroke();
        };
        if (f.fadeIn > 0) wedge(x, x + f.fadeIn * zoom);
        if (f.fadeOut > 0) wedge(x + cw, x + cw - f.fadeOut * zoom);
        ctx.globalAlpha = 1;
        ctx.fillStyle = ink ? marks : col('--pl-fade');
        ctx.lineWidth = 1;
        for (const hx of [x + f.fadeIn * zoom, x + cw - f.fadeOut * zoom]) {
          ctx.beginPath();
          ctx.arc(
            Math.min(x + cw - 2, Math.max(x + 2, hx)),
            yTop + 1,
            FADE_HANDLE_R,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
      // Lo último, para que la sombra de un fundido no le coma las primeras letras.
      if (titled && ink) writeTitle();

      ctx.restore();
      ctx.globalAlpha = 1;
    };

    // ── Filas ──
    for (const r of rows) {
      const y = RULER_H + r.top - scrollY;
      const rh = r.track.height;
      if (y + rh < RULER_H || y > h) continue;
      ctx.fillStyle = col('--pl-row');
      ctx.fillRect(0, Math.max(RULER_H, y), w, Math.min(rh, y + rh - RULER_H));
      ctx.fillStyle = col('--pl-row-line');
      ctx.fillRect(0, snapToDevice(y + rh - 1, scale), w, hair);
    }

    // La rejilla (líneas, clips, loop) no invade la regla.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, RULER_H, w, h - RULER_H);
    ctx.clip();

    // En «Suave», la rejilla acaba con la última pista: debajo no se puede pintar.
    const gridH = Math.max(0, (soft ? Math.min(h, RULER_H + totalH - scrollY) : h) - RULER_H);

    // Compases alternos + líneas verticales (con compases variables).
    const lastBeat = scrollX + w / zoom;
    const bars = barsIn(scrollX, lastBeat);
    const barStarts = new Set<number>();
    for (const bar of bars) {
      barStarts.add(Math.round(bar.beat * 1000));
      if (bar.index % 2 === 1) {
        ctx.fillStyle = col('--pl-bar-alt');
        const bx = snapToDevice(beatToX(bar.beat), scale);
        ctx.fillRect(bx, RULER_H, snapToDevice(beatToX(bar.beat + bar.num), scale) - bx, gridH);
      }
    }
    // Líneas alineadas a la columna de dispositivo y de un número entero de
    // píxeles de dispositivo: con el scroll en fracción de beat, una línea de
    // 1 px a media columna salía como dos columnas grises a media opacidad.
    for (let b = Math.floor(scrollX); b <= lastBeat; b++) {
      const isBar = barStarts.has(Math.round(b * 1000));
      if (!isBar && zoom < 12) continue; // beats solo con zoom suficiente
      ctx.fillStyle = isBar ? col('--pl-grid-bar') : col('--pl-grid-beat');
      ctx.fillRect(snapToDevice(beatToX(b), scale), RULER_H, hair, gridH);
    }

    // Región de loop: banda tenue + límites.
    if (loopRegion) {
      const x0 = beatToX(loopRegion.start);
      const x1 = beatToX(loopRegion.end);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.06;
      ctx.fillRect(x0, RULER_H, x1 - x0, gridH);
      ctx.globalAlpha = 0.35;
      ctx.fillRect(x0, RULER_H, 1, gridH);
      ctx.fillRect(x1, RULER_H, 1, gridH);
      ctx.globalAlpha = 1;
    }

    // La toma que se está grabando, colocada donde va a caer al parar. Si
    // estrena un carril, la pista se reparte ya entre todos: es lo mismo que
    // hará al guardarse (la pista crece), así nada salta al parar.
    // Lo que el clic derecho mantenido ya se llevó: no se pinta (se borra al soltar).
    const erasing = drag.current?.mode === 'erase' ? drag.current.ids : null;
    const live = liveRecordingView();
    liveShown.current = live.length > 0;
    const liveLanes = new Map<Id, number>();
    for (const v of live) {
      for (const c of v.clips) liveLanes.set(v.trackId, Math.max(liveLanes.get(v.trackId) ?? 0, c.lane + 1));
    }
    const lanesOf = (trackId: Id) => Math.max(laneCount(trackId), liveLanes.get(trackId) ?? 0);

    // Clips por pista + ghosts del gesto de pintado.
    for (const r of rows) {
      const y = RULER_H + r.top - scrollY;
      if (y + r.track.height < RULER_H || y > h) continue;
      const lanes = lanesOf(r.track.id);
      const laneH = r.track.height / lanes;
      // «Toma X de N» cuenta solo los clips que se PISAN (su pila), no los
      // carriles de la pista: un clip suelto en otro compás no es «Toma 1 de 2».
      const stacks = lanes > 1 ? takeStacks(clipsByTrack.get(r.track.id) ?? []) : new Map<Id, TakeStackSlot>();
      for (const c of clipsByTrack.get(r.track.id) ?? []) {
        if (erasing?.has(c.id)) continue;
        const lane = Math.min(lanes - 1, Math.max(0, c.lane ?? 0));
        const take = stacks.get(c.id);
        drawClip(c, y + lane * laneH, laneH, false, selection.has(c.id), take ? { lane: take.lane, total: take.total } : undefined);
      }
      // Cada pila, con un borde que abarca sus carriles: se ve de un vistazo
      // qué tomas son versiones de lo mismo.
      if (stacks.size > 0) {
        const drawn = new Set<Id>();
        ctx.strokeStyle = col('--pl-take-stack');
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 2]);
        for (const slot of stacks.values()) {
          if (drawn.has(slot.stackId)) continue;
          drawn.add(slot.stackId);
          const sx = beatToX(slot.start);
          const sw = (slot.end - slot.start) * zoom;
          if (sx + sw < 0 || sx > w) continue;
          ctx.beginPath();
          ctx.roundRect(sx - 1.5, y + 0.5, sw + 2, r.track.height - 2, 4);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      // Línea fina entre carriles para que se vea que hay tomas apiladas.
      if (lanes > 1) {
        ctx.fillStyle = col('--pl-grid-beat');
        for (let l = 1; l < lanes; l++) ctx.fillRect(0, snapToDevice(y + l * laneH, scale), w, hair);
      }
    }
    if (live.length > 0) {
      const rec = col('--pl-rec');
      for (const v of live) {
        const r = rows.find((row) => row.track.id === v.trackId);
        if (!r) continue;
        const rowY = RULER_H + r.top - scrollY;
        if (rowY + r.track.height < RULER_H || rowY > h) continue;
        const laneH = r.track.height / lanesOf(v.trackId);
        const framesPerBeat = v.sampleRate * 60 / v.tempo;
        for (const c of v.clips) {
          const x = beatToX(c.start);
          const cw = Math.max(2, c.length * zoom - 1);
          if (x + cw < 0 || x > w) continue;
          const y = rowY + c.lane * laneH;
          const ink = soft ? paint.inks.get(rec, paper, { muted: c.muted }) : null;
          const base = c.muted && !ink ? 0.45 : 1;
          const box = clipBox(y, laneH, soft);
          ctx.beginPath();
          ctx.roundRect(x + 0.5, box.y, cw, box.h, box.r);
          ctx.fillStyle = rec;
          ctx.globalAlpha = ink?.fill ?? base * 0.2;
          ctx.fill();
          ctx.globalAlpha = base * 0.9;
          ctx.strokeStyle = ink?.marks ?? rec;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.save();
          ctx.clip();
          if (cw > 40 && laneH >= 18) {
            ctx.globalAlpha = base;
            ctx.fillStyle = ink?.title ?? rec;
            ctx.font = ink ? `600 11px ${font}` : `9px ${font}`;
            const what = c.muted ? tr('Vuelta anterior', 'Previous pass') : tr('● Grabando', '● Recording');
            ctx.fillText(what, ink ? Math.max(x, 0) + 7 : x + 4, box.titleY);
          }
          const top = laneH >= 18 ? box.top : box.y;
          const ah = (soft ? box.y + box.h - 4 : y + laneH - 4) - top;
          if (ah > 4) {
            ctx.fillStyle = ink?.marks ?? rec;
            ctx.globalAlpha = ink ? 1 : base * 0.85;
            // Misma figura que las ondas de los clips, pero sin caché: la toma
            // crece en cada fotograma. Solo el tramo visible.
            const from = Math.max(0, Math.floor(-x));
            const width = Math.min(cw, Math.ceil(w - x)) - from;
            const cols = tileColumns(width, scale);
            if (cols > 0) {
              const env = envelope(cols);
              fillEnvelope(cols, liveColumnRange(v.peaks, c.offsetBeats, zoom, framesPerBeat, from, scale), v.peaks, env.top, env.bot);
              const shape = new Path2D();
              traceEnvelope(shape, env.top, env.bot, cols, { dpr: scale, mid: ah / 2, amp: ah / 2 - 0.5, width, minThick: 1 });
              ctx.translate(x + from, top);
              ctx.fill(shape);
              ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
            }
          }
          ctx.restore();
          ctx.globalAlpha = 1;
        }
      }
    }
    if (paintGhost.current) {
      for (const c of paintGhost.current) {
        const r = rows.find((row) => row.track.id === c.playlistTrackId);
        if (r) {
          const lanes = laneCount(r.track.id);
          const laneH = r.track.height / lanes;
          const lane = Math.min(lanes - 1, Math.max(0, c.lane ?? 0));
          drawClip(
            c,
            RULER_H + r.top - scrollY + lane * laneH,
            laneH,
            true,
            false,
            lanes > 1 ? { lane, total: lanes } : undefined,
          );
        }
      }
    }
    // La PRÓXIMA toma, antes de grabar: la región que re-graba (modo toma), el
    // pre-roll sombreado y la línea donde entra, en la fila de su pista. Sale
    // de `nextTakePlan`, la misma decisión que tomará `startRecording`. Va
    // después de todos los clips (y fantasmas) para quedar por encima.
    if (takeMark) {
      const r = rows.find((row) => row.track.id === takeMark.trackId);
      const rowY = r ? RULER_H + r.top - scrollY : 0;
      if (r && rowY + r.track.height >= RULER_H && rowY <= h) {
        const rh = r.track.height;
        if (takeMark.punch) {
          const px0 = beatToX(takeMark.punch.start);
          ctx.fillStyle = col('--pl-rec-punch');
          ctx.fillRect(px0, rowY, beatToX(takeMark.punch.end) - px0, rh - 1);
        }
        const x1 = beatToX(takeMark.start);
        const x0 = beatToX(takeMark.prerollFrom);
        if (x1 > x0) {
          ctx.fillStyle = col('--pl-rec-preroll');
          ctx.fillRect(x0, rowY, x1 - x0, rh - 1);
        }
        const ghost = col('--pl-rec-ghost');
        ctx.strokeStyle = ghost;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1 + 0.5, rowY);
        ctx.lineTo(x1 + 0.5, rowY + rh - 1);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        // La etiqueta va ENCIMA de los clips (este bloque se pinta después) y
        // sobre un fondo propio: sin él, el nombre del clip de debajo la
        // tapaba y se leía «…ima toma».
        if (rh >= 16 && x1 > -200 && x1 < w) {
          ctx.font = soft ? small : `10px ${font}`;
          const tw = ctx.measureText(takeMark.label).width;
          const ly = rowY + Math.min(rh - 4, soft ? 14 : 12);
          ctx.fillStyle = col('--pl-rec-label-bg');
          ctx.beginPath();
          if (soft) ctx.roundRect(x1 + 2, ly - 11, tw + 7, 15, 4);
          else ctx.roundRect(x1 + 2, ly - 10, tw + 7, 13, 3);
          ctx.fill();
          ctx.fillStyle = ghost;
          ctx.fillText(takeMark.label, x1 + 5, ly);
        }
      }
    }

    // Rectángulo de selección en curso.
    const dm = drag.current;
    if (dm?.mode === 'marquee') {
      const mx = Math.min(dm.x0, dm.x1);
      const my = Math.min(dm.y0, dm.y1);
      const mw = Math.abs(dm.x1 - dm.x0);
      const mh = Math.abs(dm.y1 - dm.y0);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.1;
      ctx.fillRect(mx, my, mw, mh);
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = accent;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.strokeRect(mx + 0.5, my + 0.5, mw, mh);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // ── Regla ──
    ctx.fillStyle = col('--pl-ruler-bg');
    ctx.fillRect(0, 0, w, RULER_H);
    ctx.fillStyle = col('--pl-row-line');
    ctx.fillRect(0, RULER_H - 1, w, 1);
    if (loopRegion) {
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.3;
      ctx.fillRect(beatToX(loopRegion.start), 0, (loopRegion.end - loopRegion.start) * zoom, 13);
      ctx.globalAlpha = 1;
    }
    // Números de compás (espaciados según zoom) y ticks.
    ctx.font = small;
    const every = Math.max(1, Math.ceil((soft ? 40 : 34) / (barLen * zoom)));
    for (const bar of bars) {
      const x = beatToX(bar.beat);
      ctx.fillStyle = col('--pl-grid-bar');
      ctx.fillRect(snapToDevice(x, scale), RULER_H - 7, hair, 7);
      if (bar.index % every === 0) {
        ctx.fillStyle = col('--pl-ruler-text');
        ctx.fillText(String(bar.index + 1), x + 3, RULER_H - 9);
      }
    }

    // Marcadores de sección: bandera con nombre en la regla + guía en la rejilla.
    for (const m of Object.values(project.markers)) {
      const mx = beatToX(m.time);
      if (mx < -100 || mx > w + 20) continue;
      ctx.fillStyle = m.color;
      ctx.fillRect(mx, 0, 2, RULER_H);
      ctx.globalAlpha = 0.16;
      ctx.fillRect(mx, RULER_H, 1, gridH);
      ctx.globalAlpha = 1;
      ctx.font = small;
      const tw = ctx.measureText(m.name).width;
      if (soft) {
        ctx.beginPath();
        ctx.roundRect(mx, 1, tw + 10, 14, [0, 4, 4, 0]);
        ctx.fill();
        ctx.fillStyle = readableInk(m.color);
        ctx.fillText(m.name, mx + 5, 12);
        continue;
      }
      ctx.globalAlpha = 0.9;
      ctx.fillRect(mx + 2, 1, tw + 8, 11);
      ctx.globalAlpha = 1;
      ctx.fillStyle = col('--pl-ruler-bg');
      ctx.fillText(m.name, mx + 6, 9.5);
    }

    // Cursores remotos: caret con nombre de quien está tocando la playlist.
    for (const p of peers) {
      if (p.isSelf || p.activity?.editor !== 'Playlist' || p.activity.beat === undefined) continue;
      const px = beatToX(p.activity.beat);
      if (px < -80 || px > w + 20) continue;
      ctx.fillStyle = p.user.color;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(px, RULER_H, 1.5, gridH);
      ctx.font = small;
      const tw = ctx.measureText(p.user.name).width;
      ctx.fillRect(px, RULER_H + 2, tw + 8, soft ? 15 : 12);
      ctx.fillStyle = soft ? readableInk(p.user.color) : col('--pl-ruler-bg');
      ctx.fillText(p.user.name, px + 4, RULER_H + (soft ? 13.5 : 11.5));
      ctx.globalAlpha = 1;
    }

    // El caret y el playhead van en su propia capa (`drawPlayhead`). Se le
    // da la vuelta aquí también porque este dibujo es el que corre al
    // redimensionar: la capa tiene que crecer con el lienzo. Si no cambió
    // nada, `drawPlayhead` sale sin tocar el lienzo.
    drawPlayheadRef.current();
  }, [rows, totalH, clipsByTrack, project, zoom, scrollX, scrollY, loopRegion, barLen, beatToX, peers, laneCount, barsIn, takeMark, paint, soft, tokenReader, selection, recPhase, analysisEntries, missingSamples]);

  useEffect(() => {
    draw();
  }, [draw]);

  // El caret parado se mueve sin repintar la rejilla: solo su capa.
  useEffect(() => {
    drawPlayhead();
  }, [drawPlayhead]);

  // Los picos de un sample llegan tarde (hay que decodificar el archivo): el
  // clip se pinta ya y se repinta solo cuando su onda está lista.
  useEffect(() => onPeaksReady(draw), [draw]);

  // Mientras suena la canción: cada fotograma mueve SOLO la capa del cursor.
  // La rejilla entera se repinta únicamente si hay una toma en vivo creciendo
  // (`frameWork`) o si el lienzo dejó de casar con su tamaño (cambio de dpr
  // al pasar la ventana a otra pantalla), que antes curaba este mismo bucle.
  useEffect(() => {
    if (!playing || playMode !== 'song') return;
    let raf = 0;
    const loop = () => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      const stale = !!canvas && !!wrap && isBackingStale(
        canvas,
        wrap.clientWidth,
        wrap.clientHeight,
        (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1,
      );
      if (stale || frameWork(useRecorderStore.getState().phase, liveShown.current) === 'full') draw();
      else drawPlayhead();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, playMode, draw, drawPlayhead]);

  // Con el transporte parado nada repinta solo, así que lo que cambia fuera
  // de React se escucha: el dpr (ventana a otra pantalla) y las fuentes web
  // que terminan de cargar (los nombres se pintaron con la de reserva).
  useEffect(
    () => watchCanvasEnvironment(wrapRef.current?.ownerDocument.defaultView ?? window, draw),
    [draw],
  );

  // Redibuja al cambiar el tamaño del contenedor (ventana interna o app).
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      clampScrollY();
      setViewSize((v) => (v.w === wrap.clientWidth && v.h === wrap.clientHeight ? v : { w: wrap.clientWidth, h: wrap.clientHeight }));
      draw();
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [draw, clampScrollY]);

  // ── Transporte: seek y loop desde la regla ────────────────────────────────

  const doSeek = useCallback((beat: number) => {
    engine.seek(beat);
    // Reflejo inmediato del caret sin esperar al frame de medidores.
    useUiStore.setState({ positionBeats: beat });
  }, []);

  const clearLoop = useCallback(() => {
    setLoopRegion(null);
    // Quitar la región NO para el transporte: se vuelve a ciclar el timeline
    // entero (enabled=true, sin región). Con `false` el patrón sonaba una sola
    // vez y el transporte se quedaba muerto.
    engine.setLoop(0, 0, true);
  }, [setLoopRegion]);

  /** Corta un clip en el beat dado (dos clips, con offsets coherentes). */
  const sliceClip = useCallback(
    (clip: Clip, cut: number) => {
      const commands = sliceClipCommands(project, clip, cut);
      if (commands.length === 0) return;
      const label = tr('Cortar clip', 'Cut clip');
      store.dispatch({ type: 'batch', label, commands }, { label });
    },
    [project],
  );

  /**
   * «Dividir»: corta en el playhead todos los clips seleccionados que lo
   * crucen, en UN paso de undo. El botón y la tecla S usan esto; Shift+clic
   * sigue cortando en el punto pulsado.
   */
  const splitSelectionAtPlayhead = useCallback(() => {
    const cut = useUiStore.getState().positionBeats;
    const commands = sliceClipsAt(project, selectedIds, cut);
    if (commands.length === 0) {
      notifyBanner(tr('Mueve el cursor de reproducción dentro de un clip seleccionado para dividirlo.', 'Move the playhead inside a selected clip to split it.'));
      return;
    }
    const count = Math.ceil(commands.length / 2);
    const label = count === 1 ? tr('Cortar clip', 'Cut clip') : tr(`Cortar ${count} clips`, `Cut ${count} clips`);
    store.dispatch({ type: 'batch', label, commands }, { label });
  }, [project, selectedIds]);

  /**
   * Arranca un arrastre de movimiento con `clipId` como clip agarrado y `ids`
   * como grupo que viaja con él (normalmente la selección).
   */
  const startMove = useCallback(
    (clipId: Id, x: number, ids: readonly Id[]) => {
      const anchor = project.clips[clipId];
      if (!anchor) return;
      const orig = new Map<Id, MoveAnchor>();
      for (const id of ids) {
        const c = project.clips[id];
        if (!c) continue;
        orig.set(id, { start: c.start, trackIndex: trackIndexOf.get(c.playlistTrackId) ?? 0 });
      }
      // El clip agarrado siempre viaja, esté o no en la selección.
      if (!orig.has(clipId)) {
        orig.set(clipId, {
          start: anchor.start,
          trackIndex: trackIndexOf.get(anchor.playlistTrackId) ?? 0,
        });
      }
      drag.current = { mode: 'move', clipId, grabOffset: xToBeat(x) - anchor.start, orig };
    },
    [project, trackIndexOf, xToBeat],
  );

  /** El menú de un clip habla de lo elegido: si el clip no lo estaba, pasa a ser él. */
  const openClipMenu = useCallback((clipId: Id, at: { x: number; y: number; anchor: Element }) => {
    setSelection((sel) => (sel.has(clipId) ? sel : new Set([clipId])));
    setClipMenu({ clipId, ...at });
  }, []);

  // ── Interacción en el canvas ──────────────────────────────────────────────

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      capturePointer(canvas, e.pointerId);
      // Un arrastre = UN paso de undo aunque se pare más de 800 ms, y dos
      // arrastres seguidos son dos pasos (gesto del historial, 03-H3).
      store.beginGesture();
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      ensureAudioReady();

      // Regla: seek en cualquier altura; arrastrar arriba define el loop.
      if (y < RULER_H) {
        if (e.button === 2) {
          // Clic derecho sobre una bandera: borrar el marcador; si no, quitar loop.
          const m = markerAt(x);
          if (m) {
            store.dispatch(
              { type: 'removeMarker', markerId: m.id },
              { label: tr(`Borrar marcador "${m.name}"`, `Delete marker "${m.name}"`) },
            );
          } else {
            clearLoop();
          }
          return;
        }
        if (e.button !== 0) return;
        const beat = quant(xToBeat(x), snapOf(e), true);
        const marker = markerAt(x);
        if (marker) {
          // Clic sobre una bandera: salto exacto a su marcador. El doble clic
          // sigue abriendo el renombrado; el primer clic ya no borra el loop.
          drag.current = { mode: 'seek' };
          doSeek(marker.time);
        } else if (y < RULER_H / 2) {
          // Arriba se puede arrastrar un loop, pero un clic sin movimiento
          // también coloca el playhead: antes solo la mitad inferior hacía
          // seek y la regla parecía muerta en la franja de los números.
          drag.current = { mode: 'loop', anchor: beat, moved: false, x0: x };
        } else {
          drag.current = { mode: 'seek' };
          doSeek(beat);
        }
        return;
      }

      const hit = clipAt(x, y);
      pressed.current = [pressed.current[1], hit?.clip.id];

      // Clic central: alternar mute del clip. En una pista con tomas apiladas
      // significa "quiero ESTA toma": suena la elegida y callan las que pisa.
      if (e.button === 1) {
        if (hit) {
          const lanes = laneCount(hit.row.track.id);
          if (lanes > 1) {
            const list = clipsByTrack.get(hit.row.track.id) ?? [];
            const patches = chooseTakePatches(list, hit.clip.id) ?? [];
            if (patches.length > 0) {
              store.dispatch(
                { type: 'patchClips', patches },
                { label: tr(`Usar la toma ${(hit.clip.lane ?? 0) + 1}`, `Use take ${(hit.clip.lane ?? 0) + 1}`) },
              );
            }
          } else {
            store.dispatch(
              { type: 'patchClips', patches: [{ id: hit.clip.id, muted: !hit.clip.muted }] },
              { label: hit.clip.muted ? tr('Activar clip', 'Unmute clip') : tr('Silenciar clip', 'Mute clip') },
            );
          }
        }
        return;
      }

      // Shift+clic: cortar el clip en el beat del cursor (patrón y audio).
      if (e.button === 0 && e.shiftKey && hit && !hit.edge && hit.clip.kind !== 'automation') {
        sliceClip(hit.clip, quant(xToBeat(x), snapOf(e), true));
        return;
      }

      // Shift+clic derecho sobre un clip: su menú. El clic derecho a secas
      // sigue borrando, como en FL.
      if (e.button === 2 && e.shiftKey && hit) {
        openClipMenu(hit.clip.id, { x: e.clientX, y: e.clientY, anchor: canvas });
        return;
      }

      // Clic derecho: borrar, y manteniéndolo, borrar todo lo que se toque
      // (ver el modo 'erase'). Si el clip está seleccionado, se va el grupo
      // entero — es lo que uno espera después de haber marcado ocho clips.
      if (e.button === 2) {
        const ids = new Set<Id>();
        if (hit) {
          if (selection.has(hit.clip.id) && selectedIds.length > 1) for (const id of selectedIds) ids.add(id);
          else ids.add(hit.clip.id);
        }
        drag.current = { mode: 'erase', ids, x, y };
        draw();
        return;
      }
      if (e.button !== 0) return;

      const ctrl = e.ctrlKey || e.metaKey;

      // Tiradores de fundido: van antes que nada porque están DENTRO del clip
      // y si no, el gesto se lo comería el "mover".
      if (!ctrl && !e.shiftKey) {
        const fade = fadeHandleAt(x, y);
        if (fade) {
          drag.current = { mode: 'fade', clipId: fade.clip.id, which: fade.which };
          return;
        }
      }

      if (hit) {
        if (hit.edge) {
          drag.current = { mode: 'resize', clipId: hit.clip.id, edge: hit.edge };
        } else if (ctrl) {
          // Ctrl sobre un clip hace DOS cosas según lo que venga después:
          // soltar sin moverse lo mete o lo saca de la selección; arrastrar
          // duplica y mueve la copia, como toda la vida.
          drag.current = { mode: 'ctrlpick', clipId: hit.clip.id, x, y };
        } else {
          // Clic normal: si el clip ya estaba marcado, el grupo entero viaja
          // con él; si no, pasa a ser la selección.
          let ids = selectedIds;
          if (!selection.has(hit.clip.id)) {
            ids = [hit.clip.id];
            setSelection(new Set(ids));
          }
          startMove(hit.clip.id, x, ids);
        }
        return;
      }

      // Ctrl en zona vacía: rectángulo de selección (Shift para sumar).
      if (ctrl) {
        drag.current = { mode: 'marquee', x0: x, y0: y, x1: x, y1: y, add: e.shiftKey };
        if (!e.shiftKey) setSelection(new Set());
        return;
      }

      // Zona vacía: pintar el patrón activo (commit único al soltar).
      if (selection.size > 0) setSelection(new Set());
      const row = rowAtY(y);
      if (!row || !activePattern || patternId === undefined) return;
      const length = Math.max(0.25, activePattern.length);
      /*
       * El carril bajo el cursor, no siempre el 0: en una pista con tomas,
       * pintar encima de la toma 3 tiene que caer en SU carril (y el fantasma
       * dibujarse ahí). Antes el clip nacía en el 0 y el fantasma ocupaba toda
       * la fila, así que el resultado no era el que se veía.
       */
      const lanes = laneCount(row.track.id);
      const laneH = row.track.height / lanes;
      const localY = y - RULER_H + scrollY - row.top;
      const lane = lanes > 1
        ? Math.min(lanes - 1, Math.max(0, Math.floor(localY / laneH)))
        : 0;
      const first: Clip = {
        id: newId(),
        kind: 'pattern',
        playlistTrackId: row.track.id,
        start: quant(xToBeat(x), snapOf(e), false),
        length,
        muted: false,
        patternId,
        patternOffset: 0,
        ...(lane > 0 ? { lane } : null),
      };
      paintGhost.current = [first];
      drag.current = { mode: 'paint', trackId: row.track.id, length, patternId };
      draw();
    },
    [openClipMenu, clipAt, rowAtY, xToBeat, snapOf, doSeek, clearLoop, markerAt, sliceClip, activePattern, patternId, draw, laneCount, clipsByTrack, selection, selectedIds, startMove, fadeHandleAt, scrollY],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const d = drag.current;

      // Borrado en ráfaga: se recorre el tramo desde el último evento cada
      // pocos píxeles, o un movimiento rápido saltaría clips cortos.
      if (d?.mode === 'erase') {
        const steps = Math.max(1, Math.ceil(Math.hypot(x - d.x, y - d.y) / 4));
        let grew = false;
        for (let i = 1; i <= steps; i++) {
          const px = d.x + ((x - d.x) * i) / steps;
          const py = d.y + ((y - d.y) * i) / steps;
          const h = py >= RULER_H ? clipAt(px, py) : null;
          if (h && !d.ids.has(h.clip.id)) {
            d.ids.add(h.clip.id);
            grew = true;
          }
        }
        d.x = x;
        d.y = y;
        if (grew) draw();
        return;
      }

      // Presencia: dónde está nuestro cursor (throttled; no-op sin sesión).
      reportActivity('Playlist', { beat: xToBeat(x) });

      // Fila bajo el ratón: es donde pega Ctrl+V (si el ratón nunca ha entrado,
      // se pega en la fila de la que se copió).
      const hoverRow = y >= RULER_H ? rowAtY(y) : null;
      if (hoverRow) pasteRow.current = trackIndexOf.get(hoverRow.track.id) ?? null;

      if (!d) {
        // Cursor contextual: regla, fundido, mover, redimensionar o pintar.
        const hit = y >= RULER_H ? clipAt(x, y) : null;
        const fade = y >= RULER_H && fadeHandleAt(x, y) !== null;
        setClipHover(hit && hit.clip.length * zoom > 40 ? hit.clip.id : null);
        canvas.style.cursor =
          y < RULER_H
            ? 'pointer'
            : fade
              ? 'col-resize'
              : hit
                ? hit.edge
                  ? 'ew-resize'
                  : 'move'
                : 'crosshair';
        return;
      }
      setClipHover(null);

      switch (d.mode) {
        case 'seek': {
          doSeek(quant(xToBeat(x), snapOf(e), true));
          break;
        }
        case 'loop': {
          // Un temblor de 1 px no define una región: hace falta mover 3 px.
          if (!d.moved && Math.abs(x - d.x0) < 3) break;
          d.moved = true;
          const beat = quant(xToBeat(x), snapOf(e), true);
          const start = Math.min(d.anchor, beat);
          const end = Math.max(start + (snapOf(e) ?? 0.25), Math.max(d.anchor, beat));
          setLoopRegion({ start, end });
          engine.setLoop(start, end, true);
          break;
        }
        case 'ctrlpick': {
          // Se movió lo bastante: era un duplicado. La copia (o las copias,
          // si había selección) nacen aquí y el resto del gesto las arrastra.
          if (Math.abs(x - d.x) < CTRL_DRAG_PX && Math.abs(y - d.y) < CTRL_DRAG_PX) break;
          const source = selection.has(d.clipId) && selectedIds.length > 1
            ? selectedIds
            : [d.clipId];
          const copies = source
            .map((id) => project.clips[id])
            .filter((c): c is Clip => c !== undefined)
            .map((c) => ({ ...c, id: newId(), points: c.points?.map((p) => ({ ...p })) }));
          if (copies.length === 0) {
            drag.current = null;
            break;
          }
          const twin = copies[source.indexOf(d.clipId)] ?? copies[0]!;
          store.dispatch(
            { type: 'addClips', clips: copies },
            { label: tr(`Duplicar ${copies.length} clip(s)`, `Duplicate ${copies.length} clip(s)`) },
          );
          setSelection(new Set(copies.map((c) => c.id)));
          // Sin pasar por startMove: `project` de este render aún no conoce
          // las copias recién despachadas y las buscaría en vano.
          drag.current = {
            mode: 'move',
            clipId: twin.id,
            grabOffset: d.x / zoom + scrollX - twin.start,
            orig: new Map(
              copies.map((c) => [
                c.id,
                { start: c.start, trackIndex: trackIndexOf.get(c.playlistTrackId) ?? 0 },
              ]),
            ),
          };
          break;
        }
        case 'marquee': {
          d.x1 = x;
          d.y1 = y;
          draw();
          break;
        }
        case 'fade': {
          const clip = project.clips[d.clipId];
          if (!clip) return;
          // Alt manda igual que en todo lo demás: sin snap el fundido es libre.
          const snap = snapOf(e);
          const raw =
            d.which === 'in'
              ? xToBeat(x) - clip.start
              : clip.start + clip.length - xToBeat(x);
          const step = snap ?? 0;
          const value = Math.min(
            clip.length,
            Math.max(0, step > 0 ? Math.round(raw / step) * step : raw),
          );
          const current = (d.which === 'in' ? clip.fadeIn : clip.fadeOut) ?? 0;
          if (Math.abs(value - current) > 1e-6) {
            store.dispatch(
              {
                type: 'patchClips',
                patches: [{ id: clip.id, [d.which === 'in' ? 'fadeIn' : 'fadeOut']: value }],
              },
              {
                label: d.which === 'in' ? tr('Fundido de entrada', 'Fade in') : tr('Fundido de salida', 'Fade out'),
                mergeKey: `pl:fade:${d.which}:${clip.id}`,
              },
            );
          }
          break;
        }
        case 'move': {
          const origAnchor = d.orig.get(d.clipId);
          if (!origAnchor) return;
          // Todo se calcula como DESPLAZAMIENTO contra la foto del principio:
          // el clip agarrado se pega a la rejilla y los demás conservan su
          // distancia a él (si no, un grupo con distintos offsets se apelmaza
          // sobre la rejilla en cuanto lo mueves un pelo).
          const dBeat = quant(xToBeat(x) - d.grabOffset, snapOf(e), true) - origAnchor.start;
          const row = rowAtY(y);
          const dTrack =
            (row ? trackIndexOf.get(row.track.id) ?? origAnchor.trackIndex : origAnchor.trackIndex) -
            origAnchor.trackIndex;

          // Clamp de GRUPO (selection.ts): el que primero toparía manda por
          // todos.
          const delta = clampGroupMove(
            d.orig.values(),
            { beats: dBeat, tracks: dTrack },
            tracks.length,
          );

          const patches: { id: Id; start: number; playlistTrackId: Id; lane?: number }[] = [];
          for (const [id, a] of d.orig) {
            const clip = project.clips[id];
            if (!clip) continue;
            const start = a.start + delta.beats;
            const trackId = tracks[a.trackIndex + delta.tracks]?.id ?? clip.playlistTrackId;
            const moved = start !== clip.start || trackId !== clip.playlistTrackId;
            if (!moved) continue;
            /*
             * `lane` es el carril de toma DENTRO de su pista de origen: al
             * cambiar de pista no puede viajar. Una toma del carril 2 movida a
             * una pista normal convertía esa pista en tres carriles y encogía
             * todos sus clips. En la pista nueva entra en el primer carril
             * libre que no pise una toma; en la misma pista conserva el suyo.
             */
            let lane: number | undefined;
            if (clip.kind === 'audio' && trackId !== clip.playlistTrackId) {
              const occupied = (clipsByTrack.get(trackId) ?? []).filter(
                (c) =>
                  c.kind === 'audio' &&
                  c.id !== clip.id &&
                  c.start < start + clip.length &&
                  c.start + c.length > start,
              );
              lane = occupied.length
                ? Math.max(...occupied.map((c) => c.lane ?? 0)) + 1
                : 0;
            }
            patches.push({
              id,
              start,
              playlistTrackId: trackId,
              ...(lane === undefined ? null : { lane }),
            });
          }
          if (patches.length > 0) {
            store.dispatch(
              { type: 'patchClips', patches },
              {
                label: d.orig.size > 1 ? tr(`Mover ${d.orig.size} clips`, `Move ${d.orig.size} clips`) : tr('Mover clip', 'Move clip'),
                mergeKey: `pl:move:${d.clipId}`,
              },
            );
          }
          break;
        }
        case 'resize': {
          const clip = project.clips[d.clipId];
          if (!clip) return;
          const beat = quant(xToBeat(x), snapOf(e), true);
          if (d.edge === 'start') {
            if (clip.kind !== 'audio') return;
            const sample = clip.sampleId ? project.samples[clip.sampleId] : undefined;
            const patch = trimAudioStartAtBeat(clip, beat, {
              offset: clip.audioOffset ?? 0,
              sampleDuration: sample?.duration ?? 0,
              sourceLength: clip.audioSourceLength,
              stretch: clip.audioStretch === true,
              tempoMap: projectTempoMap(Object.values(project.markers), project.tempo),
              fallbackTempo: project.tempo,
            });
            if (!patch) return;
            store.dispatch(
              { type: 'patchClips', patches: [{ id: clip.id, ...patch }] },
              { label: tr('Recortar inicio del audio', 'Trim audio start'), mergeKey: `pl:trim-start:${clip.id}` },
            );
            break;
          }
          const length = Math.max(snapOf(e) ?? 0.25, beat - clip.start);
          if (length !== clip.length) {
            store.dispatch(
              { type: 'patchClips', patches: [{ id: clip.id, length }] },
              { label: tr('Redimensionar clip', 'Resize clip'), mergeKey: `pl:resize:${clip.id}` },
            );
          }
          break;
        }
        case 'paint': {
          // Pintado en serie: clips contiguos hacia donde avance el puntero,
          // saltando los huecos ya ocupados por otros clips.
          const g = paintGhost.current;
          if (!g || g.length === 0) return;
          const beat = xToBeat(x);
          let minStart = Infinity;
          let maxEnd = -Infinity;
          for (const c of g) {
            if (c.start < minStart) minStart = c.start;
            if (c.start + c.length > maxEnd) maxEnd = c.start + c.length;
          }
          let changed = false;
          // `lane: undefined` en el primer clip significa carril 0 (se omite al
          // construirlo); pasarlo como undefined a `freeAt` desactivaba la
          // comprobación por carril y el pintado se paraba con el 0 libre.
          const lane = g[0]?.lane ?? 0;
          for (let i = 0; i < 128 && beat > maxEnd; i++) {
            if (freeAt(d.trackId, maxEnd, d.length, lane)) {
              g.push({
                id: newId(),
                kind: 'pattern',
                playlistTrackId: d.trackId,
                start: maxEnd,
                length: d.length,
                muted: false,
                patternId: d.patternId,
                patternOffset: 0,
                ...(lane === 0 ? null : { lane }),
              });
              changed = true;
            }
            maxEnd += d.length;
          }
          for (let i = 0; i < 128 && beat < minStart && minStart - d.length >= 0; i++) {
            minStart -= d.length;
            if (freeAt(d.trackId, minStart, d.length, lane)) {
              g.push({
                id: newId(),
                kind: 'pattern',
                playlistTrackId: d.trackId,
                start: minStart,
                length: d.length,
                muted: false,
                patternId: d.patternId,
                patternOffset: 0,
                ...(lane === 0 ? null : { lane }),
              });
              changed = true;
            }
          }
          if (changed) draw();
          break;
        }
      }
    },
    [clipAt, rowAtY, xToBeat, snapOf, doSeek, freeAt, project, draw, selection, selectedIds, trackIndexOf, tracks, clipsByTrack, zoom, scrollX, fadeHandleAt, setLoopRegion],
  );

  // Doble clic: en la regla crea/renombra marcadores; en un clip lo abre en su
  // editor.
  const onDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (y < RULER_H) {
        const m = markerAt(x);
        if (m) {
          setMarkerEdit({ id: m.id, name: m.name });
        } else {
          const count = Object.keys(project.markers).length;
          store.dispatch(
            {
              type: 'addMarker',
              marker: {
                id: newId(),
                time: quant(xToBeat(x), snapOf(e), true),
                name: tr(`Sección ${count + 1}`, `Section ${count + 1}`),
                color: pickColor(count),
              },
            },
            { label: tr('Añadir marcador', 'Add marker') },
          );
        }
        return;
      }
      // Doble clic en un tirador de fundido: fuera el fundido.
      const fade = fadeHandleAt(x, y);
      if (fade) {
        const key = fade.which === 'in' ? 'fadeIn' : 'fadeOut';
        if ((fade.clip[key] ?? 0) > 0) {
          store.dispatch(
            { type: 'patchClips', patches: [{ id: fade.clip.id, [key]: 0 }] },
            { label: tr('Quitar fundido', 'Remove fade') },
          );
        }
        return;
      }
      const hit = clipAt(x, y);
      if (hit?.clip.kind === 'automation') {
        useUiStore.setState({ automationClipId: hit.clip.id });
        useUiStore.getState().openWindow('automation');
      } else if (hit?.clip.kind === 'audio') {
        useUiStore.setState({ audioClipId: hit.clip.id });
        useUiStore.getState().openWindow('audioEditor');
      } else if (hit?.clip.patternId && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        // Las dos pulsaciones tienen que haber caído en ESTE clip: en vacío, la
        // primera lo pinta, y pintar no abre nada.
        if (pressed.current.some((id) => id !== hit.clip.id)) return;
        const ui = useUiStore.getState();
        const { window: editor, channelId } = editorForPattern(project, hit.clip.patternId, ui.pianoRollChannelId, e.altKey);
        setActivePattern(hit.clip.patternId);
        if (channelId) useUiStore.setState({ pianoRollChannelId: channelId });
        ui.openWindow(editor);
      }
    },
    [clipAt, markerAt, xToBeat, snapOf, project, fadeHandleAt],
  );

  const onPointerUp = useCallback(() => {
    // Cierra el gesto abierto en pointerdown (idempotente: el
    // lostpointercapture que sigue a un pointerup no hace nada).
    store.endGesture();
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.mode === 'erase') {
      const ids = [...d.ids].filter((id) => store.project.clips[id] !== undefined);
      if (ids.length > 0) {
        const only = ids.length === 1 ? store.project.clips[ids[0]!] : undefined;
        const label = only
          ? tr(`Borrar clip "${clipLabel(only, store.project)}"`, `Delete clip "${clipLabel(only, store.project)}"`)
          : tr(`Borrar ${ids.length} clips`, `Delete ${ids.length} clips`);
        removeClips(ids, label);
        setSelection((sel) => {
          if (!ids.some((id) => sel.has(id))) return sel;
          const next = new Set(sel);
          for (const id of ids) next.delete(id);
          return next;
        });
      } else {
        draw();
      }
    } else if (d.mode === 'paint') {
      const g = paintGhost.current;
      paintGhost.current = null;
      if (g && g.length > 0) {
        const name = project.patterns[d.patternId]?.name ?? tr('patrón', 'pattern');
        store.dispatch(
          { type: 'addClips', clips: g },
          { label: tr(`Colocar ${g.length} clip(s) de "${name}"`, `Place ${g.length} clip(s) of "${name}"`) },
        );
      } else {
        draw();
      }
    } else if (d.mode === 'loop' && !d.moved) {
      // Clic suelto sin arrastrar: la regla entera hace seek. Para quitar el
      // loop sigue estando el clic derecho, que no compite con el playhead.
      doSeek(d.anchor);
    } else if (d.mode === 'ctrlpick') {
      // Ctrl+clic sin arrastre: dentro o fuera de la selección.
      setSelection((prev) => {
        const next = new Set(prev);
        if (next.has(d.clipId)) next.delete(d.clipId);
        else next.add(d.clipId);
        return next;
      });
    } else if (d.mode === 'marquee') {
      const b0 = xToBeat(Math.min(d.x0, d.x1));
      const b1 = xToBeat(Math.max(d.x0, d.x1));
      // La banda vertical se compara en coordenadas de la rejilla (sin regla,
      // con el scroll ya sumado), que es donde viven los `top` de las filas.
      const gy0 = Math.min(d.y0, d.y1) - RULER_H + scrollY;
      const gy1 = Math.max(d.y0, d.y1) - RULER_H + scrollY;
      const touched: SelectableClip[] = [];
      rows.forEach((r, i) => {
        const lanes = laneCount(r.track.id);
        for (const c of clipsByTrack.get(r.track.id) ?? []) {
          // La marquesina selecciona por CARRIL, no por fila: un rectángulo
          // sobre la toma 2 de tres no puede llevarse las otras dos. Antes se
          // comprobaba solo la fila entera y tres tomas apiladas caían todas.
          const band = laneBand(r.track.height, lanes, c.lane ?? 0);
          const top = r.top + band.top;
          if (top + band.height < gy0 || top > gy1) continue;
          touched.push({ id: c.id, start: c.start, length: c.length, trackIndex: i });
        }
      });
      const hits = clipsInMarquee(touched, {
        fromBeat: b0,
        toBeat: b1,
        fromTrack: 0,
        toTrack: rows.length,
      });
      setSelection((prev) => {
        const next = d.add ? new Set(prev) : new Set<Id>();
        for (const id of hits) next.add(id);
        return next;
      });
      draw();
    }
  }, [project, doSeek, draw, xToBeat, scrollY, rows, clipsByTrack, laneCount]);

  /**
   * Zoom y scroll de AHORA para la rueda: dos eventos en el mismo tick (la
   * rueda los agrupa, un trackpad manda decenas) partían del mismo zoom del
   * cierre y se perdía uno. El manejador escribe aquí en el acto y el render
   * lo vuelve a poner al día.
   */
  const wheelView = useRef({ zoom, scrollX });
  wheelView.current = { zoom, scrollX };

  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      // Zoom (Ctrl o pellizco) y desplazamiento en x/y escalados por la
      // magnitud del evento; `deltaX` del trackpad incluido (`canvas/wheel.ts`).
      const intent = wheelIntent(e);
      if (intent.kind === 'zoom') {
        const rect = canvasRef.current?.getBoundingClientRect();
        const x = rect ? e.clientX - rect.left : 0;
        const v = wheelView.current;
        const next = zoomAnchored(v.zoom, v.scrollX, x, intent.factor, MIN_ZOOM, MAX_ZOOM);
        wheelView.current = next;
        setZoom(next.zoom);
        setScrollX(next.scrollX);
        return;
      }
      if (intent.dxPx !== 0) {
        const v = wheelView.current;
        const nextX = Math.max(0, v.scrollX + intent.dxPx / v.zoom);
        wheelView.current = { ...v, scrollX: nextX };
        setScrollX(nextX);
      }
      if (intent.dyPx !== 0) {
        const viewH = (wrapRef.current?.clientHeight ?? 0) - RULER_H;
        const max = Math.max(0, scrollH - viewH);
        setScrollY((s) => Math.min(max, Math.max(0, s + intent.dyPx)));
      }
    },
    [scrollH],
  );

  /**
   * Lo que hace falta con el ratón fuera: Supr borrar, Alt+flechas correr y Esc
   * soltar. Las demás teclas, abajo.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        return;
      }
      if (selection.size === 0) return;
      // Supr/Esc son del editor ACTIVO, no de cualquiera con selección: con la
      // Playlist y el Piano Roll abiertos, un Supr borraba los clips Y las
      // notas a la vez (los dos listeners de window). El árbitro ya existe para
      // Ctrl+C/V; esto usa el mismo.
      if (activeEditTarget() !== 'playlist') return;
      if (e.code === 'Delete' && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        deleteSelection();
      } else if (e.altKey && !e.ctrlKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        e.preventDefault();
        nudgeSelection((e.code === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? NUDGE_FINE_MS : NUDGE_MS));
      } else if (e.code === 'Escape') {
        clearSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteSelection, clearSelection, nudgeSelection, selection]);

  /** La esquina de arriba a la izquierda de un clip, en px del lienzo, y su alto. */
  const clipSpot = (clip: Clip): { x: number; y: number; h: number } => {
    const row = rows.find((r) => r.track.id === clip.playlistTrackId);
    if (!row) return { x: 0, y: -100, h: 0 };
    const h = row.track.height / laneCount(row.track.id);
    return { x: beatToX(clip.start), y: RULER_H + row.top - scrollY + (clip.lane ?? 0) * h, h };
  };

  const act: Record<PlaylistKey, () => void> = {
    split: splitSelectionAtPlayhead,
    mute: toggleSelectionMuted,
    all: selectAll,
    duplicate: duplicateSelection,
    menu: () => {
      const clip = project.clips[selectedIds[0]!];
      const canvas = canvasRef.current;
      if (!clip || !canvas) return;
      const box = canvas.getBoundingClientRect();
      const at = clipSpot(clip);
      openClipMenu(clip.id, {
        x: box.left + Math.min(box.width - 20, Math.max(0, at.x)),
        y: box.top + Math.min(box.height - 20, Math.max(RULER_H, at.y + 18)),
        anchor: canvas,
      });
    },
  };
  const keys = useEditorKeys(
    rootRef,
    PLAYLIST_KEYS,
    (key, repeat) => {
      // Sin nada elegido, la S y la M son notas del piano del PC.
      if (activeEditTarget() !== 'playlist' || (key !== 'all' && selection.size === 0)) return false;
      if (!repeat || key === 'duplicate') act[key]();
      return true;
    },
    (key) => key === 'split',
  );

  // Acciones de la Playlist en la paleta cuando está delante (C-26): un
  // proveedor que lee este ref, con la selección y los manejadores de ahora.
  const paletteRef = useRef<() => PaletteCommand[]>(() => []);
  paletteRef.current = () =>
    playlistPaletteCommands(selectedIds.length, {
      split: splitSelectionAtPlayhead,
      duplicate: duplicateSelection,
      toggleMute: toggleSelectionMuted,
      unique: () => makeClipsUnique(selectedIds),
      remove: deleteSelection,
      selectAll,
      clearSelection,
    });
  useEffect(() => registerEditorPaletteProvider('playlist', () => paletteRef.current()), []);

  // ── Toolbar ───────────────────────────────────────────────────────────────

  const changeArrangement = (arrangementId: string) => {
    const name = project.arrangements[arrangementId]?.name ?? arrangementId;
    store.dispatch(
      { type: 'setActiveArrangement', arrangementId },
      { label: tr(`Cambiar a la versión del arreglo "${name}"`, `Switch to arrangement version "${name}"`) },
    );
  };

  const addTrack = () => {
    const track = createPlaylistTrack(project.activeArrangementId, tracks.length);
    store.dispatch(
      { type: 'addPlaylistTrack', track },
      { label: tr(`Añadir pista "${track.name}"`, `Add track "${track.name}"`) },
    );
  };

  /** Nueva versión del arreglo (con sus pistas base) y salto a ella, en un undo. */
  const addArrangement = () => {
    const n = project.arrangementOrder.length + 1;
    const arrangement = { id: newId(), name: tr(`Versión ${n}`, `Version ${n}`) };
    const label = tr(`Nueva versión del arreglo "${arrangement.name}"`, `New arrangement version "${arrangement.name}"`);
    const baseTracks = Array.from({ length: 6 }, (_, i) => createPlaylistTrack(arrangement.id, i));
    store.dispatch(
      {
        type: 'batch',
        label,
        commands: [
          { type: 'addArrangement', arrangement },
          ...baseTracks.map((track) => ({ type: 'addPlaylistTrack' as const, track })),
          { type: 'setActiveArrangement', arrangementId: arrangement.id },
        ],
      },
      { label },
    );
  };

  const [renamingArr, setRenamingArr] = useState(false);

  /**
   * Izquierda de la caja de edición del marcador, en px de .pl-canvas-wrap.
   * Se recalcula en cada render a partir del beat del marcador, así que la
   * caja va pegada a su bandera aunque se haga scroll o zoom con ella
   * abierta; y se limita al ancho útil porque el contenedor es
   * `overflow: hidden` y la recortaría sin avisar.
   */
  const markerEditX = (() => {
    const marker = markerEdit ? project.markers[markerEdit.id] : undefined;
    if (!marker) return 2;
    const room = Math.max(2, (wrapRef.current?.clientWidth ?? 0) - MARKER_EDIT_W - 4);
    return Math.min(room, Math.max(2, beatToX(marker.time) + 4));
  })();

  /** El primer clip de audio de la selección: el del botón «Clip <IconChevron className="glyph down" size={12} />». */
  const selectedAudio = selectedIds
    .map((id) => project.clips[id])
    .find((c): c is Clip => c !== undefined && c.kind === 'audio');

  /**
   * Menú del clip. Las entradas son datos (`clip-menu.ts`, `clip-actions.ts`); aquí
   * solo se conectan: elegir toma por el bus (un undo) y los flujos de afinar
   * y cuadrar sobre ESTE clip.
   */
  const menuClip = clipMenu ? project.clips[clipMenu.clipId] : undefined;
  let clipMenuView: ReactNode = null;
  if (clipMenu && menuClip) {
    const trackClips = clipsByTrack.get(menuClip.playlistTrackId) ?? [];
    const context = {
      clip: menuClip,
      lanes: takeLaneCount(trackClips),
      name: clipLabel(menuClip, project),
      keyLabel: project.key ? projectKeyLabel(project.key) : null,
      audioEditorName: windowName('audioEditor'),
      ...printedTakeContext(project, menuClip),
    };
    const audio = clipMenuItems(context, {
      useTake: () => {
        const patches = chooseTakePatches(trackClips, menuClip.id) ?? [];
        if (patches.length > 0) {
          store.dispatch(
            { type: 'patchClips', patches },
            { label: tr(`Usar la toma ${(menuClip.lane ?? 0) + 1}`, `Use take ${(menuClip.lane ?? 0) + 1}`) },
          );
        }
      },
      tuneToSong: () => openTuneToSong(menuClip.id),
      matchToProject: () => void matchClipToProject(menuClip.id),
      adoptTempo: () => void adoptTempoFromClip(menuClip.id),
      openEditor: () => {
        useUiStore.setState({ audioClipId: menuClip.id });
        useUiStore.getState().openWindow('audioEditor');
      },
      toggleMute: () =>
        store.dispatch(
          { type: 'patchClips', patches: [{ id: menuClip.id, muted: !menuClip.muted }] },
          { label: menuClip.muted ? tr('Activar clip', 'Unmute clip') : tr('Silenciar clip', 'Mute clip') },
        ),
      choosePrinted: (use) => store.dispatch({ type: 'usePrintedTake', clipId: menuClip.id, use }, { label: printedTakeLabel(use) }),
    });
    const ui = useUiStore.getState();
    const openIn = (other: boolean): MenuItem => {
      const { window: editor, channelId } = editorForPattern(project, menuClip.patternId!, ui.pianoRollChannelId, other);
      return {
        label: tr(`Abrir en el ${windowName(editor)}`, `Open in the ${windowName(editor)}`),
        action: () => {
          setActivePattern(menuClip.patternId!);
          if (channelId) useUiStore.setState({ pianoRollChannelId: channelId });
          ui.openWindow(editor);
        },
      };
    };
    const first: MenuItem[] =
      menuClip.kind === 'audio'
        ? audio
        : menuClip.kind === 'pattern' && menuClip.patternId
          ? [openIn(false), openIn(true)]
          : [{
              label: tr(`Abrir en ${windowName('automation')}`, `Open in ${windowName('automation')}`),
              action: () => {
                useUiStore.setState({ automationClipId: menuClip.id });
                ui.openWindow('automation');
              },
            }];
    const items = clipMenuRows(clipMenuFacts(project, menuClip, selectedIds, ui.positionBeats), first, {
      unique: () => makeClipsUnique(selectedIds),
      selectTwins: () => setSelection(new Set(sameClips(project, menuClip))),
      split: splitSelectionAtPlayhead,
      toggleMute: toggleSelectionMuted,
      color: () => setClipColorMenu({ x: clipMenu.x, y: clipMenu.y, anchor: clipMenu.anchor }),
      remove: deleteSelection,
    });
    clipMenuView = (
      <MenuPortal
        anchor={clipMenu.anchor}
        x={clipMenu.x}
        y={clipMenu.y}
        onClose={() => setClipMenu(null)}
        className="param-menu"
      >
        <div className="pl-clip-menu-title">{clipMenuTitle(context)}</div>
        {items.map((item, i) =>
          item.separator ? (
            <div key={`sep-${i}`} className="param-menu-sep" />
          ) : item.heading ? (
            <div key={item.label} className="param-menu-note" title={item.title}>{item.label}</div>
          ) : (
            <button
              key={item.label}
              className={`param-menu-item${item.danger ? ' danger' : ''}`}
              title={item.title}
              onClick={() => {
                setClipMenu(null);
                item.action?.();
              }}
            >
              {item.label}
            </button>
          ),
        )}
      </MenuPortal>
    );
  }

  const hoverClip = clipHover ? project.clips[clipHover] : undefined;
  const hoverAt = hoverClip ? clipSpot(hoverClip) : { x: 0, y: 0 };
  const barSide = dockSide(
    selectedIds.map((id) => clipSpot(project.clips[id]!)).map(({ y, h }) => ({ top: y, bottom: y + h })),
    RULER_H,
    viewSize.h,
  );

  return (
    <div
      className="playlist"
      ref={rootRef}
      style={{ '--pl-head-w': `${headW}px` } as React.CSSProperties}
      // Tocar la Playlist le da el turno de edición: a partir de aquí,
      // Ctrl+C/X/V y el menú Editar hablan de SUS clips, no de las notas.
      onPointerDown={() => claimEditFocus('playlist')}
      {...keys}
    >
      <div className="pl-toolbar">
        <label className="pl-field" title={tr('Versión del arreglo: cada una tiene sus propias pistas y clips (para probar otra estructura sin perder esta)', 'Arrangement version: each one has its own tracks and clips (to try another structure without losing this one)')}>
          {tr('Versión del arreglo', 'Arrangement version')}
          {renamingArr ? (
            <input
              className="pl-name-input"
              defaultValue={project.arrangements[project.activeArrangementId]?.name ?? ''}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                else if (e.key === 'Escape') setRenamingArr(false);
              }}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name && name !== project.arrangements[project.activeArrangementId]?.name) {
                  store.dispatch(
                    {
                      type: 'patchArrangement',
                      arrangementId: project.activeArrangementId,
                      patch: { name },
                    },
                    { label: tr('Renombrar la versión del arreglo', 'Rename arrangement version') },
                  );
                }
                setRenamingArr(false);
              }}
            />
          ) : (
            <PopupButton
              label={tr('Versión del arreglo', 'Arrangement version')}
              size="sm"
              classic=""
              value={project.activeArrangementId}
              options={project.arrangementOrder.map((id) => ({ value: id, label: localizedDefaultName(project.arrangements[id]?.name ?? id) }))}
              onChange={changeArrangement}
            />
          )}
        </label>
        <button className="pl-add pl-add--new" title={tr('Nueva versión del arreglo', 'New arrangement version')} aria-label={tr('Nueva versión del arreglo', 'New arrangement version')} onClick={addArrangement}>
          <IconPlus size={14} />
        </button>
        <button
          className="pl-add pl-add--rename"
          title={tr('Renombrar esta versión del arreglo', 'Rename this arrangement version')}
          aria-label={tr('Renombrar esta versión del arreglo', 'Rename this arrangement version')}
          onClick={() => setRenamingArr(true)}
        >
          <IconPencil size={13} />
        </button>
        <label
          className="pl-field"
          title={tr(
            'Rejilla al mover clips. «Libre» la quita. Para cuadrar una voz al milímetro: Alt al arrastrar ignora la rejilla, y con el clip seleccionado Alt+←/→ lo corre 10 ms (Alt+Shift+←/→, 1 ms).',
            'Grid for moving clips. “Free” turns it off. To line up a vocal precisely: Alt while dragging ignores the grid, and with the clip selected Alt+←/→ nudges it 10 ms (Alt+Shift+←/→, 1 ms).',
          )}
        >
          {tr('Rejilla', 'Grid')}
          <PopupButton
            label={tr('Rejilla', 'Grid')}
            size="sm"
            classic=""
            value={snapIdx}
            options={SNAPS.map((s, i) => ({ value: i, label: s.label }))}
            onChange={setSnapIdx}
          />
        </label>
        {activePattern && (
          <label className="pl-field pl-paints" title={tr('Patrón que pinta el clic izquierdo', 'Pattern painted by left-click')}>
            {tr('Pinta', 'Paints')}
            <span className="pl-dot" style={{ background: activePattern.color }} />
            <PopupButton
              label={tr('Patrón que pintas', 'Pattern you paint')}
              search={tr('Buscar patrón', 'Search patterns')}
              size="sm"
              classic=""
              value={activePattern.id}
              options={project.patternOrder.map((id) => ({ value: id, label: localizedDefaultName(project.patterns[id]?.name ?? id) }))}
              onChange={setActivePattern}
            />
          </label>
        )}
        <button className="pl-add pl-add--track" onClick={addTrack} title={tr('Añadir pista a esta versión del arreglo', 'Add a track to this arrangement version')}>
          {tr('+ Pista', '+ Track')}
        </button>

        {/* Selección: el botón está a la vista para no depender de saberse el
            atajo, y el chip dice cuántos clips llevas marcados. */}
        <div className="pl-sel-group">
          <button
            className="pl-add"
            onClick={selectAll}
            title={tr(
              'Seleccionar todos los clips de esta versión del arreglo (Ctrl+A) · Ctrl+clic marca uno a uno · Ctrl+arrastre en zona vacía dibuja un rectángulo',
              'Select all clips in this arrangement version (Ctrl+A) · Ctrl+click picks them one by one · Ctrl+drag on an empty area draws a rectangle',
            )}
          >
            {tr('Sel. todo', 'Select all')}
          </button>
          {!soft && selectedIds.length > 0 && (
            <>
              <span className="pl-chip pl-sel-chip" title={tr('Clips seleccionados', 'Selected clips')}>
                {selectedIds.length} sel.
              </span>
              <button
                className="pl-add"
                onClick={splitSelectionAtPlayhead}
                title={tr('Dividir la selección en el playhead (S) · Shift+clic corta justo donde pulses', 'Split the selection at the playhead (S) · Shift+click cuts right where you click')}
              >
                {tr('Dividir', 'Split')}
              </button>
              <button
                className="pl-add"
                onClick={duplicateSelection}
                title={tr('Duplicar la selección a continuación (Ctrl+B)', 'Duplicate the selection right after it (Ctrl+B)')}
              >
                {tr('Duplicar', 'Duplicate')}
              </button>
              <button
                className="pl-add"
                onClick={toggleSelectionMuted}
                title={tr('Silenciar o activar la selección (M)', 'Mute or unmute the selection (M)')}
              >
                Mute
              </button>
              <button
                className="pl-add"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setClipColorMenu({ x: r.left, y: r.bottom + 4, anchor: e.currentTarget });
                }}
                title={tr('Color de los clips seleccionados: paleta, cualquier color o el de su pista', 'Color of the selected clips: palette, any color or their track\'s')}
                aria-haspopup="dialog"
                aria-expanded={clipColorMenu !== null}
              >
                Color
              </button>
              {selectedAudio && (
                <button
                  className="pl-add"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    openClipMenu(selectedAudio.id, { x: r.left, y: r.bottom + 4, anchor: e.currentTarget });
                  }}
                  title={tr('Menú del clip de audio: usar esta toma, afinar al tema, cuadrar al proyecto (también con Shift+clic derecho sobre el clip)', 'Audio clip menu: use this take, tune to song, match to project (also with Shift+right-click on the clip)')}
                  aria-haspopup="menu"
                  aria-expanded={clipMenu !== null}
                >
                  Clip ▾
                </button>
              )}
              <button
                className="pl-add"
                onClick={deleteSelection}
                title={tr('Borrar la selección (Supr)', 'Delete the selection (Del)')}
              >
                {tr('Borrar', 'Delete')}
              </button>
              <button className="pl-add" onClick={clearSelection} title={tr('Soltar la selección (Esc)', 'Clear the selection (Esc)')}>
                <IconClose className="glyph" size={12} />
              </button>
            </>
          )}
        </div>
        {clipColorMenu && selectedIds.length > 0 && (
          <MenuPortal
            anchor={clipColorMenu.anchor}
            x={clipColorMenu.x}
            y={clipColorMenu.y}
            onClose={() => setClipColorMenu(null)}
            className="param-menu"
          >
            <div className="pl-take-title">
              {tr(
                `Color de ${selectedIds.length} clip${selectedIds.length === 1 ? '' : 's'}`,
                `Color of ${selectedIds.length} clip${selectedIds.length === 1 ? '' : 's'}`,
              )}
            </div>
            <ColorPicker
              current={selectionColor}
              onPick={(hex, source) => {
                setSelectionColor(hex);
                // El picker nativo y el campo hex tienen que dejar el menú
                // abierto (se está ajustando el color); un preset lo cierra.
                if (source === 'preset') setClipColorMenu(null);
              }}
            >
              <div className="param-menu-sep" />
              <button
                className="param-menu-item"
                onClick={() => {
                  setSelectionColor(undefined);
                  setClipColorMenu(null);
                }}
                title={tr('Quita el color propio: los clips vuelven a verse como su pista', 'Removes the clips\' own color: they look like their track again')}
              >
                {tr('Usar el color de la pista', 'Use the track color')}
              </button>
            </ColorPicker>
          </MenuPortal>
        )}
        {clipMenuView}
      </div>

      <SectionLane
        project={project}
        beatToX={beatToX}
        xToBeat={xToBeat}
        quantize={(beat, altKey) => quant(beat, altKey ? null : snapBeats, true)}
        barLen={barLen}
        onSelectSpan={(from, to) =>
          setSelection(
            new Set(clipsInSpan(project, project.activeArrangementId, from, to).map((c) => c.id)),
          )
        }
      />
      <div className="pl-main">
        <div className="pl-headers">
          <div className="pl-corner">{tr('Pistas', 'Tracks')}</div>
          <div className="pl-headers-scroll">
            <div className="pl-headers-inner" style={{ transform: `translateY(${-scrollY}px)` }}>
              {rows.map((r) => (
                <TrackHeader
                  key={r.track.id}
                  track={r.track}
                  arm={armState(r.track.id, takePlan, inputRoutes)}
                  onArm={armTrack}
                />
              ))}
              {soft && (
                <button type="button" className="pl-add-row" style={{ height: ADD_ROW_H }} onClick={addTrack}>
                  <span aria-hidden="true">+</span>
                  {tr('Añadir pista', 'Add track')}
                </button>
              )}
            </div>
          </div>
          <div
            className="pl-headers-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label={tr('Ancho de las cabeceras de pista', 'Track header width')}
            aria-valuemin={PLAYLIST_HEADER_W.min}
            aria-valuemax={PLAYLIST_HEADER_W.max}
            aria-valuenow={headW}
            tabIndex={0}
            title={tr(
              'Arrastra para ensanchar los nombres de pista · doble clic: ancho de fábrica',
              'Drag to widen the track names · double-click: default width',
            )}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              capturePointer(e.currentTarget, e.pointerId);
              headDrag.current = { x: e.clientX, w: headW };
            }}
            onPointerMove={(e) => {
              const d = headDrag.current;
              if (d) applyHeadW(d.w + (e.clientX - d.x));
            }}
            onPointerUp={() => {
              headDrag.current = null;
            }}
            onPointerCancel={() => {
              headDrag.current = null;
            }}
            onLostPointerCapture={() => {
              headDrag.current = null;
            }}
            onDoubleClick={() => applyHeadW(PLAYLIST_HEADER_W.def)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                e.stopPropagation();
                applyHeadW(headW + (e.key === 'ArrowLeft' ? -10 : 10));
              }
            }}
          />
        </div>
        <div className="pl-canvas-wrap" ref={wrapRef}>
          {markerEdit && (
            <div
              className="pl-marker-edit popup"
              style={{ left: markerEditX, top: 2 }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                className="pl-marker-name"
                autoFocus
                value={markerEdit.name}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setMarkerEdit({ ...markerEdit, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  else if (e.key === 'Escape') setMarkerEdit(null);
                }}
                onBlur={() => {
                  const name = markerEdit.name.trim();
                  if (name && name !== project.markers[markerEdit.id]?.name) {
                    store.dispatch(
                      { type: 'patchMarker', markerId: markerEdit.id, patch: { name } },
                      { label: tr('Renombrar marcador', 'Rename marker') },
                    );
                  }
                }}
              />
              {/* Un marcador puede cambiar el tempo y el compás a partir de
                  aquí: el motor sigue el mapa y la regla dibuja los compases
                  con su medida real. Vacío = sigue lo que venía. */}
              <label className="pl-marker-field">
                BPM
                <input
                  type="number"
                  min={20}
                  max={999}
                  step={0.5}
                  placeholder="—"
                  value={project.markers[markerEdit.id]?.tempo ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    const tempo = raw === '' ? undefined : Math.min(999, Math.max(20, Number(raw)));
                    if (raw !== '' && !Number.isFinite(tempo)) return;
                    store.dispatch(
                      { type: 'patchMarker', markerId: markerEdit.id, patch: { tempo } },
                      { label: tr('Tempo del marcador', 'Marker tempo'), mergeKey: `mk:tempo:${markerEdit.id}` },
                    );
                  }}
                />
              </label>
              <label className="pl-marker-field">
                {tr('Compás', 'Time sig.')}
                <input
                  type="number"
                  min={1}
                  max={16}
                  step={1}
                  placeholder="—"
                  value={project.markers[markerEdit.id]?.timeSigNum ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    const num = raw === '' ? undefined : Math.min(16, Math.max(1, Math.round(Number(raw))));
                    if (raw !== '' && !Number.isFinite(num)) return;
                    store.dispatch(
                      { type: 'patchMarker', markerId: markerEdit.id, patch: { timeSigNum: num } },
                      { label: tr('Compás del marcador', 'Marker time signature'), mergeKey: `mk:sig:${markerEdit.id}` },
                    );
                  }}
                />
              </label>
              <button
                className="pl-marker-close"
                title={tr('Cerrar', 'Close')}
                onClick={() => setMarkerEdit(null)}
              >
                <IconClose className="glyph" size={12} />
              </button>
            </div>
          )}
          <canvas
            ref={canvasRef}
            className="pl-canvas"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(SOUND_MIME) || hasSystemFiles(e.dataTransfer)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
              }
            }}
            onDrop={(e) => {
              // Del Explorador del sistema. TODO lo que depende del evento se
              // lee aquí arriba, antes del primer await: el reparto del
              // arrastre (`dataTransfer` se vacía) y el sitio donde se soltó
              // (`currentTarget` se queda en null en cuanto se cede el turno).
              if (hasSystemFiles(e.dataTransfer)) {
                e.preventDefault();
                const rect = e.currentTarget.getBoundingClientRect();
                const row = rowAtY(e.clientY - rect.top);
                const beat = quant(xToBeat(e.clientX - rect.left), snapBeats, false);
                const triage = triageDrop(e.dataTransfer);
                if (!row) return;
                if (triage.accepted.length > 0) {
                  notifyBanner(tr(`Importando ${triage.accepted.length} archivo(s)…`, `Importing ${triage.accepted.length} file(s)…`));
                }
                void runSoundLoadAction(async (check) => {
                  const { entries, avisos } = await importTriaged(triage);
                  check();
                  if (entries.length > 0) await addAudioClips(entries, row.track.id, beat);
                  check();
                  const hecho = entries.length > 0 ? tr(`${entries.length} clip(s) colocados`, `${entries.length} clip(s) placed`) : '';
                  const dicho = [hecho, ...avisos].filter(Boolean).join(' · ');
                  if (dicho) notifyBanner(dicho);
                }, notifyBanner);
                return;
              }
              // Soltar sonidos del browser: clips de audio en la pista/beat del
              // cursor, uno detrás de otro si vienen varios.
              const entries = getDragEntries(e.dataTransfer);
              if (entries.length === 0) return;
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const row = rowAtY(e.clientY - rect.top);
              if (!row) return;
              void runSoundLoadAction(() => addAudioClips(
                entries,
                row.track.id,
                quant(xToBeat(e.clientX - rect.left), snapBeats, false),
              ), notifyBanner);
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            // Gesto cortado sin `pointerup` (captura perdida): se cierra igual,
            // o el arrastre sigue vivo y el fantasma pegado al cursor.
            onPointerCancel={onPointerUp}
            onLostPointerCapture={onPointerUp}
            onDoubleClick={onDoubleClick}
            onWheel={onWheel}
            onContextMenu={(e) => e.preventDefault()}
            onPointerLeave={(e) => {
              if (!(e.relatedTarget as Element | null)?.closest?.('.pl-clip-dot')) setClipHover(null);
            }}
          />
          {/* Capa del cursor de reproducción: encima de la rejilla, sin
              eventos (los clics, la rueda y el soltar siguen yendo al lienzo
              de abajo). Ver `playhead-layer.ts`. */}
          <canvas ref={overlayRef} className="pl-canvas-overlay" aria-hidden="true" />
          {hoverClip && (
            <button
              type="button"
              className="pl-clip-dot"
              style={{ left: Math.max(0, hoverAt.x) + 3, top: hoverAt.y + 4 }}
              aria-label={tr(`Menú de «${clipLabel(hoverClip, project)}»`, `“${clipLabel(hoverClip, project)}” menu`)}
              aria-haspopup="menu"
              title={tr('Menú del clip (también con la tecla de menú)', 'Clip menu (the menu key works too)')}
              onPointerLeave={() => setClipHover(null)}
              onContextMenu={(e) => e.preventDefault()}
              onClick={(e) => {
                claimEditFocus('playlist');
                const r = e.currentTarget.getBoundingClientRect();
                openClipMenu(hoverClip.id, { x: r.left, y: r.bottom + 4, anchor: e.currentTarget.parentElement! });
              }}
            >
              <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" /></svg>
            </button>
          )}
          {soft && selectedIds.length > 0 && recPhase === 'idle' && (
            <SelectionBar
              count={tr(`${selectedIds.length} clip${selectedIds.length === 1 ? '' : 's'}`, `${selectedIds.length} clip${selectedIds.length === 1 ? '' : 's'}`)}
              side={barSide}
              inset={barSide === 'top' ? RULER_H : 14}
              onClear={clearSelection}
            >
              <button type="button" onClick={splitSelectionAtPlayhead} title={tr('Dividir en el cursor de reproducción (S) · Shift+clic corta justo donde pulses', 'Split at the playhead (S) · Shift+click cuts right where you click')}>
                {tr('Dividir', 'Split')}
              </button>
              <button type="button" onClick={duplicateSelection} title={tr('Duplicar a continuación (Ctrl+B)', 'Duplicate right after (Ctrl+B)')}>
                {tr('Duplicar', 'Duplicate')}
              </button>
              <button type="button" onClick={toggleSelectionMuted} aria-pressed={project.clips[selectedIds[0]!]?.muted ?? false} title={tr('Silenciar o activar (M)', 'Mute or unmute (M)')}>
                {tr('Silenciar', 'Mute')}
              </button>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={clipColorMenu !== null}
                title={tr('Paleta, cualquier color o el de su pista', 'Palette, any color or their track’s')}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setClipColorMenu({ x: r.left, y: r.bottom + 4, anchor: e.currentTarget });
                }}
              >
                Color
              </button>
              <button type="button" className="is-danger" onClick={deleteSelection} title={tr('Borrar (Supr)', 'Delete (Del)')}>
                {tr('Borrar', 'Delete')}
              </button>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={clipMenu !== null}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  openClipMenu((selectedAudio ?? project.clips[selectedIds[0]!]!).id, { x: r.left, y: r.bottom + 4, anchor: e.currentTarget });
                }}
              >
                {tr('Más', 'More')}
              </button>
            </SelectionBar>
          )}
          <TakeButtons phase={recPhase} />
          {rows.length === 0 && (
            <div className="pl-empty">{tr('Sin pistas — añade una con “+ Pista”.', 'No tracks — add one with “+ Track”.')}</div>
          )}
          {rows.length > 0 && songEnd === 0 && recPhase === 'idle' && (
            <div className="pl-empty pl-empty--hint">
              <EmptyState
                icon={<IconPlaylist size={32} />}
                title={tr('Elige un patrón y píntalo aquí', 'Pick a pattern and paint it here')}
                actions={<Button onClick={() => void importAudioToPlaylist()}>{tr('Importar audio…', 'Import audio…')}</Button>}
              >
                {tr('También puedes soltar aquí tu beat o cualquier audio, o grabar encima con Alt+R.', 'You can also drop your beat or any audio here, or record over it with Alt+R.')}
              </EmptyState>
            </div>
          )}
          <PlaylistScrollbar
            orientation="v"
            label={tr('Desplazar las pistas', 'Scroll the tracks')}
            viewport={Math.max(0, viewSize.h - RULER_H)}
            content={scrollH}
            scroll={scrollY}
            onScroll={setScrollY}
          />
          <PlaylistScrollbar
            orientation="h"
            label={tr('Desplazar en el tiempo', 'Scroll in time')}
            viewport={zoom > 0 ? viewSize.w / zoom : 0}
            content={playlistContentBeats(songEnd, scrollX, zoom > 0 ? viewSize.w / zoom : 0, barLen)}
            scroll={scrollX}
            onScroll={(beats) => setScrollX(Math.max(0, beats))}
          />
        </div>
      </div>
    </div>
  );
}

// ── Cabecera de pista ────────────────────────────────────────────────────────

/** De dónde salió el color elegido: un preset (se cierra el menú) o el picker/hex. */
type ColorPickSource = 'preset' | 'custom';

/**
 * Cuerpo del selector de color: grilla de presets + cualquier color + hex.
 *
 * Lo comparten el swatch de la cabecera de pista y el botón «Color» de la
 * selección de clips. El menú NO se cierra desde aquí —cada dueño decide,
 * porque el picker nativo necesita seguir abierto mientras se arrastra— y el
 * `mergeKey` del dispatch vive en cada dueño, no en este componente.
 *
 * El campo hex aplica en vivo SOLO cuando ya es válido (`#abc` cuenta): así el
 * lienzo va enseñando el color sin esperar a Enter, y escribir `#a` no
 * despacha un color a medias que el canvas descartaría. Enter vuelve a aplicar
 * el valor completo y el borde se marca en `--danger` cuando no vale.
 */
function ColorPicker({
  current,
  onPick,
  factory,
  factoryLabel,
  children,
}: {
  /** Color actual (el del clip/pista), si lo hay. */
  current?: string;
  onPick: (hex: string, source: ColorPickSource) => void;
  /** Color de fábrica opcional: pinta la fila «Volver al…». */
  factory?: string;
  factoryLabel?: string;
  /** Filas extra al final (p. ej. «Usar el color de la pista»). */
  children?: ReactNode;
}) {
  const active = normalizeHexColor(current);
  const [draft, setDraft] = useState(current ?? '');
  const draftValid = normalizeHexColor(draft);
  // `<input type="color">` no acepta `var()` ni un color inválido: si el
  // proyecto trae un nombre CSS viejo, el picker abre en el primer preset.
  const pickerValue = active ?? TRACK_COLOR_PRESETS[0]!.value;

  const apply = (hex: string, source: ColorPickSource) => {
    const normalized = normalizeHexColor(hex);
    if (!normalized) return;
    setDraft(normalized);
    onPick(normalized, source);
  };

  return (
    <>
      <div className="pl-color-grid" role="group" aria-label={tr('Colores de fábrica', 'Factory colors')}>
        {TRACK_COLOR_PRESETS.map((preset) => {
          const selected = active !== null && active === normalizeHexColor(preset.value);
          return (
            <button
              key={preset.value}
              type="button"
              className={`pl-color-dot${selected ? ' on' : ''}`}
              style={{ background: preset.value, color: readableInk(preset.value) }}
              title={preset.name}
              aria-label={`Color ${preset.name}`}
              aria-pressed={selected}
              onClick={() => apply(preset.value, 'preset')}
            >
              {selected ? '✓' : ''}
            </button>
          );
        })}
      </div>
      <div className="pl-color-custom">
        <span>{tr('Color personalizado', 'Custom color')}</span>
        <input
          type="color"
          value={pickerValue}
          aria-label={tr('Elegir cualquier color', 'Pick any color')}
          title={tr('Cualquier color (abre el selector del sistema)', 'Any color (opens the system picker)')}
          onChange={(e) => apply(e.target.value, 'custom')}
        />
        <input
          className="pl-color-hex"
          value={draft}
          placeholder="#rrggbb"
          spellCheck={false}
          autoComplete="off"
          aria-label={tr('Color en hexadecimal', 'Hex color')}
          aria-invalid={draft.trim() !== '' && draftValid === null}
          onChange={(e) => {
            setDraft(e.target.value);
            const normalized = normalizeHexColor(e.target.value);
            if (normalized) onPick(normalized, 'custom');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (draftValid) apply(draftValid, 'custom');
            }
          }}
        />
      </div>
      {draft.trim() !== '' && draftValid === null && (
        <div className="pl-color-warn" role="status">
          {tr('Hex no válido: usa 3, 4, 6 u 8 dígitos (0–9, A–F)', 'Invalid hex: use 3, 4, 6 or 8 digits (0–9, A–F)')}
        </div>
      )}
      {factory !== undefined && factoryLabel !== undefined && (
        <>
          <div className="param-menu-sep" />
          <button className="param-menu-item" onClick={() => apply(factory, 'custom')}>
            {factoryLabel}
          </button>
        </>
      )}
      {children}
    </>
  );
}

interface TrackHeaderProps {
  track: PlaylistTrack;
  /** Punto de armado: ¿cae aquí la próxima toma? (ver `take-marker.ts`). */
  arm: ArmState;
  onArm: (trackId: Id) => void;
}

/** Tooltip del punto de armado. */
const ARM_TITLES: Record<ArmState, string> = {
  destino: tr('La próxima toma cae en esta pista (Alt+R o ● para grabar)', 'The next take lands on this track (Alt+R or ● to record)'),
  armada: tr('Tiene una entrada armada · clic: que la próxima toma caiga aquí', 'Has an armed input · click: make the next take land here'),
  libre: tr('Clic: que la próxima toma caiga en esta pista', 'Click: make the next take land on this track'),
};

/** Con memo: mover una nota repinta los clips, y no las cabeceras. Lo suyo lo escucha ella. */
const TrackHeader = memo(function TrackHeader({ track, arm, onArm }: TrackHeaderProps) {
  const [editing, setEditing] = useState(false);
  // El ancla dice en qué documento se pinta el menú (ventana desacoplada).
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  /** Paleta de color de la pista, abierta desde el swatch o desde "Más colores…". */
  const [colorMenu, setColorMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  const cancelName = useRef(false);
  /** Arrastre de la altura: alto y cursor al empezar. */
  const resize = useRef<{ y: number; height: number } | null>(null);
  const busy = useBounceStore((s) => s.busy !== null);
  const project = useProjectParts('Cabecera de pista', ['structure', 'tracks', 'clips', 'samples', 'mixer:shape']);
  const soft = useUiStyle() === 'soft';

  const toggleMute = () => {
    store.dispatch(
      { type: 'patchPlaylistTrack', trackId: track.id, patch: { muted: !track.muted } },
      { label: track.muted ? tr(`Activar pista "${track.name}"`, `Unmute track "${track.name}"`) : tr(`Silenciar pista "${track.name}"`, `Mute track "${track.name}"`) },
    );
  };
  const solo = isTrackSolo(project, track.id);
  const toggleSolo = () => {
    const commands = toggleTrackSolo(project, track.id);
    const label = solo ? tr(`Quitar el solo de «${track.name}»`, `Unsolo “${track.name}”`) : tr(`Solo en «${track.name}»`, `Solo “${track.name}”`);
    if (commands.length > 0) store.dispatch({ type: 'batch', label, commands }, { label });
  };
  // Conectores: el LED (clic = silenciar) y la etiqueta de destino (clic =
  // abrir el Mixer). Arrastrar cualquiera de los dos saca el cable.
  const jackTrack = { id: track.id, name: track.name, color: track.color };
  const ledJack = useJack(jackTrack, toggleMute);
  const routeJack = useJack(jackTrack, () => useUiStore.getState().openWindow('mixer'));
  const routeIndex = Math.min(project.mixer.length - 1, Math.max(0, track.mixerTrack ?? 0));
  const routeName = mixerTargetLabel(routeIndex, project.mixer[routeIndex]?.name);

  const commitName = (raw: string) => {
    setEditing(false);
    if (cancelName.current) {
      cancelName.current = false;
      return;
    }
    const name = raw.trim();
    if (!name || name === track.name) return;
    store.dispatch(
      { type: 'patchPlaylistTrack', trackId: track.id, patch: { name } },
      { label: tr(`Renombrar pista a "${name}"`, `Rename track to "${name}"`) },
    );
  };

  // El picker nativo dispara change en ráfaga: mergeKey lo funde en un undo.
  const setColor = (color: string) => {
    store.dispatch(
      { type: 'patchPlaylistTrack', trackId: track.id, patch: { color } },
      { label: tr(`Color de pista "${track.name}"`, `Track color "${track.name}"`), mergeKey: `pl:color:${track.id}` },
    );
  };

  const clipCount = bounceableClipsOfTrack(track.id).length;
  const frozen = frozenClipOfTrack(track.id) !== undefined;
  const audioSamples = audioSamplesOfTrack(project, track.id);
  const untranscribed = audioSamples.filter((id) => !project.transcripts[id]).length;
  const isPrompterSource = project.prompterTrackId === track.id;

  // El Apuntador de letras lee de UNA pista: elegirla es un comando (viaja en el
  // .orbit y tiene undo), y abrir la ventana va con ello porque nadie elige
  // la pista del Apuntador de letras para no mirarlo.
  const readInPrompter = () => {
    if (!isPrompterSource) {
      store.dispatch({ type: 'setPrompterTrack', trackId: track.id }, { label: tr(`Apuntador de letras: «${track.name}»`, `Lyrics prompter: “${track.name}”`) });
    }
    useUiStore.getState().openWindow('prompter');
  };
  const trackClips = useMemo(
    () => Object.values(project.clips).filter((c) => c.playlistTrackId === track.id),
    [project, track.id],
  );
  const takes = useMemo(() => takeRows(trackClips), [trackClips]);
  const lanes = takes.reduce((max, row) => Math.max(max, row.number), 1);
  // Siempre que haya más de un carril, también en pistas bajas (compacta).
  const badge = takeBadgeText(lanes, track.height);
  const [takeMenu, setTakeMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  const [takeRename, setTakeRename] = useState<{ clipId: Id; value: string } | null>(null);
  const barLen = beatsInBar(project.timeSig);

  const activateTake = (clipId: Id) => {
    const patches = chooseTakePatches(trackClips, clipId) ?? [];
    if (patches.length > 0) {
      store.dispatch(
        { type: 'patchClips', patches },
        { label: tr(`Usar la toma ${(project.clips[clipId]?.lane ?? 0) + 1}`, `Use take ${(project.clips[clipId]?.lane ?? 0) + 1}`) },
      );
    }
    setTakeMenu(null);
  };

  /**
   * Renombrar una toma, EN LÍNEA.
   *
   * `window.prompt` no existe en Electron 43 (lanza «prompt() is not
   * supported»): el handler moría antes de despachar y el menú se quedaba
   * abierto sin renombrar nada. El nombre es del SAMPLE, así que renombrar una
   * pasada renombra todas las de esa grabación (el menú lo dice).
   */
  const beginRenameTake = (clip: Clip) => {
    const sample = clip.sampleId ? project.samples[clip.sampleId] : undefined;
    if (!sample) return;
    setTakeRename({ clipId: clip.id, value: sample.name });
  };

  const commitRenameTake = () => {
    const rename = takeRename;
    if (!rename) return;
    setTakeRename(null);
    const clip = project.clips[rename.clipId];
    const sample = clip?.sampleId ? project.samples[clip.sampleId] : undefined;
    if (!sample) return;
    const name = rename.value.trim();
    if (!name || name === sample.name) return;
    store.dispatch(
      { type: 'patchSample', sampleId: sample.id, patch: { name } },
      { label: tr(`Renombrar toma a "${name}"`, `Rename take to "${name}"`) },
    );
    setTakeMenu(null);
  };

  const removeTake = (clip: Clip) => {
    const remaining = trackClips.filter((item) => item.id !== clip.id);
    const beforeLanes = takeLaneCount(trackClips);
    // Después de compactar, no antes: {0,2} son 2 carriles, no 3.
    const afterLanes = takeLaneCountCompact(remaining);
    // Si la altura la puso el crecimiento automático (o el usuario la dejó
    // justo en lo que hacía falta), vuelve con las tomas que quedan; si la
    // agrandó a mano, se respeta. Sin esto borrar tomas deja una pista vacía
    // de 120 px para siempre.
    const autoHeight = beforeLanes * TAKE_LANE_MIN_H;
    const nextHeight =
      track.height <= autoHeight
        ? Math.max(TRACK_H_DEFAULT, afterLanes * TAKE_LANE_MIN_H)
        : track.height;
    const { commands, now } = removalOf([clip.id]);
    const lanePatches = compactTakeLanePatches(remaining);
    if (lanePatches.length > 0) commands.push({ type: 'patchClips', patches: lanePatches });
    if (nextHeight !== track.height) {
      commands.push({ type: 'patchPlaylistTrack', trackId: track.id, patch: { height: nextHeight } });
    }
    const removeLabel = tr(`Borrar toma ${(clip.lane ?? 0) + 1} de "${track.name}"`, `Delete take ${(clip.lane ?? 0) + 1} of "${track.name}"`);
    store.dispatch(
      { type: 'batch', label: removeLabel, commands },
      { label: removeLabel },
    );
    sayTake(now);
    setTakeMenu(null);
  };

  const fitHeight = () => {
    const height = heightForTakeLanes(track.height, lanes);
    if (height !== track.height) {
      store.dispatch(
        { type: 'patchPlaylistTrack', trackId: track.id, patch: { height } },
        { label: tr(`Altura de "${track.name}"`, `Height of "${track.name}"`) },
      );
    }
    setTakeMenu(null);
  };

  return (
    <div
      className={`pl-track${track.muted ? ' muted' : ''}`}
      style={{ height: track.height, borderLeftColor: track.color }}
      onContextMenu={(e) => {
        e.preventDefault();
        // Ni tamaño adivinado ni recorte a mano: MenuPortal lo mide de verdad
        // y lo mete dentro de la ventana que toque.
        setMenu({ x: e.clientX, y: e.clientY, anchor: e.currentTarget });
      }}
    >
      <button
        type="button"
        className={`pl-arm ${arm}`}
        title={ARM_TITLES[arm]}
        aria-label={tr(`${ARM_TITLES[arm]} («${track.name}»)`, `${ARM_TITLES[arm]} (“${track.name}”)`)}
        aria-pressed={arm === 'destino'}
        onClick={() => onArm(track.id)}
      />
      <button
        className={`pl-led${track.muted ? '' : ' on'}`}
        title={tr(
          `Clic: silenciar pista · Arrastra para conectar su audio a un canal del Mixer (ahora: ${routeName})`,
          `Click: mute track · Drag to connect its audio to a Mixer channel (now: ${routeName})`,
        )}
        aria-label={tr(`Silenciar «${track.name}»`, `Mute “${track.name}”`)}
        aria-pressed={track.muted}
        {...ledJack}
      >
        M
      </button>
      <button
        type="button"
        className="pl-solo"
        aria-label={tr(`Solo en «${track.name}»`, `Solo “${track.name}”`)}
        aria-pressed={solo}
        title={tr('Solo: calla las demás pistas; otra vez, vuelven como estaban', 'Solo: mutes the other tracks; again, they go back to how they were')}
        onClick={toggleSolo}
      >
        S
      </button>
      {/* Swatch de color. Es un BOTÓN, no un <label> con un input invisible de
          12 px: a ese tamaño no se veía que se pudiera pulsar. No corta el
          pointerdown: el arrastre de la ventana solo empieza en su cabecera,
          así que el único efecto de cortarlo era que pulsar el swatch no traía
          la ventana al frente. */}
      <button
        type="button"
        className="pl-swatch"
        style={{ background: track.color }}
        title={tr('Color de pista: elige de la paleta o cualquier color', 'Track color: pick from the palette or any color')}
        aria-label={tr(`Color de la pista "${track.name}" (${track.color})`, `Track color "${track.name}" (${track.color})`)}
        aria-haspopup="dialog"
        aria-expanded={colorMenu !== null}
        draggable={false}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setColorMenu({ x: r.left, y: r.bottom + 4, anchor: e.currentTarget });
        }}
      />
      {track.icon && (
        <span className="pl-track-icon" title={track.icon}>
          <IconTrack kind={track.icon} size={14} />
        </span>
      )}
      {editing ? (
        <input
          className="pl-name-input"
          defaultValue={track.name}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => commitName(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'Escape') {
              cancelName.current = true;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          className="pl-track-name"
          title={tr(
            'Doble clic para renombrar · clic derecho: menú de pista · arrástrala al Apuntador de letras para leer su letra',
            'Double-click to rename · right-click: track menu · drag it onto the Lyrics prompter to read its lyrics',
          )}
          onDoubleClick={() => setEditing(true)}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(TRACK_DRAG_MIME, track.id);
            e.dataTransfer.effectAllowed = 'link';
          }}
        >
          {/* Pintado en el idioma de la interfaz si es de fábrica («Pista 1»,
              «Voz»); al renombrar se edita el nombre crudo (C-14). */}
          {localizedDefaultName(track.name)}
        </button>
      )}
      <button
        className={`pl-route${routeIndex === 0 ? ' is-master' : ''}`}
        title={tr(
          `El audio de esta pista suena por ${routeName}. Arrastra hasta un canal del Mixer para cambiarlo · clic: abrir el Mixer`,
          `This track's audio plays through ${routeName}. Drag onto a Mixer channel to change it · click: open the Mixer`,
        )}
        aria-label={tr(`Salida de audio: ${routeName}`, `Audio output: ${routeName}`)}
        {...routeJack}
      >
        {soft ? (routeIndex === 0 ? 'Mst' : routeIndex) : `→ ${routeIndex === 0 ? 'M' : routeIndex}`}
      </button>
      {badge !== null && (
        <button
          className="pl-take-badge"
          title={tr(`${lanes} tomas apiladas — clic para elegir cuál suena`, `${lanes} stacked takes — click to choose which one plays`)}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            setTakeMenu({ x: r.left, y: r.bottom + 4, anchor: e.currentTarget });
          }}
        >
          {badge}
        </button>
      )}
      <div
        className="pl-track-resize"
        title={tr('Arrastra para cambiar la altura de la pista', 'Drag to change the track height')}
        onPointerDown={(e) => {
          // Clic derecho = menú de pista, no redimensionar. Antes se armaba el
          // gesto y la altura cambiaba con el menú ya abierto.
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          capturePointer(e.currentTarget, e.pointerId);
          resize.current = { y: e.clientY, height: track.height };
          store.beginGesture();
        }}
        onPointerMove={(e) => {
          const r = resize.current;
          if (!r) return;
          const height = Math.round(
            Math.min(TRACK_H_MAX, Math.max(TRACK_H_MIN, r.height + (e.clientY - r.y))),
          );
          if (height !== track.height) {
            store.dispatch(
              { type: 'patchPlaylistTrack', trackId: track.id, patch: { height } },
              { label: tr(`Altura de "${track.name}"`, `Height of "${track.name}"`), mergeKey: `pl:height:${track.id}` },
            );
          }
        }}
        onPointerUp={() => {
          if (resize.current) store.endGesture();
          resize.current = null;
        }}
        // Sin esto, un gesto cancelado dejaba el arrastre vivo y la pista
        // cambiaba de altura con solo pasar el ratón por el tirador.
        onPointerCancel={() => {
          if (resize.current) store.endGesture();
          resize.current = null;
        }}
        onDoubleClick={() =>
          store.dispatch(
            { type: 'patchPlaylistTrack', trackId: track.id, patch: { height: TRACK_H_DEFAULT } },
            { label: tr(`Altura de "${track.name}"`, `Height of "${track.name}"`) },
          )
        }
      />
      {takeMenu && (
        <TrackMenu
          x={takeMenu.x}
          y={takeMenu.y}
          anchor={takeMenu.anchor}
          onClose={() => setTakeMenu(null)}
        >
          <div className="pl-take-title">{tr(`Tomas de «${localizedDefaultName(track.name)}»`, `Takes of “${localizedDefaultName(track.name)}”`)}</div>
          {takes.map((row) => {
            const sampleRef = row.clip.sampleId ? project.samples[row.clip.sampleId] : undefined;
            const sampleName = sampleRef?.name;
            // La hora ya no va en el nombre («Voz · toma 3»): va aquí.
            const clock = sampleRef ? takeClockFromPath(sampleRef.path) : null;
            const renaming = takeRename?.clipId === row.clip.id;
            return (
            <div key={row.clip.id} className={`pl-take-row${row.active ? ' on' : ''}`}>
              {renaming ? (
                <input
                  className="pl-take-name-input"
                  data-escape="own"
                  autoFocus
                  value={takeRename.value}
                  aria-label={tr(`Nombre de la toma ${row.number}`, `Name of take ${row.number}`)}
                  onChange={(e) => setTakeRename({ clipId: row.clip.id, value: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitRenameTake();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setTakeRename(null);
                    }
                  }}
                  onBlur={commitRenameTake}
                />
              ) : (
                <button
                  className="pl-take-pick"
                  role="menuitemradio"
                  aria-checked={row.active}
                  title={row.active
                    ? tr('Esta toma es la que suena', 'This take is the one playing')
                    : tr('Usar esta toma: suena ella y se callan las que pisa', 'Use this take: it plays and the ones it overlaps go silent')}
                  onClick={() => activateTake(row.clip.id)}
                >
                  <b>{tr(`Toma ${row.number} de ${lanes}`, `Take ${row.number} of ${lanes}`)}</b>
                  {sampleName && <span className="pl-take-name" title={clock ? tr(`${sampleName} · grabada a las ${clock}`, `${sampleName} · recorded at ${clock}`) : sampleName}>{sampleName}</span>}
                  <span>{tr(`Compás ${Math.floor(row.clip.start / barLen) + 1}`, `Bar ${Math.floor(row.clip.start / barLen) + 1}`)}</span>
                  <span>{formatUnit(row.clip.length, 'beats', 1)}</span>
                  <em>{row.active ? tr('Sonando', 'Playing') : tr('Usar esta toma', 'Use this take')}</em>
                </button>
              )}
              <button
                className="pl-take-rename"
                title={tr(`Renombrar la grabación de la toma ${row.number}`, `Rename the recording of take ${row.number}`)}
                aria-label={tr(`Renombrar la toma ${row.number}`, `Rename take ${row.number}`)}
                onClick={() => beginRenameTake(row.clip)}
              >
                ✎
              </button>
              <button
                className="pl-take-del"
                title={tr(`Borrar la toma ${row.number}`, `Delete take ${row.number}`)}
                aria-label={tr(`Borrar la toma ${row.number}`, `Delete take ${row.number}`)}
                onClick={() => removeTake(row.clip)}
              >
                <IconClose className="glyph" size={12} />
              </button>
            </div>
            );
          })}
          <button className="param-menu-item" onClick={fitHeight}>
            {tr('Ajustar altura a las tomas', 'Fit height to takes')}
          </button>
        </TrackMenu>
      )}
      {colorMenu && (
        <TrackMenu
          x={colorMenu.x}
          y={colorMenu.y}
          anchor={colorMenu.anchor}
          onClose={() => setColorMenu(null)}
        >
          <div className="pl-take-title">{tr(`Color de «${localizedDefaultName(track.name)}»`, `Color of “${localizedDefaultName(track.name)}”`)}</div>
          <ColorPicker
            current={track.color}
            onPick={(hex) => setColor(hex)}
            factory={defaultTrackColor(track.order)}
            factoryLabel={tr('Volver al color de fábrica', 'Back to the factory color')}
          />
        </TrackMenu>
      )}
      {menu && (
        <TrackMenu x={menu.x} y={menu.y} anchor={menu.anchor} onClose={() => setMenu(null)}>
          <button className="param-menu-item" onClick={() => { setMenu(null); toggleMute(); }}>
            {track.muted ? tr('Activar la pista', 'Unmute track') : tr('Silenciar la pista', 'Mute track')}
          </button>
          <button className="param-menu-item" onClick={() => { setMenu(null); toggleSolo(); }}>
            {solo ? tr('Quitar el solo', 'Unsolo') : tr('Solo', 'Solo')}
          </button>
          <div className="param-menu-sep" />
          {/* Color → Icono → Salida → Acciones. El color va primero porque es
              lo que más se toca desde la cabecera; "Más colores…" reabre el
              mismo menú del swatch, con el picker nativo y el hex. */}
          <div className="pl-menu-label">{tr('Color de pista', 'Track color')}</div>
          <div className="pl-color-grid" role="group" aria-label={tr('Color de pista', 'Track color')}>
            {TRACK_COLOR_PRESETS.map((preset) => {
              const selected =
                normalizeHexColor(track.color) === normalizeHexColor(preset.value);
              return (
                <button
                  key={preset.value}
                  type="button"
                  className={`pl-color-dot${selected ? ' on' : ''}`}
                  style={{ background: preset.value, color: readableInk(preset.value) }}
                  title={preset.name}
                  aria-label={`Color ${preset.name}`}
                  aria-pressed={selected}
                  onClick={() => setColor(preset.value)}
                >
                  {selected ? '✓' : ''}
                </button>
              );
            })}
          </div>
          <button
            className="param-menu-item"
            onClick={() => {
              // Se reabre sobre las mismas coordenadas y con la cabecera como
              // ancla: el menú contextual ya se está cerrando y su botón
              // desaparece con él.
              if (!menu) return;
              setMenu(null);
              setColorMenu({ x: menu.x, y: menu.y, anchor: menu.anchor });
            }}
          >
            {tr('Más colores…', 'More colors…')}
          </button>
          <div className="param-menu-sep" />
          <div className="pl-menu-icons" title={tr('Icono de la pista', 'Track icon')}>
            {TRACK_ICONS.map((kind) => (
              <button
                key={kind}
                className={`pl-icon-btn${track.icon === kind ? ' on' : ''}`}
                title={kind}
                onClick={() =>
                  store.dispatch(
                    {
                      type: 'patchPlaylistTrack',
                      trackId: track.id,
                      patch: { icon: track.icon === kind ? undefined : kind },
                    },
                    { label: tr(`Icono de "${track.name}"`, `Icon of "${track.name}"`) },
                  )
                }
              >
                <IconTrack kind={kind} size={15} />
              </button>
            ))}
          </div>
          <label
            className="param-menu-item"
            style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'default' }}
            title={tr(
              'Pista de mixer a la que van los clips de AUDIO de este carril (tomas de voz, pistas congeladas)',
              'Mixer track that this lane\'s AUDIO clips go to (vocal takes, frozen tracks)',
            )}
          >
            <span style={{ flex: 1 }}>{tr('Pista de mixer', 'Mixer track')}</span>
            <span onClick={(e) => e.stopPropagation()}>
              <PopupButton
                label={tr('Pista de mixer', 'Mixer track')}
                search={tr('Buscar pista', 'Search tracks')}
                size="sm"
                classic=""
                value={track.mixerTrack ?? 0}
                options={project.mixer.map((m, i) => ({ value: i, label: i === 0 ? 'Master' : `${i}. ${m.name}` }))}
                onChange={(mixerTrack) =>
                  store.dispatch(
                    { type: 'patchPlaylistTrack', trackId: track.id, patch: { mixerTrack } },
                    { label: tr(`Pista de mixer de "${track.name}"`, `Mixer track of "${track.name}"`) },
                  )}
              />
            </span>
          </label>
          {!busy && (frozen || clipCount > 0) && (
            <>
              <div className="param-menu-sep" />
              {clipCount > 0 && (
                <button
                  className="param-menu-item"
                  title={tr('Renderiza los clips de la pista (con sus efectos) y los sustituye por un solo clip de audio', 'Renders the track\'s clips (with their effects) and replaces them with a single audio clip')}
                  onClick={() => {
                    setMenu(null);
                    void bounceTrack(track.id);
                  }}
                >
                  {tr('Consolidar a audio', 'Consolidate to audio')} ({clipCount} clip{clipCount > 1 ? 's' : ''})
                </button>
              )}
              <button
                className="param-menu-item"
                title={
                  frozen
                    ? tr('Quita el audio congelado y devuelve los clips originales', 'Removes the frozen audio and brings back the original clips')
                    : tr('Renderiza la pista a audio SIN borrar nada: los clips originales se quedan muteados debajo', 'Renders the track to audio WITHOUT deleting anything: the original clips stay muted underneath')
                }
                onClick={() => {
                  setMenu(null);
                  if (frozen) unfreezeTrack(track.id);
                  else void freezeTrack(track.id);
                }}
              >
                {frozen ? tr('Descongelar pista', 'Unfreeze track') : tr('Congelar pista', 'Freeze track')}
              </button>
            </>
          )}
          <div className="param-menu-sep" />
          {audioSamples.length > 0 && (
            <button
              className="param-menu-item"
              title={tr('Saca la letra de sus audios con el tiempo de cada palabra (IA local) y la abre en el Apuntador de letras', 'Extracts the lyrics from its audio with the timing of each word (local AI) and opens them in the Lyrics prompter')}
              onClick={() => {
                setMenu(null);
                readInPrompter();
                void transcribeTrack(track.id, { force: untranscribed === 0 });
              }}
            >
              {untranscribed > 0 ? tr('Transcribir letra', 'Transcribe lyrics') : tr('Volver a transcribir letra', 'Transcribe lyrics again')}
            </button>
          )}
          <button
            className="param-menu-item"
            title={tr('El Apuntador de letras lee la letra de esta pista, al ritmo de donde están sus clips', 'The Lyrics prompter reads this track\'s lyrics, in time with where its clips are')}
            onClick={() => {
              setMenu(null);
              readInPrompter();
            }}
          >
            {isPrompterSource ? tr('Abrir el Apuntador de letras', 'Open the Lyrics prompter') : tr('Leer en el Apuntador de letras', 'Read in the Lyrics prompter')}
          </button>
          {audioSamples.length > 0 && (
            <button
              className="param-menu-item"
              title={tr('Separa su audio en voz, melodía, 808/bajo, kick, snare/clap y hi-hats (IA local)', 'Splits its audio into vocals, melody, 808/bass, kick, snare/clap and hi-hats (local AI)')}
              onClick={() => {
                setMenu(null);
                prepareStemSource(track.id);
                useUiStore.getState().openWindow('stems');
              }}
            >
              {tr('Separar stems…', 'Separate stems…')}
            </button>
          )}
          <div className="param-menu-sep" />
          <button
            className="param-menu-item danger"
            onClick={() => {
              setMenu(null);
              store.dispatch(
                { type: 'removePlaylistTrack', trackId: track.id },
                { label: tr(`Borrar pista "${track.name}"`, `Delete track "${track.name}"`) },
              );
            }}
          >
            {tr('Borrar pista', 'Delete track')}
          </button>
        </TrackMenu>
      )}
    </div>
  );
});

/**
 * Menú flotante de la cabecera de pista.
 *
 * Va por MenuPortal y no por un `position: fixed` a pelo: las cabeceras viven
 * dentro de .pl-headers-inner, que lleva un transform de scroll, y eso lo
 * convierte en el containing block del menú. Colocado contra una columna de
 * 140 px con `overflow: hidden`, el menú se recortaba ENTERO: clic derecho en
 * una cabecera de pista no hacía nada, nunca.
 */
function TrackMenu({
  x,
  y,
  anchor,
  onClose,
  children,
}: {
  x: number;
  y: number;
  anchor: Element | null;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <MenuPortal anchor={anchor} x={x} y={y} onClose={onClose} className="param-menu">
      {children}
    </MenuPortal>
  );
}
