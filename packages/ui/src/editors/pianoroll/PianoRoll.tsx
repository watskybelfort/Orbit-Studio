import { beatsInBar, tr, scaleLabel } from '@orbit/core';
/**
 * Piano Roll de Orbit Studio (canvas).
 * Dibujar/mover/redimensionar/seleccionar notas, slide (808), velocity lane,
 * escala resaltada, ghost notes, snap, zoom, quantize y transponer.
 * Herramientas estilo FL: Dibujar (P), Pincel (B) y Cortar (C), más la Riff
 * machine (Alt+G). Cada gesto completo = UN dispatch (undo limpio).
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  SCALES,
  arpeggiate,
  channelInUse,
  chop,
  chordify,
  flam,
  formatPercent,
  glue,
  humanize,
  inScale,
  KEY_ROOT_NAMES,
  legato,
  midiNoteName,
  newId,
  patternInUse,
  ringBeats,
  rotate,
  shiftVelocity,
  slideFollowsNote,
  slideShape,
  strum,
  type Command,
  type Note,
  repeatCommands,
  repeatHits,
  repeatOf,
  withRepeat,
  type RepeatChange,
} from '@orbit/core';
import { PopupButton } from '../../kit';
import { useCollabStore } from '../../collab/collab-state';
import { reportActivity } from '../../collab/presence';
import { canRemovePattern, patternClipsHint, removePattern } from '../../palette/default-commands';
import { setActivePattern, store } from '../../state/app';
import { setProjectKey } from '../../state/project-key';
import { packNotes, readClipboard, setClipboard, unpackNotes } from '../../state/clipboard';
import { activeEditTarget, claimEditFocus, registerEditActions } from '../../state/edit-focus';
import { editNotes } from '../../state/edit-notes';
import {
  getViewPrefs,
  pianoRollPlace,
  projectScroll,
  setEditorView,
  setProjectScroll,
  subscribeViewPrefs,
} from '../../state/editor-view-prefs';
import { previewNote, useActiveKeys } from '../../state/active-notes';
import { useProjectParts } from '../../state/project-parts';
import { goToChannelNotes } from '../../state/open-piano-roll';
import { useUiStore } from '../../state/ui';
import { useEditorKeys } from '../../hooks/editor-keys';
import { bubble, type BubbleOwner } from '../../kit/bubble';
import { useThemeVersion } from '../../theme/useThemeVersion';
import { capturePointer } from '../../widgets/pointer';
import { hearRoll } from '../rolls/hear-roll';
import { RollPanel as RepeatPanel } from '../rolls/RollPanel';
import { ArpDialog } from './ArpDialog';
import { ChopDialog } from './ChopDialog';
import { RiffDialog } from './RiffDialog';
import { StrumDialog } from './StrumDialog';
import { useRecorderStore } from '../../state/recorder';
import { dockSide, SelectionBar } from '../canvas/SelectionBar';
import { useUiStyle } from '../../kit/use-ui-style';
import { MenuList } from '../../shell/menu-list';
import { hasChords, noteCount, noteMenu } from './note-menu';
import { ROLL_KEYS, ROLL_REPEATS, type RollKey } from './roll-keys';
import { cancelToolSession, openToolSession, previewToolSession, type ToolSession } from './tool-session';
import {
  affectedNoteIds,
  channelNotesSnapshot,
  duplicateShift,
  grabbedNotes,
  lengthToFit,
  nudgeStartPatches,
  quantizePatches,
  resizeDurations,
  shiftKeyPatches,
  slideRampBeats,
  slideSource,
  transposePatches,
} from './note-tools';
import { NO_KEY, pickKey, scaleFromProjectKey } from './scale-default';
import { allOutOfSight, homeKey, nearEdge, openingScroll, type RollView } from './scroll-to-notes';
import { TOOLS, applySliceCuts, occupied, sliceCuts, type PianoRollTool } from './tools';
import { pianoRollPaletteCommands } from './palette-actions';
import { registerEditorPaletteProvider } from '../../palette/registry';
import type { PaletteCommand } from '../../palette/registry';
import { clampRowDelta, drumLanes, fitPatternZoom, ghostVisible, keyByRows, keySpace, pianoRows, rowIndex } from './drum-lanes';
import { channelFamily } from '../rack/filters';
import { localizedDefaultName } from '../../i18n/default-names';
import { backingSize, fitCanvas, identityOf, isBackingStale, TokenCache } from '../canvas/canvas-paint';
import { watchCanvasEnvironment } from '../canvas/canvas-env';
import { wheelIntent, wheelVelocity, zoomAnchored } from '../canvas/wheel';
import { playheadSignature, playheadWidth, snapToDevice } from '../canvas/playhead-layer';
import { pianoRollFrameWork, pianoRollPlayheadBeat, pianoRollPlayheadVisible } from './playhead';
import { IconClose } from '../../icons';
import './pianoroll.css';

const KEY_H = 14;
const KEYS = 120; // B9..C0 hacia abajo
const VEL_LANE_H = 64;
const KEYBOARD_W = 64;
/** Alto de un carril de batería (más que una tecla: se lee el nombre). */
const LANE_H = 24;
/** Ancho de la columna de nombres de los carriles. */
const LANE_LABEL_W = 112;
/** Topes del zoom horizontal, en píxeles por beat. */
const ZOOM_MIN = 12;
const ZOOM_MAX = 320;
/** Las filas del teclado de siempre: B9 arriba, C0 abajo. */
const PIANO_ROWS = pianoRows(KEYS);

/** 'magnet' = posición libre que se pega a la rejilla solo si está cerca. */
type SnapValue = number | null | 'magnet';

const SNAPS: { label: string; value: SnapValue }[] = [
  { label: tr('Línea', 'Line'), value: 0.25 },
  { label: tr('Magnético', 'Magnetic'), value: 'magnet' },
  { label: '1 beat', value: 1 },
  { label: '1/2', value: 0.5 },
  { label: '1/3', value: 1 / 3 },
  { label: '1/4', value: 0.25 },
  { label: '1/6', value: 1 / 6 },
  { label: '1/8', value: 0.125 },
  { label: tr('Nada', 'None'), value: null },
  { label: '1/12', value: 1 / 12 },
  { label: '1/16', value: 1 / 16 },
  { label: '1/24', value: 1 / 24 },
];
/** En qué orden salen. La elegida se guarda por su puesto en `SNAPS`: las nuevas van al final de esa lista. */
const SNAP_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 8] as const;

/** Rejilla base del snap magnético (líneas de 1/4 de beat). */
const MAGNET_GRID = 0.25;
/** Radio del imán en píxeles de pantalla (se convierte a beats con zoomX). */
const MAGNET_PX = 6;

/** Acordes del stamp: intervalos en semitonos desde la fundamental. */
const CHORDS: { label: string; intervals: number[] | null }[] = [
  { label: tr('Ninguno', 'None'), intervals: null },
  { label: tr('Mayor', 'Major'), intervals: [0, 4, 7] },
  { label: tr('Menor', 'Minor'), intervals: [0, 3, 7] },
  { label: tr('7ª', '7th'), intervals: [0, 4, 7, 10] },
  { label: 'm7', intervals: [0, 3, 7, 10] },
  { label: 'maj7', intervals: [0, 4, 7, 11] },
  { label: 'sus4', intervals: [0, 5, 7] },
  { label: tr('power (5ª)', 'power (5th)'), intervals: [0, 7] },
  { label: 'oct', intervals: [0, 12] },
];

/** El golpe suave de un flam: 20 ms antes se oye como un adorno, no como dos golpes. */
const FLAM_SECONDS = 0.02;

/** Lo que se abre a la derecha. Son del mismo sitio: abrir uno cierra el otro. */
type RollPanel = 'arp' | 'strum' | 'chop' | 'riff';

interface DragState {
  mode: 'move' | 'resize' | 'marquee' | 'velocity' | 'create' | 'paint' | 'erase' | 'slice';
  startX: number;
  startY: number;
  /** Copia de las notas al empezar el gesto (por id). */
  orig: Map<string, Note>;
  createdId?: string;
  /**
   * Nota que tiene el ratón (mover/estirar). Con varias seleccionadas, el
   * estirado aplica SU delta a todas y la pre-escucha suena ESTA, no la
   * última que visitó el bucle.
   */
  grabbedId?: string;
  moved: boolean;
  lastPreviewKey?: number;
  /** Fin del gesto de área: marquee y línea de corte comparten puntero. */
  marqueeEnd?: { x: number; y: number };
  /** Pincel: notas pintadas en este gesto (aún NO están en el store). */
  painted?: Note[];
  /** Pincel-borrador: notas tocadas, se borran todas juntas al soltar. */
  erased?: Set<string>;
  /** Última celda pintada (fila:beat) para no repintarla en cada mousemove. */
  lastCell?: string;
}

export function PianoRoll() {
  const soft = useUiStyle() === 'soft';
  // Lo elegido es estado de UI y puede haber sido BORRADO (o ser de otro
  // proyecto): sin pasar por aquí el editor se quedaría en blanco y los
  // dispatch tirarían por el `must` de core.
  const activePatternId = patternInUse(store.project, useUiStore((s) => s.activePatternId)) ?? null;
  const channelId = channelInUse(store.project, useUiStore((s) => s.pianoRollChannelId)) ?? null;
  // Todo el patrón: las notas de los otros canales se ven tenues detrás.
  const project = useProjectParts('Piano Roll', [
    'structure', 'song', 'channels:shape', `channel:${channelId}`, 'patterns:shape', `pattern:${activePatternId}`, 'samples',
  ]);
  const playing = useUiStore((s) => s.playing);
  const playMode = useUiStore((s) => s.playMode);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  /**
   * Capa del cursor de reproducción, encima de `canvasRef` y sin eventos de
   * puntero: lo único que se repinta en cada fotograma mientras suena.
   */
  const overlayRef = useRef<HTMLCanvasElement>(null);
  /** Lo que muestra ahora la capa del cursor (`playheadSignature`). */
  const playheadShown = useRef('');
  /** Tokens del tema de los lienzos, una lectura por versión de tema. */
  const [tokens] = useState(() => new TokenCache());
  const wrapRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Vista: zoom y rejilla recordados por máquina, y el sitio por patrón y canal
  // (`state/editor-view-prefs.ts`). El sitio lo pone `placeView` en cuanto hay
  // medidas.
  const [zoomX, setZoomX] = useState(() => getViewPrefs().pianoRoll.zoom); // px por beat
  const [scrollX, setScrollX] = useState(0); // beats
  const [scrollY, setScrollY] = useState(0); // px desde arriba
  const [snapIdx, setSnapIdx] = useState(() => Math.min(SNAPS.length - 1, getViewPrefs().pianoRoll.snapIdx));
  /** Herramienta activa (paridad FL): dibujar, pincel o cortar. */
  const [tool, setTool] = useState<PianoRollTool>('draw');
  const [panel, setPanel] = useState<RollPanel | null>(null);
  /** Lo que la herramienta abierta cambió y de qué partía (`tool-session.ts`). */
  const session = useRef<ToolSession | null>(null);
  /** Las notas que se dibujen nacen con slide (tecla S sin nada elegido). */
  const [slideMode, setSlideMode] = useState(false);
  // La del tema: aquí no hay otra (`scale-default.ts`).
  const hasKey = !!project.key;
  const { root: scaleRoot, scaleName } = scaleFromProjectKey(project.key);
  /** Bloqueo a escala: crear/mover notas se ajusta a la escala activa. */
  const [lockOn, setScaleLock] = useState(false);
  const scaleLock = lockOn && hasKey;
  /** Stamp de acordes: índice en CHORDS (0 = Ninguno). */
  const [chordIdx, setChordIdx] = useState(0);
  /** Ghost notes: notas tenues de los demás canales de ESTE patrón. */
  const [showGhosts, setShowGhosts] = useState(true);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  /** Qué edita el carril inferior: velocity o pan por nota. */
  const [laneMode, setLaneMode] = useState<'velocity' | 'pan'>('velocity');
  // Conectados de la sesión (para pintar sus cursores remotos).
  const peers = useCollabStore((s) => s.peers);
  const [lastDuration, setLastDuration] = useState(1);
  const drag = useRef<DragState | null>(null);
  /** Deltas visuales durante el gesto (sin tocar el store hasta soltar). */
  const ghost = useRef<Map<string, Note> | null>(null);

  // ── Vista recordada ─────────────────────────────────────────────────────

  /** El zoom que puso el ajuste al patrón (`placeView`), si lo puso. */
  const fittedZoom = useRef<number | null>(null);
  /*
   * Preferencia de la MÁQUINA, no del proyecto: no pasa por el bus ni tiene
   * undo (ver `editor-view-prefs.ts`), igual que en la Playlist. El zoom del
   * ajuste automático no es una preferencia: guardado, un patrón de un compás
   * dejaba abiertos los de ocho por su primer compás.
   */
  useEffect(() => {
    if (zoomX === fittedZoom.current) setEditorView('pianoRoll', { snapIdx });
    else setEditorView('pianoRoll', { zoom: zoomX, snapIdx });
  }, [zoomX, snapIdx]);

  const pattern = activePatternId ? project.patterns[activePatternId] : undefined;
  const channel = channelId ? project.channels[channelId] : undefined;
  // `project` no se lee dentro del cuerpo: es la señal de invalidación. Los
  // comandos mutan `pattern.notes[channelId]` EN SITIO (push/Object.assign en
  // commands.ts) sin reemplazar el array ni el objeto `pattern`. Recalcular el
  // memo no basta: si devolviera el MISMO array, `draw`/`drawMini`/`noteAt`
  // (que dependen de `notes`) conservarían su identidad y el lienzo no se
  // repintaría tras un undo, un paso del rack o un `patchNotes` de Claude.
  // Por eso la instantánea es una copia nueva por versión (`note-tools.ts`).
  const notes = useMemo(
    () => channelNotesSnapshot(pattern?.notes, channelId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pattern, channelId, project],
  );
  const channelIndex = channelId ? project.channelOrder.indexOf(channelId) : -1;

  // ── Carriles de batería (C-12) ──────────────────────────────────────────
  // Orbit Drums y los one-shots de batería se editan por carriles con el
  // nombre de cada pieza en vez de por un teclado de 120 teclas. El botón
  // «Carriles» de Ver deja volver al teclado; vale para ese canal mientras
  // el editor siga abierto (`drum-lanes.ts`).
  const family = channel && channelFamily(channel, channel.sampleId ? project.samples[channel.sampleId] : undefined);
  const isDrumFamily = family === 'drums';
  const lanes = useMemo(
    () => (channel ? drumLanes(channel.kind, channel.name, isDrumFamily, notes.map((n) => n.key)) : null),
    [channel, isDrumFamily, notes],
  );
  // Canales cuyas notas se pintan como ghost notes: solo los que hablan el
  // mismo idioma de teclas que este (C-12, `ghostVisible` en drum-lanes.ts).
  const ghostChannels = useMemo(() => {
    const out = new Set<string>();
    if (!channel || !pattern) return out;
    const mine = keySpace(channel.kind, isDrumFamily);
    for (const cid of Object.keys(pattern.notes)) {
      const other = project.channels[cid];
      if (!other || cid === channelId) continue;
      const otherDrums = channelFamily(other, other.sampleId ? project.samples[other.sampleId] : undefined) === 'drums';
      if (ghostVisible(mine, keySpace(other.kind, otherDrums))) out.add(cid);
    }
    return out;
  }, [channel, channelId, isDrumFamily, pattern, project.channels, project.samples]);
  const [keyboardFor, setKeyboardFor] = useState<string | null>(null);
  const drumView = lanes !== null && keyboardFor !== channelId;
  const rows = useMemo(() => (drumView && lanes ? lanes.map((l) => l.key) : PIANO_ROWS), [drumView, lanes]);
  const rowOf = useMemo(() => rowIndex(rows), [rows]);
  /** Alto de una fila: tecla o carril. */
  const rowH = drumView ? LANE_H : KEY_H;

  // ── Dónde abre (DIS-05) ─────────────────────────────────────────────────

  const soundRoot = channel?.kind === 'sampler' && !channel.instrumentPluginId ? (channel.params['root'] ?? 60) : undefined;
  const place = activePatternId && channelId ? pianoRollPlace(activePatternId, channelId) : null;
  const viewNow = {
    zoom: zoomX,
    scrollX,
    scrollY,
    rowH,
    rowOf,
    notes,
    place,
    projectId: project.id,
    beats: Math.max(1, pattern?.length ?? 4),
    bar: beatsInBar(project.timeSig),
    emptyKey: homeKey(family === 'bass', soundRoot),
  };
  /** Lo de AHORA, para la rueda y para colocar la vista (ver el de la Playlist): sin cierres viejos. */
  const wheelView = useRef(viewNow);
  wheelView.current = viewNow;
  /** Sin colocar todavía (no había medidas), colocada con estas notas, o ya movida a mano. */
  const placed = useRef<'pending' | 'moved' | readonly Note[]>('pending');

  /** Lo que se ve de las filas con ese zoom, o `null` si el editor no tiene medidas (oculto). */
  const rollView = useCallback((zoom: number): RollView | null => {
    const wrap = wrapRef.current;
    const height = (wrap?.clientHeight ?? 0) - VEL_LANE_H;
    if (!wrap || wrap.clientWidth <= 0 || height <= 0) return null;
    const { rowOf, rowH } = wheelView.current;
    return { rowOf, rowH, height, beats: wrap.clientWidth / zoom };
  }, []);

  /**
   * Coloca la vista al abrir y al cambiar de patrón o de canal: donde se dejó
   * o, si desde ahí no se ve ninguna nota, en las notas (`scroll-to-notes.ts`).
   * Antes ajusta el zoom al patrón (C-12): si entero cabe en menos de media
   * vista —un compás dibujado en 140 de 2600 px—, se acerca hasta llenarla.
   */
  const placeView = useCallback(() => {
    const v = wheelView.current;
    const mine = getViewPrefs().pianoRoll.zoom;
    const fit = fitPatternZoom(v.beats, wrapRef.current?.clientWidth ?? 0, mine, ZOOM_MIN, ZOOM_MAX);
    const roll = rollView(fit ?? mine);
    placed.current = roll && v.place ? v.notes : 'pending';
    if (!roll || !v.place) return;
    const saved = projectScroll(getViewPrefs(), v.projectId, v.place);
    const at = openingScroll(v.notes, roll, {
      remembered: saved && { x: fit === null ? saved.x : 0, y: saved.y },
      emptyKey: v.emptyKey,
      bar: v.bar,
    });
    fittedZoom.current = fit;
    setZoomX(fit ?? mine);
    setScrollX(at.x);
    setScrollY(at.y);
  }, [rollView]);

  useLayoutEffect(() => {
    placeView();
  }, [placeView, project.id, place, drumView]);

  // Al abrirse (la pestaña, F7, el menú), al patrón donde el canal tiene notas.
  useEffect(() => goToChannelNotes(useUiStore.getState().pianoRollChannelId), []);

  // Un canal vacío que se llena desde fuera (el rack, Claude, la máquina de
  // riffs): si lo nuevo no cae bien a la vista, se va a verlo. Bajo el ratón,
  // mientras se dibuja aquí, no se mueve nada que ya se vea.
  const isEmpty = notes.length === 0;
  useLayoutEffect(() => {
    const v = wheelView.current;
    const roll = rollView(v.zoom);
    if (!roll || isEmpty) return;
    const hidden = drag.current ? allOutOfSight : nearEdge;
    if (hidden(v.notes, { x: v.scrollX, y: v.scrollY }, roll)) placeView();
  }, [isEmpty, placeView, rollView]);

  // Lo guardado llega tarde (lectura asíncrona de ajustes): se aplica entonces.
  useEffect(
    () =>
      subscribeViewPrefs(() => {
        const prefs = getViewPrefs();
        setZoomX(prefs.pianoRoll.zoom);
        setSnapIdx(Math.min(SNAPS.length - 1, prefs.pianoRoll.snapIdx));
        placeView();
      }),
    [placeView],
  );

  /** La vista la mueve la persona: ese pasa a ser el sitio de este canal de este patrón. */
  const moveView = useCallback((to: { zoom?: number; scrollX?: number; scrollY?: number }) => {
    const next = { ...wheelView.current, ...to };
    wheelView.current = next;
    placed.current = 'moved';
    setZoomX(next.zoom);
    setScrollX(next.scrollX);
    setScrollY(next.scrollY);
    if (next.place) setProjectScroll(next.projectId, next.place, { x: next.scrollX, y: next.scrollY });
  }, []);

  /** Teclas de este canal que están sonando (se iluminan en el teclado lateral). */
  const activeKeys = useActiveKeys(channelIndex);
  const snap = SNAPS[snapIdx]?.value ?? 0.25;
  const scale = SCALES[scaleName] ?? SCALES['Menor natural']!;
  /** Paso numérico del snap para herramientas (Q, resize, arp...): el
   *  magnético cuenta como su rejilla fija; 'Nada' queda en null. */
  const snapStep: number | null = typeof snap === 'number' ? snap : snap === 'magnet' ? MAGNET_GRID : null;
  /** Paso del pincel: la rejilla del snap y, sin snap, la duración por defecto. */
  const brushStep = snapStep ?? lastDuration;

  const doSnap = useCallback(
    (beat: number, floor = true) => {
      if (snap === 'magnet') {
        // Posición libre, pero si la línea de rejilla más cercana queda a
        // menos de ~6 px de pantalla, se pega a ella (zoom-in = imán más fino).
        const nearest = Math.round(beat / MAGNET_GRID) * MAGNET_GRID;
        return Math.max(0, Math.abs(beat - nearest) < MAGNET_PX / zoomX ? nearest : beat);
      }
      if (snap === null) return Math.max(0, beat);
      const q = floor ? Math.floor(beat / snap) : Math.round(beat / snap);
      return Math.max(0, q * snap);
    },
    [snap, zoomX],
  );

  /** Nota de la escala activa más cercana a `key` (en empate, hacia abajo). */
  const snapToScale = useCallback(
    (key: number) => {
      if (inScale(key, scaleRoot, scale)) return key;
      for (let d = 1; d <= 11; d++) {
        const down = key - d;
        if (down >= 0 && inScale(down, scaleRoot, scale)) return down;
        const up = key + d;
        if (up < KEYS && inScale(up, scaleRoot, scale)) return up;
      }
      return key;
    },
    [scaleRoot, scale],
  );

  // ── Coordenadas ───────────────────────────────────────────────────────────

  const beatToX = useCallback((b: number) => (b - scrollX) * zoomX, [scrollX, zoomX]);
  const xToBeat = useCallback((x: number) => x / zoomX + scrollX, [scrollX, zoomX]);
  /** Fila bajo una y del lienzo (puede caer fuera: -1 o ≥ filas). */
  const yToRow = useCallback((y: number) => Math.floor((y + scrollY) / rowH), [scrollY, rowH]);
  // Una tecla sin fila (otra pieza fuera de los carriles) cae muy fuera de la
  // vista y los dibujos la saltan; una y fuera de las filas da -1.
  const keyToY = useCallback(
    (k: number) => (rowOf.get(k) ?? -1e6) * rowH - scrollY,
    [rowOf, rowH, scrollY],
  );
  const yToKey = useCallback((y: number) => rows[yToRow(y)] ?? -1, [rows, yToRow]);

  const noteAt = useCallback(
    (x: number, y: number): { note: Note; edge: boolean } | null => {
      const key = yToKey(y);
      const current = ghost.current;
      for (let i = notes.length - 1; i >= 0; i--) {
        const n = current?.get(notes[i]!.id) ?? notes[i]!;
        // El hit-test usa el MISMO rectángulo que el dibujo. Antes comparaba
        // en beats y el cuerpo pintado tiene un mínimo de 3 px: en una nota de
        // 1/32 con zoom bajo, 1,5 px del cuerpo visible caían fuera del rango
        // y un clic ahí CREABA una nota nueva encima de la que se ve.
        const bodyStart = beatToX(n.start) + 1;
        const bodyW = Math.max(3, n.duration * zoomX - 1);
        if (n.key === key && x >= bodyStart && x < bodyStart + bodyW) {
          const endX = bodyStart + bodyW;
          // Tirador del borde derecho, proporcional al ancho de la nota pero
          // acotado: con 7 px fijos, una nota corta era casi todo tirador y en
          // una larga con el zoom bajo había que acertar en una rendija.
          const grip = Math.max(4, Math.min(12, bodyW * 0.3));
          return { note: notes[i]!, edge: endX - x <= grip };
        }
      }
      return null;
    },
    [notes, yToKey, zoomX, beatToX],
  );

  // ── Dibujo ────────────────────────────────────────────────────────────────

  const themeVersion = useThemeVersion();

  /**
   * Lector de tokens del tema para un lienzo: cacheado por versión de tema y
   * documento (`TokenCache`), así que `getComputedStyle` se hace una vez por
   * tema y no en cada dibujo. `--pr-*` son literales por tema (pianoroll.css).
   */
  const tokenReader = useCallback(
    (canvas: HTMLCanvasElement) => {
      tokens.sync(themeVersion, canvas.ownerDocument);
      let style: CSSStyleDeclaration | null = null;
      const read = (name: string) => (style ??= getComputedStyle(canvas)).getPropertyValue(name);
      return (name: string) => tokens.get(name, read);
    },
    [tokens, themeVersion],
  );

  /**
   * Capa del cursor (solo sonando en modo PAT, ver `playhead.ts`). La pinta
   * el bucle de reproducción en cada fotograma y solo toca el lienzo si cambió
   * la columna de dispositivo donde cae (`playheadSignature`).
   */
  const drawPlayhead = useCallback(() => {
    // Señales: al parar o pasar a SONG la raya se va (antes se quedaba
    // pintada en el lienzo hasta la siguiente edición).
    void playing;
    void playMode;
    const canvas = overlayRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const size = fitCanvas(canvas, w, h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const ui = useUiStore.getState();
    const visible = pianoRollPlayheadVisible(ui.playing, ui.playMode);
    const x = beatToX(pianoRollPlayheadBeat(ui.positionBeats, pattern?.length ?? 4));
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
    // Alineada a la columna de dispositivo: nítida, no 1,5 px con antialias.
    ctx.fillStyle = tokenReader(canvas)('--pr-playhead');
    ctx.fillRect(snapToDevice(x, size.scaleX), 0, playheadWidth(size.scaleX), h);
  }, [beatToX, pattern, themeVersion, playing, playMode, tokenReader]);
  /**
   * `draw` llama a la capa del cursor por este ref y NO la lista en sus deps
   * (03-H10): `drawPlayhead` cambia de identidad con cada seek parado y cada
   * play/stop, y arrastrarla hacía que esos gestos repintaran la rejilla entera
   * (y re-suscribieran el ResizeObserver y el entorno del lienzo). La capa ya
   * tiene su propio efecto para eso.
   */
  const drawPlayheadRef = useRef(drawPlayhead);
  drawPlayheadRef.current = drawPlayhead;

  const ring = channel ? ringBeats(project, channel) : 0;
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    // Búfer redondeado y escala exacta (`canvas-paint.ts`): con un dpr
    // fraccionario el de antes se reasignaba —y se borraba— en cada dibujo.
    const size = fitCanvas(canvas, w, h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
    // (`scale`, a secas, es la escala MUSICAL del componente: no confundir.)
    /** Píxeles de búfer por píxel CSS. */
    const devScale = size.scaleX;
    /** Línea fina: un número entero de píxeles de dispositivo (1 a dpr 1–1,49). */
    const hair = Math.max(1, Math.round(devScale)) / devScale;
    /** x alineada a la columna de dispositivo: una línea de 1 px a media columna salía como dos grises. */
    const snapX = (x: number) => snapToDevice(x, devScale);

    const col = tokenReader(canvas);
    const gridH = h - VEL_LANE_H;

    ctx.clearRect(0, 0, w, h);

    // Filas (teclas) — resalta la escala. Bordes en fila de dispositivo: con
    // el scroll en fracción de píxel, dos filas vecinas dejaban entre ellas
    // una costura de antialias.
    for (let r = 0; r < rows.length; r++) {
      const k = rows[r]!;
      const y = r * rowH - scrollY;
      if (y + rowH < 0 || y > gridH) continue;
      const y0 = snapToDevice(y, size.scaleY);
      if (drumView) {
        // Carriles: alternos y con raya entre cada uno; sin escala que resaltar.
        ctx.fillStyle = r % 2 === 0 ? col('--pr-row') : col('--pr-row-black');
        ctx.fillRect(0, y0, w, snapToDevice(y + rowH, size.scaleY) - y0);
        ctx.fillStyle = col('--pr-row-line');
        ctx.fillRect(0, snapToDevice(y + rowH - 1, size.scaleY), w, hair);
        continue;
      }
      const semitone = ((k % 12) + 12) % 12;
      const isBlack = [1, 3, 6, 8, 10].includes(semitone);
      const inSc = hasKey && inScale(k, scaleRoot, scale);
      ctx.fillStyle = inSc ? col('--pr-row-scale') : isBlack ? col('--pr-row-black') : col('--pr-row');
      ctx.fillRect(0, y0, w, snapToDevice(y + rowH, size.scaleY) - y0);
      if (semitone === 0) {
        ctx.fillStyle = col('--pr-row-line');
        ctx.fillRect(0, snapToDevice(y + rowH - 1, size.scaleY), w, hair);
      }
    }
    // Debajo del último carril no hay filas: se pinta como el fondo del carril de abajo.
    const rowsEnd = rows.length * rowH - scrollY;
    if (rowsEnd < gridH) {
      ctx.fillStyle = col('--pr-lane-bg');
      ctx.fillRect(0, Math.max(0, rowsEnd), w, gridH - Math.max(0, rowsEnd));
    }

    // Líneas verticales
    const patLen = pattern?.length ?? 4;
    const firstBeat = Math.floor(scrollX);
    const lastBeat = Math.ceil(scrollX + w / zoomX);
    const fine = snapStep !== null && snapStep < 0.12 ? Math.round(1 / snapStep) : 4;
    const subs = zoomX / fine >= 5 ? fine : 4;
    for (let b = firstBeat; b <= lastBeat; b++) {
      const x = beatToX(b);
      const isBar = b % beatsInBar(project.timeSig) === 0;
      ctx.fillStyle = isBar ? col('--pr-grid-bar') : col('--pr-grid-beat');
      ctx.fillRect(snapX(x), 0, hair, gridH);
      // Subdivisiones: 1/4 de beat, o las de una rejilla más fina que 1/8 si caben.
      if (zoomX >= 32) {
        for (let s = 1; s < subs; s++) {
          ctx.fillStyle = col('--pr-grid-sub');
          ctx.fillRect(snapX(x + (s * zoomX) / subs), 0, hair, gridH);
        }
      }
    }
    // Compases de longitud fraccionaria (p. ej. 3/8 = 1,5 negras) también
    // tienen borde propio, aunque no coincidan con las líneas de negra.
    const measure = beatsInBar(project.timeSig);
    for (let bar = Math.ceil(scrollX / measure); bar * measure <= lastBeat; bar++) {
      ctx.fillStyle = col('--pr-grid-bar');
      ctx.fillRect(snapX(beatToX(bar * measure)), 0, hair, gridH);
    }
    // Fin del patrón
    ctx.fillStyle = col('--pr-pattern-end');
    ctx.fillRect(snapX(beatToX(patLen)), 0, 2 * hair, gridH);

    // Ghost notes (otros canales de ESTE patrón; se pueden apagar)
    if (showGhosts && pattern && channelId) {
      ctx.fillStyle = col('--pr-ghost');
      for (const [cid, list] of Object.entries(pattern.notes)) {
        if (cid === channelId || !ghostChannels.has(cid)) continue;
        for (const n of list) {
          const y = keyToY(n.key);
          if (y + rowH < 0 || y > gridH) continue;
          ctx.fillRect(beatToX(n.start) + 1, y + 3, Math.max(2, n.duration * zoomX - 2), rowH - 6);
        }
      }
    }

    // Notas del canal (las que borra el pincel-borrador se ocultan ya)
    const accent = channel?.color ?? col('--accent-mark');
    // Opacidad mínima y borde de las notas, por tema (C-15: en Claro se perdían).
    const alphaMin = Number.parseFloat(col('--pr-note-alpha-min')) || 0.35;
    const noteEdge = col('--pr-note-edge');
    const current = ghost.current;
    const live = current ? notes.map((raw) => current.get(raw.id) ?? raw) : notes;
    const d = drag.current;
    for (const raw of notes) {
      if (d?.erased?.has(raw.id)) continue;
      const n = current?.get(raw.id) ?? raw;
      const y = keyToY(n.key);
      const x = beatToX(n.start);
      const nw = Math.max(3, n.duration * zoomX - 1);
      if (y + rowH < 0 || y > gridH || x + nw < 0 || x > w) continue;
      const selected = selection.has(n.id);
      const roll = repeatOf(n);
      ctx.fillStyle = accent;
      ctx.globalAlpha = Math.min(1, alphaMin + n.velocity * (0.95 - 0.35)) * (roll ? 0.35 : 1);
      if (roll) {
        // Un redoble: cada golpe con su fuerza sobre la nota, y donde cae su tono.
        for (const hit of repeatHits(n, live)) {
          const hx = beatToX(hit.start) + 1;
          const hw = Math.max(1, hit.duration * zoomX - 1.5);
          const bar = Math.max(3, (rowH - 5) * hit.velocity);
          ctx.globalAlpha = Math.min(1, alphaMin + 0.6);
          ctx.fillRect(hx, y + rowH - 2.5 - bar, hw, bar);
          if (hit.key !== n.key) ctx.fillRect(hx, keyToY(hit.key) + rowH / 2 - 1.5, hw, 3);
        }
        ctx.globalAlpha = 0.35 * alphaMin;
      }
      ctx.beginPath();
      ctx.roundRect(x + 1, y + 1.5, nw, rowH - 3, 3);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = noteEdge;
      ctx.lineWidth = 1;
      ctx.stroke();
      if (selected) {
        ctx.strokeStyle = col('--text');
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      // Slide: la marca de la nota (el triángulo de siempre); la rampa de
      // tono desde la nota de la que sale va en una pasada aparte, encima.
      if (n.slide) {
        ctx.fillStyle = col('--text');
        ctx.beginPath();
        ctx.moveTo(x + 3, y + 3);
        ctx.lineTo(x + 9, y + rowH / 2);
        ctx.lineTo(x + 3, y + rowH - 3);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Rampas de slide (C-13), como FL: una curva del centro de la nota que
    // sonaba (la misma que elige el motor, `slideSource`) al centro de la nota
    // con slide. Si dura lo que su nota, la curva del motor punto a punto; si
    // no, la forma exponencial del portamento del 808 y el largo de su glide
    // (`slideRampBeats`). Sin nota sonando, el motor no desliza y no hay
    // rampa: queda solo la marca.
    const glideSec = channel?.params['glide'] ?? 0.06;
    const byNote = channel !== undefined && slideFollowsNote(channel.kind, channel.params);
    ctx.strokeStyle = col('--text');
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const n of live) {
      if (!n.slide || d?.erased?.has(n.id)) continue;
      const from = slideSource(live, n, ring);
      if (!from || from.key === n.key) continue;
      const x0 = beatToX(n.start);
      const x1 = x0 + Math.max(6, (byNote ? n.duration : slideRampBeats(glideSec, project.tempo, n.duration)) * zoomX);
      if (x1 < 0 || x0 > w) continue;
      const y0 = keyToY(from.key) + rowH / 2;
      const y1 = keyToY(n.key) + rowH / 2;
      if (Math.max(y0, y1) < 0 || Math.min(y0, y1) > gridH) continue;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      if (byNote) {
        for (let i = 1; i <= 24; i++) ctx.lineTo(x0 + ((x1 - x0) * i) / 24, y0 + (y1 - y0) * slideShape(i / 24));
      } else {
        // Control en la altura de llegada, pegado al inicio: sale casi vertical
        // y aterriza plano, que es como suena un glide exponencial.
        ctx.quadraticCurveTo(x0 + (x1 - x0) * 0.15, y1, x1, y1);
      }
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x0, y0, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = col('--text');
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = 1;
    ctx.lineCap = 'butt';

    // Notas del pincel: aún no están en el store, se pintan igual que las vivas.
    if (d?.painted) {
      for (const n of d.painted) {
        const y = keyToY(n.key);
        const x = beatToX(n.start);
        const nw = Math.max(3, n.duration * zoomX - 1);
        if (y + rowH < 0 || y > gridH || x + nw < 0 || x > w) continue;
        ctx.fillStyle = accent;
        ctx.globalAlpha = Math.min(1, alphaMin + n.velocity * (0.95 - 0.35));
        ctx.beginPath();
        ctx.roundRect(x + 1, y + 1.5, nw, rowH - 3, 3);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // Línea de corte (herramienta Cortar): el tajo que se va a dar al soltar.
    if (d?.mode === 'slice' && d.marqueeEnd) {
      ctx.strokeStyle = col('--pr-playhead');
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(d.startX, d.startY);
      ctx.lineTo(d.marqueeEnd.x, d.marqueeEnd.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    }

    // Marquee
    if (d?.mode === 'marquee' && d.marqueeEnd) {
      ctx.strokeStyle = col('--accent-mark');
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(
        Math.min(d.startX, d.marqueeEnd.x),
        Math.min(d.startY, d.marqueeEnd.y),
        Math.abs(d.marqueeEnd.x - d.startX),
        Math.abs(d.marqueeEnd.y - d.startY),
      );
      ctx.setLineDash([]);
    }

    // ── Carril inferior: velocity o pan por nota ──
    ctx.fillStyle = col('--pr-lane-bg');
    ctx.fillRect(0, gridH, w, VEL_LANE_H);
    ctx.fillStyle = col('--pr-row-line');
    ctx.fillRect(0, gridH, w, 1);
    if (laneMode === 'pan') {
      ctx.fillRect(0, gridH + VEL_LANE_H / 2, w, 1);
    }
    for (const raw of notes) {
      if (d?.erased?.has(raw.id)) continue;
      const n = current?.get(raw.id) ?? raw;
      const x = beatToX(n.start);
      if (x < -4 || x > w) continue;
      ctx.fillStyle = accent;
      ctx.globalAlpha = selection.size === 0 || selection.has(n.id) ? 0.95 : 0.35;
      if (laneMode === 'velocity') {
        const vh = n.velocity * (VEL_LANE_H - 10);
        ctx.fillRect(x + 1, gridH + (VEL_LANE_H - vh) - 4, 4, vh);
      } else {
        // Pan: barra desde la línea central (arriba = derecha, abajo = izquierda).
        const mid = gridH + VEL_LANE_H / 2;
        const ph = ((n.pan ?? 0) / 2) * (VEL_LANE_H - 10);
        if (ph >= 0) ctx.fillRect(x + 1, mid - Math.max(2, ph), 4, Math.max(2, ph));
        else ctx.fillRect(x + 1, mid, 4, Math.max(2, -ph));
      }
      ctx.globalAlpha = 1;
    }

    // Cursores remotos: línea + celda con nombre de quien toca un piano roll.
    for (const p of peers) {
      const a = p.activity;
      if (p.isSelf || !a || !a.editor.startsWith('Piano Roll') || a.beat === undefined) continue;
      const px = beatToX(a.beat);
      if (px < -80 || px > w + 20) continue;
      ctx.fillStyle = p.user.color;
      ctx.globalAlpha = 0.85;
      ctx.fillRect(px, 0, 1.5, gridH);
      if (a.key !== undefined) {
        ctx.fillRect(px - 4, keyToY(a.key), 9, rowH);
      }
      ctx.font = `9px ${col('font-family')}`;
      const tw = ctx.measureText(p.user.name).width;
      ctx.fillRect(px, 2, tw + 8, 12);
      ctx.fillStyle = col('--pr-lane-bg');
      ctx.fillText(p.user.name, px + 4, 11.5);
      ctx.globalAlpha = 1;
    }

    // El playhead va en su propia capa (`drawPlayhead`). Se le da la vuelta
    // aquí porque este dibujo es el que corre al redimensionar: la capa tiene
    // que crecer con el lienzo. Si no cambió nada, sale sin tocarla.
    drawPlayheadRef.current();
  }, [notes, pattern, channel, ring, channelId, selection, laneMode, peers, scrollX, zoomX, hasKey, scaleRoot, scale, showGhosts, ghostChannels, project.timeSig, project.tempo, beatToX, keyToY, tokenReader, rows, rowH, scrollY, drumView, snapStep]);

  useEffect(() => {
    draw();
  }, [draw]);

  // Parar, cambiar de modo o de patrón mueve (o quita) el cursor sin
  // repintar la rejilla: solo su capa.
  useEffect(() => {
    drawPlayhead();
  }, [drawPlayhead]);

  // Mientras suena en modo PAT: cada fotograma mueve SOLO la capa del cursor.
  // La rejilla entera se repinta únicamente si el búfer quedó viejo (cambio
  // de dpr al pasar la ventana a otra pantalla), que antes curaba este mismo
  // bucle. En SONG no hay cursor que mover y el bucle ni arranca (antes
  // repintaba todo en cada fotograma igual).
  useEffect(() => {
    if (!pianoRollPlayheadVisible(playing, playMode)) return;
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
      if (pianoRollFrameWork(stale) === 'full') draw();
      else drawPlayhead();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, playMode, draw, drawPlayhead]);

  // Con el transporte parado nada repinta solo: el dpr y las fuentes web que
  // terminan de cargar se escuchan (`canvas-env.ts`).
  useEffect(
    () => watchCanvasEnvironment(wrapRef.current?.ownerDocument.defaultView ?? window, draw),
    [draw],
  );

  useEffect(() => {
    const onResize = () => {
      // Recién abierto y sin tocar, el tamaño de verdad puede llegar ahora (una
      // ventana que se coloca, una pestaña de atrás): el sitio se recalcula.
      if (placed.current === 'pending' || placed.current === wheelView.current.notes) placeView();
      draw();
    };
    window.addEventListener('resize', onResize);
    // Las ventanas internas se redimensionan sin un `resize` de window: sin
    // observar el wrap, el bitmap se quedaba con el tamaño viejo y la franja
    // nueva era zona muerta hasta la siguiente edición.
    const wrap = wrapRef.current;
    const observer = typeof ResizeObserver !== 'undefined' && wrap
      ? new ResizeObserver(onResize)
      : null;
    if (wrap) observer?.observe(wrap);
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, [draw, placeView]);

  // ── Interacción ───────────────────────────────────────────────────────────

  const commitGesture = useCallback(() => {
    const d = drag.current;
    const g = ghost.current;
    drag.current = null;
    if (!d || !g || !activePatternId || !channelId) {
      ghost.current = null;
      draw();
      return;
    }
    const patches = [];
    for (const [id, after] of g) {
      const before = d.orig.get(id);
      if (!before) continue;
      if (
        before.start !== after.start ||
        before.key !== after.key ||
        before.duration !== after.duration ||
        before.velocity !== after.velocity ||
        (before.pan ?? 0) !== (after.pan ?? 0)
      ) {
        patches.push({
          id,
          start: after.start,
          key: after.key,
          duration: after.duration,
          velocity: after.velocity,
          pan: after.pan ?? 0,
        });
      }
    }
    ghost.current = null;
    if (patches.length > 0) {
      store.dispatch(
        { type: 'patchNotes', patternId: activePatternId, channelId, patches },
        {
          label:
            d.mode === 'resize'
              ? tr('Redimensionar notas', 'Resize notes')
              : d.mode === 'velocity'
                ? laneMode === 'pan'
                  ? tr('Pan por nota', 'Note pan')
                  : 'Velocity'
                : tr('Mover notas', 'Move notes'),
        },
      );
    } else {
      draw();
    }
  }, [activePatternId, channelId, laneMode, draw]);

  /** Pincel: pinta la celda (fila, beat) bajo el puntero si está libre. */
  const paintAt = useCallback(
    (x: number, y: number) => {
      const d = drag.current;
      if (!d || d.mode !== 'paint' || !d.painted) return;
      const rawKey = yToKey(y);
      if (rawKey < 0 || rawKey >= KEYS) return;
      const key = scaleLock && !drumView ? snapToScale(rawKey) : rawKey;
      const start = Math.max(0, Math.floor(xToBeat(x) / brushStep) * brushStep);
      const cell = `${key}:${start}`;
      if (cell === d.lastCell) return;
      d.lastCell = cell;
      // Ni encima de lo que ya había ni encima de lo recién pintado.
      if (occupied(notes, key, start) || occupied(d.painted, key, start)) return;
      d.painted.push({
        id: newId(),
        start,
        duration: lastDuration,
        key,
        velocity: 0.8,
        pan: 0,
        slide: slideMode,
      });
      if (channelIndex >= 0 && key !== d.lastPreviewKey) {
        if (d.lastPreviewKey !== undefined) previewNote(channelIndex, d.lastPreviewKey, false);
        previewNote(channelIndex, key, true);
        d.lastPreviewKey = key;
      }
      draw();
    },
    [notes, yToKey, xToBeat, brushStep, lastDuration, slideMode, scaleLock, snapToScale, channelIndex, draw, drumView],
  );

  /** Pincel-borrador: marca la nota bajo el puntero (se borran todas al soltar). */
  const eraseAt = useCallback(
    (x: number, y: number) => {
      const d = drag.current;
      if (!d || d.mode !== 'erase' || !d.erased) return;
      const hit = noteAt(x, y);
      if (hit && !d.erased.has(hit.note.id)) {
        d.erased.add(hit.note.id);
        draw();
      }
    },
    [noteAt, draw],
  );

  // Declarado ANTES de `onPointerDown` a propósito: éste la llama (lane de
  // velocity/pan) y necesita tenerla en sus deps para no quedarse con una
  // cerradura vieja de `laneMode`/`selection` — y una `const` no puede
  // aparecer en el array de deps de un hook declarado más arriba.
  const applyVelocityAt = useCallback(
    (x: number, y: number, canvasH: number) => {
      const g = ghost.current;
      if (!g) return;
      const beat = xToBeat(x);
      // Ajusta las seleccionadas; sin selección (o con ids muertos), la más cercana en X.
      let targets = selection.size > 0
        ? [...g.values()].filter((n) => selection.has(n.id))
        : [];
      if (targets.length === 0) {
        targets = [...g.values()]
          .sort((a, b) => Math.abs(a.start - beat) - Math.abs(b.start - beat))
          .slice(0, 1);
      }
      if (laneMode === 'velocity') {
        const vel = Math.min(1, Math.max(0.05, (canvasH - y - 4) / (VEL_LANE_H - 10)));
        for (const t of targets) g.set(t.id, { ...t, velocity: vel });
      } else {
        const raw = ((canvasH - y - 4) / (VEL_LANE_H - 10)) * 2 - 1;
        const pan = Math.min(1, Math.max(-1, raw));
        for (const t of targets) g.set(t.id, { ...t, pan });
      }
      draw();
    },
    [selection, laneMode, xToBeat, draw],
  );

  /** El menú de las notas: dónde está abierto y, sin punto, de qué botón cuelga. */
  const [noteMenuAt, setNoteMenuAt] = useState<{ anchor: Element; at?: { x: number; y: number } } | null>(null);
  /** Habla de lo elegido: si la nota no lo estaba, pasa a ser ella. */
  const openNoteMenu = useCallback((at: { x: number; y: number }, anchor: Element, noteId?: string) => {
    if (noteId) setSelection((sel) => (sel.has(noteId) ? sel : new Set([noteId])));
    setNoteMenuAt({ anchor, at });
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas || !activePatternId || !channelId || channelIndex < 0) return;
      capturePointer(canvas, e.pointerId);
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const gridH = rect.height - VEL_LANE_H;

      // Botón derecho: borrar. Va ANTES del carril de velocity porque el clic
      // derecho dentro de ese carril cambiaba la velocity de la nota en vez de
      // borrarla. Con el pincel, arrastrando (todo en un undo).
      // Mayús+clic derecho: el menú de esa nota. A secas borra, como en FL.
      if (e.button === 2 && e.shiftKey) {
        const at = noteAt(x, y);
        if (at) openNoteMenu({ x: e.clientX, y: e.clientY }, canvas, at.note.id);
        return;
      }
      if (e.button === 2) {
        if (tool === 'brush') {
          drag.current = {
            mode: 'erase',
            startX: x,
            startY: y,
            orig: new Map(),
            erased: new Set(),
            moved: false,
          };
          eraseAt(x, y);
          return;
        }
        const hit = noteAt(x, y);
        if (hit) {
          const ids = grabbedNotes(notes, selection, hit.note).map((n) => n.id);
          store.dispatch(
            { type: 'removeNotes', patternId: activePatternId, channelId, noteIds: ids },
            { label: tr(`Borrar ${ids.length} nota(s)`, `Delete ${ids.length} note(s)`) },
          );
          setSelection(new Set());
        }
        return;
      }
      if (e.button !== 0) return;

      // Velocity lane (solo botón izquierdo: ver arriba).
      if (y >= gridH) {
        const orig = new Map(notes.map((n) => [n.id, { ...n }]));
        drag.current = { mode: 'velocity', startX: x, startY: y, orig, moved: false };
        ghost.current = new Map(orig);
        applyVelocityAt(x, y, rect.height);
        return;
      }

      // Ctrl+arrastre sigue siendo el marquee, también con pincel o corte.
      if (e.ctrlKey && tool !== 'draw') {
        drag.current = { mode: 'marquee', startX: x, startY: y, orig: new Map(), moved: false, marqueeEnd: { x, y } };
        return;
      }

      // Cortar: la línea se dibuja mientras arrastras y parte al soltar.
      if (tool === 'slice') {
        drag.current = {
          mode: 'slice',
          startX: x,
          startY: y,
          orig: new Map(),
          moved: false,
          marqueeEnd: { x, y },
        };
        return;
      }

      // Pincel: notas seguidas mientras arrastras (respetando snap y duración).
      if (tool === 'brush') {
        drag.current = {
          mode: 'paint',
          startX: x,
          startY: y,
          orig: new Map(),
          painted: [],
          moved: false,
        };
        setSelection(new Set());
        paintAt(x, y);
        return;
      }

      const hit = noteAt(x, y);
      if (hit) {
        // Selección
        let sel = new Set(selection);
        if (e.shiftKey) {
          if (sel.has(hit.note.id)) sel.delete(hit.note.id);
          else sel.add(hit.note.id);
        } else if (!sel.has(hit.note.id)) {
          sel = new Set([hit.note.id]);
        }
        setSelection(sel);
        const affected = notes.filter((n) => sel.has(n.id));
        const orig = new Map(affected.map((n) => [n.id, { ...n }]));
        ghost.current = new Map(affected.map((n) => [n.id, { ...n }]));
        drag.current = {
          mode: hit.edge ? 'resize' : 'move',
          startX: x,
          startY: y,
          orig,
          grabbedId: hit.note.id,
          moved: false,
        };
        previewNote(channelIndex, hit.note.key, true);
        drag.current.lastPreviewKey = hit.note.key;
        return;
      }

      if (e.ctrlKey) {
        // Marquee
        drag.current = { mode: 'marquee', startX: x, startY: y, orig: new Map(), moved: false, marqueeEnd: { x, y } };
        return;
      }

      // Crear nota (o acorde completo si el stamp está activo)
      const start = doSnap(xToBeat(x));
      // Con bloqueo a escala la fundamental se ajusta primero; los intervalos
      // del acorde NO se reajustan (se apilan tal cual desde ahí).
      const rawKey = yToKey(y);
      // Debajo del último carril no hay fila: ahí no se crea nada.
      if (rawKey < 0) return;
      const key = scaleLock && !drumView ? snapToScale(rawKey) : rawKey;
      // Un acorde en los carriles de batería serían golpes en piezas al azar.
      const chordDef = drumView ? undefined : CHORDS[chordIdx];
      const created: Note[] = [];
      if (chordDef?.intervals) {
        // Stamp de acorde: todas las notas en UN dispatch (undo limpio).
        const keys = [...new Set(chordDef.intervals.map((iv) => Math.min(KEYS - 1, Math.max(0, key + iv))))];
        for (const k of keys) {
          created.push({ id: newId(), start, duration: lastDuration, key: k, velocity: 0.8, pan: 0, slide: slideMode });
        }
        store.dispatch(
          { type: 'addNotes', patternId: activePatternId, channelId, notes: created },
          { label: tr(`Acorde ${chordDef.label} en ${midiNoteName(key)}`, `${chordDef.label} chord on ${midiNoteName(key)}`) },
        );
      } else {
        created.push({ id: newId(), start, duration: lastDuration, key, velocity: 0.8, pan: 0, slide: slideMode });
        store.dispatch(
          { type: 'addNotes', patternId: activePatternId, channelId, notes: created },
          { label: tr(`Nota ${midiNoteName(key)}`, `Note ${midiNoteName(key)}`) },
        );
      }
      setSelection(new Set(created.map((n) => n.id)));
      // Gesto de dibujo, como en FL: el arrastre que sigue decide qué hace.
      // Si va en horizontal, ESTIRA la nota recién puesta (y esa duración
      // queda de plantilla para las siguientes); si va en vertical, la mueve.
      // Se resuelve en `onPointerMove` con el primer movimiento que pase del
      // umbral, y a partir de ahí el modo ya no cambia.
      const orig = new Map(created.map((n) => [n.id, { ...n }]));
      ghost.current = new Map(created.map((n) => [n.id, { ...n }]));
      drag.current = {
        mode: 'create',
        startX: x,
        startY: y,
        orig,
        createdId: created[0]!.id,
        grabbedId: created[0]!.id,
        moved: false,
        lastPreviewKey: key,
      };
      previewNote(channelIndex, key, true);
    },
    // `applyVelocityAt` faltaba en la lista original. Ojo con el porqué, que la
    // verificación de la v3.7 corrigió: NO producía un fallo visible. `laneMode`
    // no puede cambiar sin recrear `draw` → `paintAt` → este manejador, y
    // `paintAt` ya estaba listado, así que la cerradura nunca llegaba a ser vieja.
    // Se lista igual porque esa cobertura es ACCIDENTAL: el día que `paintAt`
    // deje de arrastrar `draw`, el bug aparece de verdad y nadie se entera.
    [openNoteMenu, activePatternId, channelId, channelIndex, notes, selection, noteAt, doSnap, xToBeat, yToKey, lastDuration, slideMode, scaleLock, snapToScale, chordIdx, tool, paintAt, eraseAt, applyVelocityAt, drumView],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      // Presencia: dónde está nuestro cursor (throttled; no-op sin sesión).
      reportActivity(channel ? `Piano Roll · ${channel.name}` : 'Piano Roll', {
        beat: xToBeat(x),
        key: yToKey(y),
      });

      const d = drag.current;
      if (!d) {
        // Sin gesto: el cursor delata qué haría un clic aquí — el tirador del
        // borde derecho estira la nota, el cuerpo la mueve.
        if (tool === 'draw') {
          const over = noteAt(x, y);
          canvas.style.cursor = over ? (over.edge ? 'ew-resize' : 'move') : '';
        } else if (canvas.style.cursor !== '') {
          canvas.style.cursor = '';
        }
        return;
      }
      d.moved = true;

      // Gesto de dibujo recién empezado: el primer movimiento que pase del
      // umbral decide si se estira (horizontal, como el arrastre de FL) o se
      // mueve (vertical). Una vez decidido, el modo se queda fijo.
      if (d.mode === 'create') {
        const dx = x - d.startX;
        const dy = y - d.startY;
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
        d.mode = Math.abs(dx) >= Math.abs(dy) ? 'resize' : 'move';
      }

      if (d.mode === 'velocity') {
        applyVelocityAt(x, y, rect.height);
        return;
      }
      if (d.mode === 'paint') {
        paintAt(x, y);
        return;
      }
      if (d.mode === 'erase') {
        eraseAt(x, y);
        return;
      }
      if (d.mode === 'marquee' || d.mode === 'slice') {
        d.marqueeEnd = { x, y };
        draw();
        return;
      }
      const g = ghost.current;
      if (!g) return;
      if (d.mode === 'move') {
        // Clamp de GRUPO: el delta se limita para que NINGUNA nota cruce los
        // bordes (beat 0 o el rango de teclas). Así la selección entera se
        // frena en bloque y conserva las posiciones relativas, en vez de que
        // cada nota se clave en el borde y se apilen unas sobre otras.
        let minStart = Infinity;
        for (const orig of d.orig.values()) {
          if (orig.start < minStart) minStart = orig.start;
        }
        const dBeat = Math.max(-minStart, (x - d.startX) / zoomX);
        // En FILAS, no en semitonos: así el mismo arrastre vale para el
        // teclado (una fila = un semitono) y para los carriles de batería
        // (una fila = la pieza de al lado, aunque su tecla esté lejos).
        const keysNow = [...d.orig.values()].map((n) => n.key);
        const dRow = clampRowDelta(rowOf, rows.length, keysNow, yToRow(y) - yToRow(d.startY));
        let previewKey: number | undefined;
        for (const [id, orig] of d.orig) {
          const start = doSnap(orig.start + dBeat, snap === null);
          let key = keyByRows(rows, rowOf, orig.key, dRow);
          // Bloqueo a escala: solo si hay movimiento vertical (dRow !== 0);
          // arrastrar en horizontal no toca la key. En carriles no hay escala.
          if (scaleLock && !drumView && dRow !== 0) key = snapToScale(key);
          g.set(id, { ...orig, start, key });
          // Suena la nota que tienes agarrada; sin ella, la primera que pase.
          if (id === d.grabbedId || previewKey === undefined) previewKey = key;
        }
        if (previewKey !== undefined && previewKey !== d.lastPreviewKey && channelIndex >= 0) {
          if (d.lastPreviewKey !== undefined) previewNote(channelIndex, d.lastPreviewKey, false);
          previewNote(channelIndex, previewKey, true);
          d.lastPreviewKey = previewKey;
        }
      } else if (d.mode === 'resize') {
        // El MISMO delta para toda la selección, medido sobre la nota
        // agarrada (como FL). Antes cada nota acababa en el cursor: estirar
        // una fila de hats dejaba la primera larga y el resto en el mínimo.
        const grabbed = (d.grabbedId ? d.orig.get(d.grabbedId) : undefined) ?? d.orig.values().next().value;
        if (grabbed) {
          const end = doSnap(xToBeat(x), false);
          const durations = resizeDurations(d.orig, grabbed.start + grabbed.duration, end, snapStep ?? 0.05);
          for (const [id, orig] of d.orig) g.set(id, { ...orig, duration: durations.get(id) ?? orig.duration });
        }
      }
      draw();
    },
    [zoomX, yToKey, yToRow, rows, rowOf, drumView, doSnap, snap, snapStep, scaleLock, snapToScale, xToBeat, draw, applyVelocityAt, paintAt, eraseAt, channelIndex, channel, tool, noteAt],
  );

  const onPointerUp = useCallback(() => {
    const d = drag.current;
    if (!d) return;
    if (d.lastPreviewKey !== undefined && channelIndex >= 0) {
      previewNote(channelIndex, d.lastPreviewKey, false);
    }

    // Pincel: todo lo pintado entra en UN solo addNotes (un paso de undo).
    if (d.mode === 'paint') {
      drag.current = null;
      const painted = d.painted ?? [];
      if (painted.length > 0 && activePatternId && channelId) {
        store.dispatch(
          { type: 'addNotes', patternId: activePatternId, channelId, notes: painted },
          { label: tr(`Pintar ${painted.length} nota(s)`, `Paint ${painted.length} note(s)`) },
        );
        setSelection(new Set(painted.map((n) => n.id)));
      } else {
        draw();
      }
      return;
    }

    // Pincel-borrador: un solo removeNotes con todo lo que tocó el arrastre.
    if (d.mode === 'erase') {
      drag.current = null;
      const ids = [...(d.erased ?? [])];
      if (ids.length > 0 && activePatternId && channelId) {
        store.dispatch(
          { type: 'removeNotes', patternId: activePatternId, channelId, noteIds: ids },
          { label: tr(`Borrar ${ids.length} nota(s)`, `Delete ${ids.length} note(s)`) },
        );
        setSelection(new Set());
      } else {
        draw();
      }
      return;
    }

    // Cortar: cabezas acortadas + colas nuevas en UN batch (un paso de undo).
    if (d.mode === 'slice') {
      drag.current = null;
      const end = d.marqueeEnd ?? { x: d.startX, y: d.startY };
      const cuts = sliceCuts(
        notes,
        { x0: d.startX, y0: d.startY, x1: end.x, y1: end.y },
        (key) => keyToY(key) + rowH / 2,
        xToBeat,
      );
      const { patches, tails } = applySliceCuts(cuts);
      if (patches.length > 0 && activePatternId && channelId) {
        const label = tr(`Cortar ${patches.length} nota(s)`, `Slice ${patches.length} note(s)`);
        store.dispatch(
          {
            type: 'batch',
            label,
            commands: [
              { type: 'patchNotes', patternId: activePatternId, channelId, patches },
              { type: 'addNotes', patternId: activePatternId, channelId, notes: tails },
            ],
          },
          { label },
        );
        setSelection(new Set(tails.map((n) => n.id)));
      } else {
        draw();
      }
      return;
    }

    if (d.mode === 'marquee') {
      const end = d.marqueeEnd ?? { x: d.startX, y: d.startY };
      const b0 = xToBeat(Math.min(d.startX, end.x));
      const b1 = xToBeat(Math.max(d.startX, end.x));
      const k0 = yToKey(Math.max(d.startY, end.y));
      const k1 = yToKey(Math.min(d.startY, end.y));
      const sel = new Set<string>();
      for (const n of notes) {
        if (n.start + n.duration > b0 && n.start < b1 && n.key >= k0 && n.key <= k1) sel.add(n.id);
      }
      setSelection(sel);
      drag.current = null;
      ghost.current = null;
      draw();
      return;
    }
    // Recuerda la última duración usada al redimensionar
    if (d.mode === 'resize' && ghost.current) {
      const grabbed = (d.grabbedId ? ghost.current.get(d.grabbedId) : undefined) ?? [...ghost.current.values()][0];
      if (grabbed) setLastDuration(grabbed.duration);
    }
    commitGesture();
  }, [activePatternId, channelId, channelIndex, notes, xToBeat, yToKey, keyToY, rowH, draw, commitGesture]);

  /** Dice la fuerza junto a la nota mientras la cambia la rueda. */
  const velocityBubble = useRef<BubbleOwner | null>(null);
  useEffect(
    () => () => {
      if (velocityBubble.current) bubble.drop(velocityBubble.current);
    },
    [],
  );

  /** Alt+rueda sobre una nota: su fuerza; si es de las elegidas, la de todas. */
  const nudgeVelocity = useCallback(
    (hit: Note, by: number) => {
      if (!activePatternId || !channelId) return;
      const before = grabbedNotes(notes, selection, hit);
      const after = shiftVelocity(before, by);
      editNotes(
        { patternId: activePatternId, channelId },
        before,
        after,
        tr('Fuerza de las notas', 'Note velocity'),
        `velocity:${activePatternId}:${channelId}:${before.map((n) => n.id).join()}`,
      );
      const velocity = formatPercent(after.find((n) => n.id === hit.id)!.velocity);
      const owner: BubbleOwner = {
        box: () => {
          const { left, top } = canvasRef.current!.getBoundingClientRect();
          const x = left + Math.max(0, beatToX(hit.start));
          const y = top + keyToY(hit.key);
          return { left: x, right: x + Math.max(3, hit.duration * zoomX), top: y, bottom: y + rowH };
        },
        anchor: () => canvasRef.current,
        content: () => ({ name: before.length > 1 ? tr(`${before.length} notas`, `${before.length} notes`) : undefined, text: velocity }),
        full: () => ({ name: '', text: velocity }),
        readOnly: true,
        commit: () => false,
        focus: () => {},
      };
      velocityBubble.current = owner;
      bubble.nudge(owner);
    },
    [activePatternId, channelId, notes, selection, beatToX, keyToY, zoomX, rowH],
  );

  const onWheel = useCallback(
    (e: React.WheelEvent) => {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const hit = e.altKey && !e.ctrlKey ? noteAt(e.clientX - rect.left, e.clientY - rect.top) : null;
      if (hit) {
        nudgeVelocity(hit.note, wheelVelocity(e));
        return;
      }
      // Zoom anclado al puntero y desplazamientos por la magnitud del evento,
      // `deltaX` del trackpad incluido (`canvas/wheel.ts`, 03-H8).
      const intent = wheelIntent(e);
      const v = wheelView.current;
      if (intent.kind === 'zoom') {
        const px = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        moveView(zoomAnchored(v.zoom, v.scrollX, px, intent.factor, ZOOM_MIN, ZOOM_MAX));
        return;
      }
      // El tope sale del alto MEDIDO del teclado, no de 200 px fijos: con una
      // ventana alta no se llegaba a las teclas graves, y con una baja se
      // pasaba del final.
      const max = Math.max(0, v.rowOf.size * v.rowH - Math.max(1, rect.height - VEL_LANE_H));
      moveView({
        scrollX: Math.max(0, v.scrollX + intent.dxPx / v.zoom),
        scrollY: Math.min(max, Math.max(0, v.scrollY + intent.dyPx)),
      });
    },
    [moveView, noteAt, nudgeVelocity],
  );

  // ── Selección: borrar, duplicar, seleccionar todo y portapapeles ──────────
  //
  // Salen como callbacks y no sueltos dentro del keydown porque los usan tres
  // sitios: el teclado de aquí, los atajos globales y el menú Editar (que pide
  // estas mismas acciones al editor que tenga el turno).

  const selectedNotes = useCallback(
    () => notes.filter((n) => selection.has(n.id)),
    [notes, selection],
  );

  const deleteSelection = useCallback(() => {
    if (!activePatternId || !channelId || selection.size === 0) return;
    store.dispatch(
      { type: 'removeNotes', patternId: activePatternId, channelId, noteIds: [...selection] },
      { label: tr(`Borrar ${selection.size} nota(s)`, `Delete ${selection.size} note(s)`) },
    );
    setSelection(new Set());
  }, [activePatternId, channelId, selection]);

  const duplicateSelection = useCallback(() => {
    if (!activePatternId || !channelId || !pattern || selection.size === 0) return;
    const sel = selectedNotes();
    if (sel.length === 0) return;
    const bar = beatsInBar(project.timeSig);
    const shift = duplicateShift(sel, bar);
    const clones = sel.map((n) => ({ ...n, id: newId(), start: n.start + shift }));
    const label = tr('Duplicar selección', 'Duplicate selection');
    const commands: Command[] = [{ type: 'addNotes', patternId: activePatternId, channelId, notes: clones }];
    // Como la máquina de riffs: si la copia cae fuera, el patrón crece hasta ella.
    const length = lengthToFit(clones, pattern.length, bar);
    if (length !== null) commands.push({ type: 'patchPattern', patternId: activePatternId, patch: { length } });
    store.dispatch({ type: 'batch', label, commands }, { label });
    setSelection(new Set(clones.map((c) => c.id)));
  }, [activePatternId, channelId, pattern, project.timeSig, selection, selectedNotes]);

  /**
   * Flechas con notas seleccionadas (03-H11): ← → un paso de rejilla en el
   * tiempo (Mayús = un cuarto de paso), ↑ ↓ un semitono (Mayús = octava). Con
   * el bloqueo a escala, ↑ ↓ saltan al siguiente grado de la escala de la
   * nota más grave, y el resto del grupo se mueve con ella. Un paso de undo
   * por pulsación.
   */
  const nudgeSelection = useCallback(
    (dir: 'left' | 'right' | 'up' | 'down', fine: boolean) => {
      if (!activePatternId || !channelId || selection.size === 0) return;
      let patches;
      let label;
      if (dir === 'left' || dir === 'right') {
        const step = (snapStep ?? 0.25) / (fine ? 4 : 1);
        patches = nudgeStartPatches(notes, selection, dir === 'left' ? -step : step);
        label = tr('Mover notas', 'Move notes');
      } else {
        const sign = dir === 'up' ? 1 : -1;
        let semis = fine ? 12 * sign : sign;
        if (!fine && scaleLock) {
          const sel = notes.filter((n) => selection.has(n.id));
          const low = Math.min(...sel.map((n) => n.key));
          for (let d = 1; d <= 12; d++) {
            if (inScale(low + d * sign, scaleRoot, scale)) {
              semis = d * sign;
              break;
            }
          }
        }
        if (drumView) {
          // En carriles, ↑ ↓ pasan a la pieza de al lado (una fila).
          const sel = notes.filter((n) => selection.has(n.id));
          const dRow = clampRowDelta(rowOf, rows.length, sel.map((n) => n.key), -sign);
          patches = dRow === 0 ? [] : sel.map((n) => ({ id: n.id, key: keyByRows(rows, rowOf, n.key, dRow) }));
        } else {
          patches = shiftKeyPatches(notes, selection, semis, KEYS - 1);
        }
        label = Math.abs(semis) === 12
          ? sign > 0 ? tr('Subir octava', 'Octave up') : tr('Bajar octava', 'Octave down')
          : tr('Transponer', 'Transpose');
      }
      if (patches.length === 0) return;
      store.dispatch({ type: 'patchNotes', patternId: activePatternId, channelId, patches }, { label });
    },
    [activePatternId, channelId, selection, notes, snapStep, scaleLock, scaleRoot, scale, drumView, rows, rowOf],
  );

  const selectAllNotes = useCallback(() => {
    setSelection(new Set(notes.map((n) => n.id)));
  }, [notes]);

  /** Copiar (y cortar): lo copiado se normaliza al beat 0 en el portapapeles. */
  const copySelection = useCallback(
    (cut: boolean) => {
      if (!activePatternId || !channelId) return;
      const sel = selectedNotes();
      const payload = packNotes(sel, channel?.name ?? '');
      if (payload === null) return;
      setClipboard(payload);
      if (!cut) return;
      store.dispatch(
        { type: 'removeNotes', patternId: activePatternId, channelId, noteIds: sel.map((n) => n.id) },
        { label: tr(`Cortar ${sel.length} nota(s)`, `Cut ${sel.length} note(s)`) },
      );
      setSelection(new Set());
    },
    [activePatternId, channelId, channel, selectedNotes],
  );

  /**
   * Pega en el caret (el playhead dentro del patrón), con el snap vigente.
   *
   * El caret es global y avanza con la canción, así que se le aplica el módulo
   * de la longitud del patrón: es exactamente la línea que el Piano Roll pinta,
   * y pegar donde se ve la línea es lo único que no sorprende.
   */
  const pasteClipboard = useCallback(() => {
    if (!activePatternId || !channelId) return;
    const payload = readClipboard();
    if (payload === null || payload.kind !== 'notes') return;
    const patLen = Math.max(1, pattern?.length ?? 4);
    const fresh = unpackNotes(payload, doSnap(useUiStore.getState().positionBeats % patLen));
    if (fresh.length === 0) return;
    store.dispatch(
      { type: 'addNotes', patternId: activePatternId, channelId, notes: fresh },
      { label: tr(`Pegar ${fresh.length} nota(s)`, `Paste ${fresh.length} note(s)`) },
    );
    setSelection(new Set(fresh.map((n) => n.id)));
  }, [activePatternId, channelId, pattern, doSnap]);

  // El menú Editar y los atajos globales preguntan por aquí. Se registra un
  // PROVEEDOR (no el objeto) para que siempre lean la selección de ahora.
  const editActionsRef = useRef({
    selectionCount: 0,
    accepts: 'notes' as const,
    noun: 'notas',
    copy: () => {},
    cut: () => {},
    paste: () => {},
    duplicate: () => {},
    selectAll: () => {},
    remove: () => {},
  });
  editActionsRef.current = {
    selectionCount: pattern && channel ? selection.size : 0,
    accepts: 'notes',
    noun: 'notas',
    copy: () => copySelection(false),
    cut: () => copySelection(true),
    paste: pasteClipboard,
    duplicate: duplicateSelection,
    selectAll: selectAllNotes,
    remove: deleteSelection,
  };
  useEffect(() => registerEditActions('pianoRoll', () => editActionsRef.current), []);

  // Teclado: Supr borra selección; Ctrl+B duplica
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!activePatternId || !channelId) return;
      const target = e.target as HTMLElement;
      // Si el foco está en un campo de texto (p. ej. el textarea de Notas del
      // proyecto), estas teclas son para escribir: Ctrl+A seleccionaría todas
      // las notas y Supr las borraría sin que el usuario mire el Piano Roll.
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      )
        return;
      // El Piano Roll tiene los mismos atajos que la Playlist y los dos están
      // abiertos casi siempre: solo responde el editor ACTIVO. Sin esto, un
      // Supr con selección en los dos borraba clips y notas a la vez.
      if (activeEditTarget() !== 'pianoRoll') return;
      // Supr A SECAS borra las notas; con Ctrl+Shift es el atajo global de
      // borrar el patrón (useShortcuts) y aquí no se toca la selección.
      if (e.code === 'Delete' && !e.ctrlKey && !e.shiftKey && !e.altKey && selection.size > 0) {
        e.preventDefault();
        deleteSelection();
      }
      if (e.ctrlKey && e.code === 'KeyB' && selection.size > 0) {
        e.preventDefault();
        duplicateSelection();
      }
      if (e.ctrlKey && e.code === 'KeyA') {
        e.preventDefault();
        selectAllNotes();
      }
      if (e.code === 'Escape') {
        // Soltar la selección vuelve a dejar el carril de velocity y las
        // herramientas en «todo el patrón», que es su estado sin selección.
        setSelection(new Set());
      }
      // Flechas: mover la selección (Ctrl+Mayús+↑/↓ sigue siendo el atajo de
      // octava del otro manejador; aquí solo sin Ctrl ni Alt).
      // (Un menú abierto que ya consumió la flecha la marca como usada.)
      if (!e.defaultPrevented && !e.ctrlKey && !e.altKey && !e.metaKey && selection.size > 0) {
        const dir =
          e.code === 'ArrowLeft' ? 'left'
            : e.code === 'ArrowRight' ? 'right'
              : e.code === 'ArrowUp' ? 'up'
                : e.code === 'ArrowDown' ? 'down'
                  : null;
        if (dir) {
          e.preventDefault();
          nudgeSelection(dir, e.shiftKey);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, activePatternId, channelId, deleteSelection, duplicateSelection, selectAllNotes, nudgeSelection]);

  // Cambiar de patrón o de canal invalida la selección: eran ids de OTRO sitio.
  // Sin esto, `affectedNoteIds` no encontraba ninguna viva y devolvía todas las
  // del patrón nuevo, así que «Cuantizar»/«8va» actuaban sobre el patrón entero
  // mientras el menú decía «lo seleccionado».
  // Y la herramienta que estuviera abierta se queda como se oía: su panel ya no
  // hablaría de lo que se ve.
  useEffect(() => {
    setSelection(new Set());
    session.current = null;
    setRollAt(null);
    setPanel((open) => (open === 'riff' ? open : null));
  }, [activePatternId, channelId]);

  // ── Herramientas de la toolbar ────────────────────────────────────────────

  // La regla —a qué notas afecta un botón de la toolbar, y qué parche produce—
  // vive en `note-tools.ts`, sin React delante y con sus tests. Aquí queda el
  // cableado: leer el estado, llamar, despachar.
  const affectedIds = useCallback(
    () => affectedNoteIds(notes, selection),
    [selection, notes],
  );
  const affected = useCallback(() => {
    const ids = new Set(affectedIds());
    return notes.filter((n) => ids.has(n.id));
  }, [affectedIds, notes]);

  const quantize = useCallback(() => {
    // Con snap magnético la Q cuantiza a la rejilla fija (snapStep = 0.25).
    if (!activePatternId || !channelId || snapStep === null) return;
    const patches = quantizePatches(notes, new Set(affectedIds()), snapStep);
    store.dispatch(
      { type: 'patchNotes', patternId: activePatternId, channelId, patches },
      { label: tr('Cuantizar', 'Quantize') },
    );
  }, [activePatternId, channelId, snapStep, notes, affectedIds]);

  const transpose = useCallback(
    (semis: number) => {
      if (!activePatternId || !channelId) return;
      const patches = transposePatches(notes, new Set(affectedIds()), semis, KEYS - 1);
      store.dispatch(
        { type: 'patchNotes', patternId: activePatternId, channelId, patches },
        { label: semis > 0 ? tr('Subir octava', 'Octave up') : tr('Bajar octava', 'Octave down') },
      );
    },
    [activePatternId, channelId, notes, affectedIds],
  );

  /** Slide en lo elegido; sin nada elegido, en lo que se dibuje a partir de ahora. */
  const toggleSlide = useCallback(() => {
    if (!activePatternId || !channelId) return;
    if (selection.size === 0) {
      setSlideMode((on) => !on);
      return;
    }
    const sel = notes.filter((n) => selection.has(n.id));
    const allSlide = sel.every((n) => n.slide);
    store.dispatch(
      {
        type: 'patchNotes',
        patternId: activePatternId,
        channelId,
        patches: sel.map((n) => ({ id: n.id, slide: !allSlide })),
      },
      { label: allSlide ? tr('Quitar slide', 'Remove slide') : 'Slide' },
    );
  }, [activePatternId, channelId, selection, notes]);

  // ── Herramientas de composición (note-tools de core) ──────────────────────
  // Todas van sobre lo elegido, o sobre todo si no hay nada, en un solo deshacer.

  /** Las notas elegidas pasan a ser las que dejó una herramienta; sin nada elegido, sigue así. */
  const reselect = useCallback((ids: readonly string[]) => {
    setSelection((now) => (now.size > 0 ? new Set(ids) : now));
  }, []);

  const applyTools = useCallback(
    (label: string, transform: (sel: Note[]) => Note[], mergeKey?: string) => {
      if (!activePatternId || !channelId) return;
      const before = affected();
      const after = transform(before);
      if (editNotes({ patternId: activePatternId, channelId }, before, after, label, mergeKey)) reselect(after.map((n) => n.id));
    },
    [activePatternId, channelId, affected, reselect],
  );

  // ── Herramientas con panel: arpegiar, strum y trocear ─────────────────────
  // Se oyen mientras se mueven, y cancelar devuelve las notas (`tool-session.ts`).

  const previewTool = useCallback(
    (label: string, transform: (base: Note[]) => Note[]) => {
      const ids = session.current && previewToolSession(store, session.current, label, transform);
      if (ids) reselect(ids);
    },
    [reselect],
  );

  const closePanel = useCallback(
    (keep: boolean) => {
      const open = session.current;
      session.current = null;
      setPanel(null);
      if (!open || keep) return;
      cancelToolSession(store, open);
      reselect(open.base.map((n) => n.id));
    },
    [reselect],
  );

  const openPanel = useCallback(
    (next: RollPanel) => {
      if (!activePatternId || !channelId || panel === next) return;
      // Pasar de una a otra parte de las notas de antes: no se suman.
      const base = session.current?.base ?? affected();
      closePanel(false);
      session.current = next === 'riff' ? null : openToolSession(activePatternId, channelId, base);
      setPanel(next);
    },
    [activePatternId, channelId, panel, affected, closePanel],
  );

  const doHumanize = useCallback(() => {
    applyTools(tr('Humanizar', 'Humanize'), (sel) =>
      humanize(sel, { timing: 0.03, velocity: 0.1, seed: (Math.random() * 0xffffffff) >>> 0 }),
    );
  }, [applyTools]);

  // En una batería cada pieza va por su lado: un hat no acaba el bombo.
  const doLegato = useCallback(() => applyTools('Legato', (sel) => legato(sel, { perKey: drumView })), [applyTools, drumView]);

  const doGlue = useCallback(() => applyTools(tr('Pegar las notas seguidas', 'Glue adjacent notes'), (sel) => glue(sel)), [applyTools]);

  const doFlam = useCallback(() => {
    const ahead = (FLAM_SECONDS * project.tempo) / 60;
    applyTools('Flam', (sel) => [...sel, ...flam(sel, { ahead, existing: notes })]);
  }, [applyTools, notes, project.tempo]);

  const doRotate = useCallback(
    (dir: -1 | 1) => {
      const length = pattern?.length ?? 0;
      if (length <= 0) return;
      applyTools(
        tr('Girar las notas', 'Rotate the notes'),
        (sel) => rotate(sel, { by: dir * (snapStep ?? 0.25), length }),
        `rotate:${activePatternId}:${channelId}`,
      );
    },
    [applyTools, activePatternId, channelId, pattern, snapStep],
  );

  /**
   * Convierte en acordes las notas seleccionadas (o todas si no hay
   * selección), con el acorde elegido en la toolbar.
   *
   * No pasa por `applyTools`: ese borra y reescribe lo afectado, y aquí las
   * notas originales tienen que quedarse EXACTAMENTE como están —con su id,
   * su velocity y su slide—. Solo se añade lo que falta, así que deshacer
   * quita el acorde y deja la melodía intacta.
   *
   * Con el bloqueo a escala encendido el acorde se arrima a la tonalidad
   * activa: la misma forma sobre grados distintos deja de sonar a copia
   * transportada y empieza a sonar a progresión.
   */
  const applyChord = useCallback((index: number) => {
    if (!activePatternId || !channelId) return;
    const chordDef = CHORDS[index];
    if (!chordDef?.intervals) return;
    const targets = affected();
    if (targets.length === 0) return;
    const added = chordify(targets, {
      intervals: chordDef.intervals,
      maxKey: KEYS - 1,
      existing: notes,
      ...(scaleLock ? { scale, root: scaleRoot } : {}),
    });
    if (added.length === 0) return;
    const label = tr(
      `Acorde ${chordDef.label} en ${targets.length} nota(s)`,
      `${chordDef.label} chord on ${targets.length} note(s)`,
    );
    store.dispatch(
      { type: 'addNotes', patternId: activePatternId, channelId, notes: added },
      { label },
    );
    // La selección pasa a ser el acorde entero (originales + añadidas): lo
    // siguiente que hagas —mover, arpegiar, strum— cae sobre todo el acorde.
    reselect([...targets, ...added].map((n) => n.id));
  }, [activePatternId, channelId, affected, notes, reselect, scaleLock, scale, scaleRoot]);
  const applyChordToSelection = useCallback(() => applyChord(chordIdx), [applyChord, chordIdx]);

  // ── Riff machine ──────────────────────────────────────────────────────────

  /**
   * Vuelca el riff generado en el canal y patrón activos con UN solo paso de
   * undo: borra antes solo si el usuario pidió reemplazar, y si el motivo se
   * sale del patrón lo alarga hasta el compás siguiente (todo en el mismo lote).
   */
  const applyRiff = useCallback(
    (generated: Note[], replace: boolean) => {
      if (!activePatternId || !channelId || !pattern || generated.length === 0) return;
      const commands: Command[] = [];
      if (replace && notes.length > 0) {
        commands.push({
          type: 'removeNotes',
          patternId: activePatternId,
          channelId,
          noteIds: notes.map((n) => n.id),
        });
      }
      commands.push({
        type: 'addNotes',
        patternId: activePatternId,
        channelId,
        notes: generated,
      });
      const end = Math.max(...generated.map((n) => n.start + n.duration));
      const bar = beatsInBar(project.timeSig);
      if (end > pattern.length + 1e-6) {
        commands.push({
          type: 'patchPattern',
          patternId: activePatternId,
          patch: { length: Math.ceil(end / bar) * bar },
        });
      }
      const label = replace ? tr('Máquina de riffs (reemplazar)', 'Riff machine (replace)') : tr('Máquina de riffs', 'Riff machine');
      store.dispatch(
        commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
        { label },
      );
      setSelection(new Set(generated.map((n) => n.id)));
    },
    [activePatternId, channelId, pattern, notes, project.timeSig],
  );

  // ── Redoble ───────────────────────────────────────────────────────────────

  /** Dónde se abrió su panel, si está abierto. */
  const [rollAt, setRollAt] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  const rolled = rollAt ? affected() : [];
  /** Lo más que puede ocupar sin salirse del patrón. */
  const rollRoom = Math.max(0, (pattern?.length ?? 0) - Math.max(0, ...rolled.map((n) => n.start)));

  const openRoll = (button?: Element) => {
    const first = affected().filter((n) => !n.slide)[0];
    const canvas = canvasRef.current;
    if (!first || !canvas) return;
    const box = (button ?? canvas).getBoundingClientRect();
    setRollAt(
      button
        ? { x: box.left, y: box.bottom + 6, anchor: button }
        : { x: box.left + Math.min(box.width - 40, Math.max(0, beatToX(first.start))), y: box.top + Math.min(box.height - 40, Math.max(0, keyToY(first.key) + rowH + 6)), anchor: canvas },
    );
  };

  const changeRoll = (change: RepeatChange) => {
    if (!activePatternId || !channelId) return;
    const ids = new Set(rolled.filter((n) => !n.slide).map((n) => n.id));
    const commands = repeatCommands(activePatternId, channelId, notes, ids, (n) => withRepeat(n, change));
    if (commands.length === 0) return;
    const label = tr('Redoble', 'Roll');
    store.dispatch({ type: 'batch', label, commands }, { label, mergeKey: `roll:${activePatternId}:${channelId}:${[...ids].join()}` });
    const now = store.project.patterns[activePatternId]?.notes[channelId] ?? [];
    const first = now.find((n) => ids.has(n.id));
    if (first) hearRoll(channelIndex, repeatHits(first, now));
  };

  const openRiff = () => (panel === 'riff' ? closePanel(false) : openPanel('riff'));
  /** Lo que hace cada tecla de `roll-keys.ts`. */
  const act: Record<RollKey, () => void> = {
    draw: () => setTool('draw'),
    brush: () => setTool('brush'),
    slice: () => setTool('slice'),
    slide: toggleSlide,
    ghosts: () => setShowGhosts((on) => !on),
    quantize,
    legato: doLegato,
    glue: doGlue,
    flam: doFlam,
    humanize: doHumanize,
    chord: applyChordToSelection,
    'octave-up': () => transpose(12),
    'octave-down': () => transpose(-12),
    'rotate-left': () => doRotate(-1),
    'rotate-right': () => doRotate(1),
    arp: () => openPanel('arp'),
    strum: () => openPanel('strum'),
    chop: () => openPanel('chop'),
    riff: openRiff,
    repeat: () => openRoll(),
    menu: () => {
      const first = affected()[0];
      const canvas = canvasRef.current;
      if (!first || !canvas) return;
      const box = canvas.getBoundingClientRect();
      openNoteMenu(
        {
          x: box.left + Math.min(box.width - 20, Math.max(0, beatToX(first.start))),
          y: box.top + Math.min(box.height - 20, Math.max(0, keyToY(first.key) + rowH)),
        },
        canvas,
      );
    },
  };
  const keys = useEditorKeys(rootRef, ROLL_KEYS, (key, repeat) => {
    if (!activePatternId || !channelId) return false;
    // Con una toma en marcha, Alt+R la para, esté donde esté el ratón (PRO-08).
    if (key === 'humanize' && useRecorderStore.getState().phase !== 'idle') return false;
    if (!repeat || ROLL_REPEATS.has(key)) act[key]();
    return true;
  });

  // ── Paleta (Ctrl+K) ───────────────────────────────────────────────────────
  // Las acciones del Piano Roll salen en la paleta cuando está delante (C-26).
  // Se registra un PROVEEDOR que lee este ref: así la paleta ve la selección y
  // los manejadores de ahora, sin re-registrarse en cada render.
  const paletteRef = useRef<() => PaletteCommand[]>(() => []);
  paletteRef.current = () =>
    pianoRollPaletteCommands(
      { hasSelection: selection.size > 0, lanesAvailable: lanes !== null, lanesShown: drumView },
      {
        toggleSlide,
        quantize,
        transpose,
        toggleLanes: () => setKeyboardFor(drumView ? channelId : null),
        chop: act.chop,
        repeat: act.repeat,
        strum: act.strum,
        humanize: doHumanize,
        arpeggiate: act.arp,
        riff: () => openPanel('riff'),
        duplicate: duplicateSelection,
        selectAll: selectAllNotes,
        legato: doLegato,
        glue: doGlue,
        flam: doFlam,
        rotate: doRotate,
      },
    );
  useEffect(() => registerEditorPaletteProvider('pianoRoll', () => paletteRef.current()), []);

  // ── Minimapa ──────────────────────────────────────────────────────────────
  // Vista completa del patrón con las notas y el rectángulo del viewport;
  // clic o arrastre = centrar la vista en ese punto.

  const miniRef = useRef<HTMLCanvasElement>(null);

  const drawMini = useCallback(() => {
    const canvas = miniRef.current;
    if (!canvas) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    // Aquí el tamaño lo pone el CSS (no se fija `style.width`: la caja es
    // elástica), así que solo se ajusta el búfer, redondeado y con su escala
    // exacta (`backingSize`).
    const size = backingSize(w, h, (canvas.ownerDocument.defaultView ?? window).devicePixelRatio || 1);
    if (canvas.width !== size.width || canvas.height !== size.height) {
      canvas.width = size.width;
      canvas.height = size.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(size.scaleX, 0, 0, size.scaleY, 0, 0);
    const col = tokenReader(canvas);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = col('--pr-lane-bg');
    ctx.fillRect(0, 0, w, h);

    const patLen = pattern?.length ?? 4;
    let minKey = Infinity;
    let maxKey = -Infinity;
    for (const n of notes) {
      if (n.key < minKey) minKey = n.key;
      if (n.key > maxKey) maxKey = n.key;
    }
    if (!Number.isFinite(minKey)) {
      minKey = 48;
      maxKey = 72;
    }
    const span = Math.max(12, maxKey - minKey + 1);
    // Del color del canal, como en la rejilla y en la Playlist.
    ctx.fillStyle = soft && channel ? channel.color : col('--accent-mark');
    for (const n of notes) {
      const x = (n.start / patLen) * w;
      const nw = Math.max(1.5, (n.duration / patLen) * w);
      const y = 2 + (1 - (n.key - minKey) / span) * (h - 6);
      ctx.fillRect(x, y, nw, 2);
    }

    // Viewport actual, acotado a la caja: con un viewport más ancho que el
    // patrón el rectángulo se salía por la derecha y parecía que la vista
    // acababa justo en el borde.
    const viewW = wrapRef.current?.clientWidth ?? 0;
    const v0 = Math.min(w, Math.max(0, (scrollX / patLen) * w));
    const v1 = Math.min(w, Math.max(v0, ((scrollX + viewW / zoomX) / patLen) * w));
    ctx.strokeStyle = col(soft ? '--text-dim' : '--pr-playhead');
    ctx.globalAlpha = 0.8;
    ctx.strokeRect(v0 + 0.5, 0.5, Math.max(6, v1 - v0) - 1, h - 1);
    ctx.globalAlpha = 1;
  }, [notes, pattern, channel, soft, scrollX, zoomX, tokenReader]);

  useEffect(() => {
    drawMini();
  }, [drawMini]);

  // El minimapa es un canvas: su bitmap no sigue el tamaño CSS de la caja.
  useEffect(() => {
    const canvas = miniRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => drawMini());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [drawMini]);

  const onMiniPointer = useCallback(
    (e: React.PointerEvent) => {
      if (e.type === 'pointermove' && (e.buttons & 1) === 0) return;
      const canvas = miniRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const patLen = pattern?.length ?? 4;
      const beat = ((e.clientX - rect.left) / rect.width) * patLen;
      const viewBeats = (wrapRef.current?.clientWidth ?? 0) / zoomX;
      moveView({ scrollX: Math.max(0, beat - viewBeats / 2) });
    },
    [pattern, zoomX, moveView],
  );

  // ── Teclado lateral ───────────────────────────────────────────────────────

  const keyboard = useMemo(() => {
    const keys = [];
    if (drumView && lanes) {
      // Carriles: el nombre de cada pieza (o del one-shot), y un clic la suena.
      for (const lane of lanes) {
        const k = lane.key;
        keys.push(
          <div
            key={k}
            className={`pr-key pr-lane${activeKeys.has(k) ? ' active' : ''}`}
            style={{ height: LANE_H }}
            title={`${lane.label} · ${midiNoteName(k)}`}
            onPointerDown={() => {
              if (channelIndex >= 0) previewNote(channelIndex, k, true);
            }}
            onPointerUp={() => {
              if (channelIndex >= 0) previewNote(channelIndex, k, false);
            }}
            onPointerLeave={() => {
              if (channelIndex >= 0) previewNote(channelIndex, k, false);
            }}
            onPointerCancel={() => {
              if (channelIndex >= 0) previewNote(channelIndex, k, false);
            }}
          >
            <span className="pr-lane-label">{lane.label}</span>
          </div>,
        );
      }
      return keys;
    }
    for (let k = KEYS - 1; k >= 0; k--) {
      const semitone = ((k % 12) + 12) % 12;
      const isBlack = [1, 3, 6, 8, 10].includes(semitone);
      keys.push(
        <div
          key={k}
          className={`pr-key${isBlack ? ' black' : ''}${activeKeys.has(k) ? ' active' : ''}`}
          style={{ height: KEY_H }}
          onPointerDown={() => {
            if (channelIndex >= 0) previewNote(channelIndex, k, true);
          }}
          onPointerUp={() => {
            if (channelIndex >= 0) previewNote(channelIndex, k, false);
          }}
          onPointerLeave={() => {
            if (channelIndex >= 0) previewNote(channelIndex, k, false);
          }}
          onPointerCancel={() => {
            if (channelIndex >= 0) previewNote(channelIndex, k, false);
          }}
        >
          <span className={`pr-key-label${semitone === 0 ? '' : ' on-hover'}`}>{midiNoteName(k)}</span>
        </div>,
      );
    }
    return keys;
  }, [channelIndex, activeKeys, drumView, lanes]);

  if (!pattern || !channel) {
    return (
      <div className="panel-placeholder">
        {tr('Elige un canal en el Channel Rack para abrir su Piano Roll.', 'Pick a channel in the Channel Rack to open its Piano Roll.')}
      </div>
    );
  }

  const picked = notes.filter((n) => selection.has(n.id));
  const barSide = dockSide(
    picked.map((n) => ({ top: keyToY(n.key), bottom: keyToY(n.key) + rowH })),
    0,
    (wrapRef.current?.clientHeight ?? 0) - VEL_LANE_H,
  );

  /** Las notas de la herramienta abierta, como estaban al abrirla. */
  const toolNotes = session.current?.base ?? [];

  return (
    <div
      className="pianoroll"
      ref={rootRef}
      // Tocar el Piano Roll le da el turno de edición: a partir de aquí,
      // Ctrl+C/X/V y el menú Editar hablan de SUS notas, no de los clips.
      onPointerDown={() => claimEditFocus('pianoRoll')}
      {...keys}
    >
      {/*
        Toolbar por GRUPOS con su etiqueta.
        Antes era una fila de trece botones sueltos donde "Q", "+8va" y "Hum"
        pesaban lo mismo que "Dibujar", y para saber qué hacía cada uno había
        que pasar el ratón por todos. Ahora cada bloque dice de qué va, así que
        se busca por sitio y no por memoria: lo que edita lo que ya hay, lo que
        inventa notas nuevas y lo que solo cambia la vista no se mezclan.
      */}
      {/* El anfitrión mide el ancho (container query): por debajo de ~1200 px
          la barra se compacta a una fila por grupo y, muy estrecha, a una sola
          fila con desplazamiento (C-18). Va en un envoltorio y no en
          `.pianoroll` porque la contención de un contenedor convierte al
          elemento en bloque contenedor de los `position: fixed` de dentro. */}
      <div className="pr-toolbar-host">
      <div className="pr-toolbar">
        <div className="pr-group pr-group-context">
          <span className="pr-group-label">{tr('Editando', 'Editing')}</span>
          <div className="pr-group-row">
            <span className="pr-channel" style={{ borderLeftColor: channel.color }} title={channel.name}>
              {channel.name}
            </span>
            <label
              className="pr-field"
              title={tr('Patrón que estás editando (cambia también el patrón activo)', 'Pattern you’re editing (also changes the active pattern)')}
            >
              <span className="pr-pattern-dot" style={{ background: pattern.color }} />
              <PopupButton
                label={tr('Patrón que editas', 'Pattern you edit')}
                search={tr('Buscar patrón', 'Search patterns')}
                size="sm"
                classic=""
                value={pattern.id}
                options={project.patternOrder.map((pid) => ({ value: pid, label: localizedDefaultName(project.patterns[pid]?.name ?? pid) }))}
                onChange={setActivePattern}
              />
              {/* Borrar el patrón que se está editando. Deshabilitado con uno
                  solo: core lanza en vez de dejar el proyecto sin patrones. */}
              <button
                className="tbtn pr-pattern-del"
                disabled={!canRemovePattern()}
                title={
                  canRemovePattern()
                    ? tr(
                        `Borrar "${pattern.name}"${patternClipsHint(pattern.id)} · Ctrl+Shift+Supr, Ctrl+Z lo devuelve`,
                        `Delete “${pattern.name}”${patternClipsHint(pattern.id)} · Ctrl+Shift+Del, Ctrl+Z brings it back`,
                      )
                    : tr('El proyecto siempre tiene un patrón', 'The project always has a pattern')
                }
                onClick={() => removePattern(pattern.id)}
              >
                <IconClose className="glyph" size={12} />
              </button>
            </label>
          </div>
        </div>

        <div className="pr-group">
          <span className="pr-group-label">{tr('Herramienta', 'Tool')}</span>
          <div className="pr-group-row">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                className={`tbtn${tool === t.id ? ' active' : ''}`}
                onClick={() => setTool(t.id)}
                title={t.hint}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pr-group">
          <span className="pr-group-label">{tr('Rejilla', 'Grid')}</span>
          <div className="pr-group-row">
            <label className="pr-field" title={tr('A qué se pegan las notas al crearlas y moverlas', 'What notes snap to when you create and move them')}>
              <PopupButton
                label={tr('Rejilla', 'Grid')}
                size="sm"
                classic=""
                value={snapIdx}
                options={SNAP_ORDER.map((i) => ({ value: i, label: SNAPS[i]!.label }))}
                onChange={setSnapIdx}
              />
            </label>
            <button
              className="tbtn"
              onClick={quantize}
              title={tr(
                'Cuantizar: pega a la rejilla lo seleccionado, o todo si no hay selección (Ctrl+Q)',
                'Quantize: snaps the selection to the grid, or everything if nothing is selected (Ctrl+Q)',
              )}
            >
              {tr('Cuantizar', 'Quantize')}
            </button>
          </div>
        </div>

        <div className="pr-group">
          <span className="pr-group-label">{tr('Armonía', 'Harmony')}</span>
          <div className="pr-group-row">
            <label
              className="pr-field"
              title={tr(
                'La tonalidad del tema: se resalta en el teclado y a ella se ajusta el bloqueo. Cambiarla aquí la cambia en todo el tema',
                'The song’s key: highlighted on the keyboard and used by the lock. Changing it here changes it for the whole song',
              )}
            >
              <PopupButton
                label={tr('Tónica', 'Root')}
                size="sm"
                classic=""
                value={hasKey ? scaleRoot : NO_KEY}
                options={[{ value: NO_KEY, label: '—' }, ...KEY_ROOT_NAMES.map((n, i) => ({ value: i, label: n }))]}
                onChange={(root) => setProjectKey(pickKey(project.key, { root }))}
              />
              <PopupButton
                label={tr('Escala', 'Scale')}
                search={tr('Buscar escala', 'Search scales')}
                size="sm"
                classic=""
                value={hasKey ? scaleName : NO_KEY}
                options={[{ value: NO_KEY, label: tr('Sin tonalidad', 'No key') }, ...Object.keys(SCALES).map((s) => ({ value: s, label: scaleLabel(s) }))]}
                onChange={(scale) => setProjectKey(pickKey(project.key, { scale }))}
              />
            </label>
            <button
              className={`tbtn${scaleLock ? ' active' : ''}`}
              onClick={() => setScaleLock(!scaleLock)}
              disabled={!hasKey}
              title={!hasKey ? tr('Elige antes la tonalidad', 'Pick the key first') : tr(
                'Bloqueo a escala: crear y mover notas se ajusta a la escala activa',
                'Scale lock: creating and moving notes snaps to the active scale',
              )}
            >
              {tr('Bloq', 'Lock')}
            </button>
            <label
              className="pr-field"
              title={tr('Acorde que se estampa al crear una nota (y el que aplica el botón)', 'Chord stamped when you create a note (and the one the button applies)')}
            >
              <PopupButton
                label={tr('Acorde', 'Chord')}
                search={tr('Buscar acorde', 'Search chords')}
                size="sm"
                classic=""
                value={chordIdx}
                options={CHORDS.map((c, i) => ({ value: i, label: c.label }))}
                onChange={setChordIdx}
              />
              {/* El desplegable solo decidía qué se estampa al CREAR una nota.
                  Esto lo aplica a lo que ya está escrito, que es lo que uno
                  quiere cuando ya tiene la melodía puesta. */}
              <button
                className="tbtn"
                disabled={chordIdx === 0}
                onClick={applyChordToSelection}
                title={
                  chordIdx === 0
                    ? tr('Elige un acorde para poder aplicarlo', 'Pick a chord to apply it')
                    : tr(
                        `Convertir en ${CHORDS[chordIdx]?.label} las notas seleccionadas (o todas si no hay selección) · Alt+C${
                          scaleLock ? ' · ajustado a la escala activa' : ''
                        }`,
                        `Turn the selected notes (or all if nothing is selected) into ${CHORDS[chordIdx]?.label} · Alt+C${
                          scaleLock ? ' · fitted to the active scale' : ''
                        }`,
                      )
                }
              >
                {tr('Aplicar', 'Apply')}
              </button>
            </label>
          </div>
        </div>

        <div className="pr-group">
          <span className="pr-group-label">{tr('Notas', 'Notes')}</span>
          <div className="pr-group-row">
            {!soft && (
              <>
                <button className="tbtn" onClick={() => transpose(12)} title={tr('Subir una octava lo seleccionado (Ctrl+Shift+↑)', 'Move the selection up an octave (Ctrl+Shift+↑)')}>
                  8va ▲
                </button>
                <button className="tbtn" onClick={() => transpose(-12)} title={tr('Bajar una octava lo seleccionado (Ctrl+Shift+↓)', 'Move the selection down an octave (Ctrl+Shift+↓)')}>
                  8va ▼
                </button>
              </>
            )}
            <button
              className={`tbtn${slideMode ? ' active' : ''}`}
              aria-pressed={slideMode}
              onClick={toggleSlide}
              title={tr(
                'Slide, el glide del 808: con notas elegidas, se lo pone o se lo quita; sin ninguna, las que dibujes nacen con él (S)',
                'Slide, the 808 glide: with notes selected, turns it on or off for them; with none, the ones you draw are born with it (S)',
              )}
            >
              Slide
            </button>
            {soft ? (
              <button
                className="tbtn"
                aria-haspopup="menu"
                aria-expanded={noteMenuAt !== null && !noteMenuAt.at}
                disabled={notes.length === 0}
                onClick={(e) => setNoteMenuAt({ anchor: e.currentTarget })}
                title={tr('Octava, acordes, arpegiador, trocear, redoble, cuantizar… sobre lo elegido o, sin nada elegido, sobre todas las notas', 'Octave, chords, arpeggiator, chop, roll, quantize… on the selection or, with nothing selected, on every note')}
              >
                {picked.length > 0 ? noteCount(picked.length) : tr('Todo el patrón', 'Whole pattern')} ▾
              </button>
            ) : (
              <>
                <button
                  className={`tbtn${panel === 'chop' ? ' active' : ''}`}
                  onClick={() => (panel === 'chop' ? closePanel(false) : openPanel('chop'))}
                  title={tr('Trocear: partir las notas a un paso, con la fuerza subiendo o bajando (Alt+U)', 'Chop: split the notes at a step, with velocity building up or falling (Alt+U)')}
                >
                  {tr('Trocear', 'Chop')}
                </button>
                <button
                  className={`tbtn${rollAt ? ' active' : ''}`}
                  onClick={(e) => (rollAt ? setRollAt(null) : openRoll(e.currentTarget))}
                  title={tr('Redoble: cada nota da varios golpes en lo que dura (Shift+Alt+U)', 'Roll: each note plays several hits over its length (Shift+Alt+U)')}
                >
                  {tr('Redoble', 'Roll')}
                </button>
                <button
                  className={`tbtn${panel === 'strum' ? ' active' : ''}`}
                  onClick={() => (panel === 'strum' ? closePanel(false) : openPanel('strum'))}
                  title={tr('Strum: abrir los acordes como la mano sobre las cuerdas (Alt+S)', 'Strum: open the chords like a hand across the strings (Alt+S)')}
                >
                  Strum
                </button>
                <button className="tbtn" onClick={doHumanize} title={tr('Humanizar: mover un pelo el timing y la velocity (Alt+R)', 'Humanize: nudge timing and velocity a hair (Alt+R)')}
                >
                  {tr('Humanizar', 'Humanize')}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="pr-group">
          <span className="pr-group-label">{tr('Generar', 'Generate')}</span>
          <div className="pr-group-row">
            {!soft && (
              <button
                className={`tbtn${panel === 'arp' ? ' active' : ''}`}
                onClick={() => (panel === 'arp' ? closePanel(false) : openPanel('arp'))}
                title={tr(
                  'Arpegiador: separa las notas del acorde con recorrido, paso, gate y rampas (Alt+A)',
                  'Arpeggiator: splits the chord notes with pattern, step, gate and ramps (Alt+A)',
                )}
              >
                {tr('Arpegiar', 'Arpeggiate')}
              </button>
            )}
            <button
              className={`tbtn${panel === 'riff' ? ' active' : ''}`}
              onClick={openRiff}
              title={tr('Máquina de riffs: generar un motivo sobre la escala activa (Alt+G)', 'Riff machine: generate a motif on the active scale (Alt+G)')}
            >
              Riff
            </button>
          </div>
        </div>

        <div className="pr-group pr-group-view">
          <span className="pr-group-label">{tr('Ver', 'View')}</span>
          <div className="pr-group-row">
            {lanes !== null && (
              <button
                className={`tbtn${drumView ? ' active' : ''}`}
                onClick={() => setKeyboardFor(drumView ? channelId : null)}
                title={tr(
                  'Carriles de batería: una fila con nombre por pieza. Apágalo para ver el teclado entero',
                  'Drum lanes: one named row per piece. Turn it off to see the full keyboard',
                )}
              >
                {tr('Carriles', 'Lanes')}
              </button>
            )}
            <button
              className={`tbtn${laneMode === 'pan' ? ' active' : ''}`}
              onClick={() => setLaneMode(laneMode === 'velocity' ? 'pan' : 'velocity')}
              title={tr('Qué edita el carril de abajo: velocity o pan por nota', 'What the bottom lane edits: velocity or per-note pan')}
            >
              {laneMode === 'velocity' ? 'Vel' : 'Pan'}
            </button>
            <button
              className={`tbtn${showGhosts ? ' active' : ''}`}
              onClick={() => setShowGhosts(!showGhosts)}
              title={tr(
                'Notas fantasma: notas tenues de los OTROS canales de este patrón (no son del patrón anterior; apágalas si molestan) · Alt+V',
                'Ghost notes: faint notes from the OTHER channels in this pattern (not the previous pattern; turn them off if they get in the way) · Alt+V',
              )}
            >
              {tr('Fantasma', 'Ghost')}
            </button>
          </div>
        </div>
      </div>
      </div>
      <div className="pr-minimap-wrap">
        <canvas
          ref={miniRef}
          className="pr-minimap"
          title={tr('Minimapa — clic para centrar la vista', 'Minimap — click to center the view')}
          onPointerDown={onMiniPointer}
          onPointerMove={onMiniPointer}
        />
      </div>
      <div className="pr-main">
        <div
          className="pr-keyboard"
          style={{ width: drumView ? LANE_LABEL_W : KEYBOARD_W, transform: `translateY(${-scrollY}px)` }}
        >
          {keyboard}
        </div>
        <div className="pr-canvas-wrap" ref={wrapRef}>
          <canvas
            ref={canvasRef}
            className={`pr-canvas tool-${tool}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            // Sin captura (ver widgets/pointer.ts) el gesto se corta sin
            // `pointerup`: sin esto el preview se quedaba sonando y el fantasma
            // seguía al cursor. El cierre es idempotente, así que el
            // `lostpointercapture` que sigue a un pointerup normal no repite.
            onPointerCancel={onPointerUp}
            onLostPointerCapture={onPointerUp}
            onWheel={onWheel}
            onContextMenu={(e) => e.preventDefault()}
          />
          {/* Capa del cursor de reproducción: encima de la rejilla y sin
              eventos (los gestos siguen yendo al lienzo de abajo). Ver
              `editors/canvas/playhead-layer.ts`. */}
          <canvas ref={overlayRef} className="pr-canvas-overlay" aria-hidden="true" />
          {soft && picked.length > 0 && panel === null && (
            <SelectionBar count={noteCount(picked.length)} side={barSide} inset={barSide === 'bottom' ? VEL_LANE_H : 0} onClear={() => setSelection(new Set())}>
              <button type="button" onClick={act['octave-up']} title={tr('Subir una octava (Ctrl+Shift+↑)', 'Octave up (Ctrl+Shift+↑)')}>8va ▲</button>
              <button type="button" onClick={act['octave-down']} title={tr('Bajar una octava (Ctrl+Shift+↓)', 'Octave down (Ctrl+Shift+↓)')}>8va ▼</button>
              <button type="button" onClick={toggleSlide} aria-pressed={picked.every((n) => n.slide)} title={tr('Slide, el glide del 808 (S)', 'Slide, the 808 glide (S)')}>Slide</button>
              <button type="button" onClick={act.chop} title={tr('Partir las notas a un paso (Alt+U)', 'Split the notes at a step (Alt+U)')}>{tr('Trocear', 'Chop')}</button>
              {picked.some((n) => !n.slide) && (
                <button type="button" aria-expanded={rollAt !== null} onClick={(e) => (rollAt ? setRollAt(null) : openRoll(e.currentTarget))} title={tr('Cada nota da varios golpes en lo que dura (Shift+Alt+U)', 'Each note plays several hits over its length (Shift+Alt+U)')}>
                  {tr('Redoble', 'Roll')}
                </button>
              )}
              {hasChords(picked) && (
                <button type="button" onClick={act.strum} title={tr('Abrir los acordes como la mano sobre las cuerdas (Alt+S)', 'Open the chords like a hand across the strings (Alt+S)')}>Strum</button>
              )}
              <button type="button" onClick={doHumanize} title={tr('Mover un pelo el tiempo y la fuerza (Alt+R)', 'Nudge timing and velocity a hair (Alt+R)')}>{tr('Humanizar', 'Humanize')}</button>
              <button type="button" aria-haspopup="menu" aria-expanded={noteMenuAt !== null} onClick={(e) => setNoteMenuAt({ anchor: e.currentTarget })}>{tr('Más', 'More')}</button>
            </SelectionBar>
          )}
        </div>
        {noteMenuAt && (
          <MenuList
            anchor={noteMenuAt.anchor}
            at={noteMenuAt.at}
            items={noteMenu(
              {
                notes: affected(),
                picked: picked.length > 0,
                chords: drumView ? [] : CHORDS.flatMap((c, index) => (c.intervals ? [{ label: c.label, index }] : [])),
                chord: chordIdx,
                canQuantize: snapStep !== null,
              },
              { run: (key) => act[key](), chord: applyChord, duplicate: duplicateSelection, remove: deleteSelection },
            )}
            onClose={() => setNoteMenuAt(null)}
          />
        )}
        {rollAt && rolled[0] && (
          <RepeatPanel
            at={rollAt}
            title={
              rolled.length === 1
                ? tr(`Redoble · ${midiNoteName(rolled[0].key)}`, `Roll · ${midiNoteName(rolled[0].key)}`)
                : tr(`Redoble · ${rolled.length} notas`, `Roll · ${rolled.length} notes`)
            }
            note={rolled.find((n) => !n.slide) ?? rolled[0]}
            room={rollRoom}
            onChange={changeRoll}
            onClose={() => setRollAt(null)}
          />
        )}
        {panel === 'arp' && (
          <ArpDialog
            gridStep={snapStep ?? 0.25}
            targetCount={toolNotes.length}
            onPreview={(opts) => previewTool(tr('Arpegiar', 'Arpeggiate'), (base) => arpeggiate(base, opts))}
            onAccept={() => closePanel(true)}
            onCancel={() => closePanel(false)}
          />
        )}
        {panel === 'strum' && (
          <StrumDialog
            tempo={project.tempo}
            count={toolNotes.length}
            hasChords={new Set(toolNotes.map((n) => n.start.toFixed(6))).size < toolNotes.length}
            onPreview={(opts) => previewTool('Strum', (base) => strum(base, opts))}
            onAccept={() => closePanel(true)}
            onCancel={() => closePanel(false)}
          />
        )}
        {panel === 'chop' && (
          <ChopDialog
            gridStep={snapStep ?? 0.25}
            count={toolNotes.length}
            longest={Math.max(0, ...toolNotes.map((n) => n.duration))}
            onPreview={(opts) => previewTool(tr('Trocear', 'Chop'), (base) => chop(base, opts))}
            onAccept={() => closePanel(true)}
            onCancel={() => closePanel(false)}
          />
        )}
        {panel === 'riff' && (
          <RiffDialog
            root={scaleRoot}
            scaleName={scaleName}
            beatsPerBar={beatsInBar(project.timeSig)}
            patternBars={Math.max(1, Math.round(pattern.length / beatsInBar(project.timeSig)))}
            onGenerate={applyRiff}
            onClose={() => closePanel(false)}
          />
        )}
      </div>
    </div>
  );
}
