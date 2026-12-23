/**
 * Channel Rack — step sequencer estilo FL Studio.
 *
 * Cabecera: selector de patrón (◀ ▶, punto de color, nombre editable con
 * doble clic y con menú contextual propio —renombrar, color, clonar, borrar—,
 * contador, botón +), conmutador del graph editor de velocity y selector de
 * pasos visibles (16/32/64 → length 4/8/16 beats). Debajo, la barra de filtros
 * (Todos · Drums · 808/Bajos · Melódicos · Sampler · Voces) con buscador por
 * nombre: estado de VISTA local, no toca el proyecto.
 *
 * Una fila por canal: LED de mute (Ctrl+clic = solo), perillas mini de
 * volumen/pan, nombre (clic = seleccionar, doble clic = editor de sonido,
 * mantener pulsado = preview, ARRASTRAR = moverlo de sitio o meterlo en una
 * carpeta), número de pista de mixer y los pasos agrupados de 4 en 4.
 *
 * Cabecera de carpeta: plegar, nombre, cuántos canales tiene, su BUS (la pista
 * de mixer donde suma la sección, con su fader al lado), mute/solo de la
 * carpeta entera —flags de la carpeta, no de sus canales: volver del mute deja
 * a cada uno como estaba—, color y deshacerla. El bus no es un concepto nuevo
 * del motor: el compilador lo resuelve a enrutado normal (model/groups.ts). Un
 * canal con melodía del Piano Roll (notas fuera de rejilla o
 * duration > 1/16) muestra una franja mini-preview EN VEZ de los pasos, que
 * abre el Piano Roll — como hace FL.
 *
 * Bajo las filas, el graph editor de velocity del canal seleccionado
 * (VelocityGraph): una barra por paso, se pinta arrastrando.
 *
 * ▶ en la cabecera reproduce SOLO este patrón (modo PAT desde 0). Clic
 * derecho en el nombre de un canal abre su menú: editor de sonido, Piano Roll,
 * llenar cada 2/4/todos los pasos, vaciar, randomizar, humanizar, renombrar,
 * color y borrar canal.
 *
 * Todos los menús flotantes van por MenuPortal: un `position: fixed` dentro de
 * una ventana con blur o transform se recorta, y el backdrop a pantalla
 * completa que los cerraba se comía el primer clic en cualquier parte de la
 * app. MenuPortal cierra con el pointerdown de SU ventana y se clampa contra
 * ella, así que el rack desacoplado se comporta igual que el acoplado.
 *
 * Toda mutación pasa por store.dispatch (bus de comandos de @orbit/core).
 */

import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  anyChannelSoloOn,
  channelAudible,
  channelInUse,
  channelSwingCommand,
  busOfChannel,
  createChannel,
  duplicateChannelCommands,
  freeBusTrack,
  defaultMixerTrackName,
  groupBusTrack,
  newId,
  ownSwing,
  patternInUse,
  planChannelDrop,
  repeatCommands,
  repeatHits,
  rotate,
  tr,
  trackOfChannel,
  formatGain,
  formatMpc,
  formatPan,
  type Channel,
  type ChannelDropTarget,
  type ChannelGroup,
  type Command,
  type Id,
  type InstrumentKind,
  type Note,
  type RepeatChange,
} from '@orbit/core';
import { CLASSIC_FIND } from '../mixer/EffectMenu';
import { ensureIndexed, useLibraryIndex } from '../../browser/library-index';
import { collectSessionSamples } from '../../browser/sound-actions';
import { stepSound, TRIAL_SHOW_MS, useSoundTrial } from '../../browser/sound-trial';
import { SearchList } from '../../kit';
import { bubble, pulledInto, type BubbleOwner } from '../../kit/bubble';
import { notifyBanner } from '../../state/bounce';
import { IconChannelRack, IconChevron, IconClose, IconPlay, IconPlus, IconSearch, IconStop } from '../../icons';
import { DuckMenuItem } from '../../widgets/DuckMenuItem';
import { useEditorKeys } from '../../hooks/editor-keys';
import { defaultPluginParams } from '../../state/plugin-parse';
import { InstrumentPluginView } from '../../plugins/PluginView';
import { reportActivity } from '../../collab/presence';
// Las acciones de patrón viven en un solo sitio a propósito: el guard del
// último patrón, el realineo del patrón activo y el aviso de cuántos clips se
// lleva por delante no pueden divergir entre la paleta, el MenuBar y este menú.
import {
  addPattern,
  canRemovePattern,
  clonePattern,
  patternClipCount,
  removePattern,
  setPatternColor,
} from '../../palette/default-commands';
import {
  ensureAudioReady,
  play,
  setActivePattern,
  setPlayMode,
  stopPlayback,
  store,
} from '../../state/app';
import { CHANNEL_COLOR_DEFAULT } from '../../theme/palette';
import { previewNote } from '../../state/active-notes';
import { editNotes } from '../../state/edit-notes';
import { usePluginsStore, type PluginInfo } from '../../state/plugins';
import { useProjectParts } from '../../state/project-parts';
import { openPianoRoll } from '../../state/open-piano-roll';
import { useUiStore } from '../../state/ui';
import { syncReflowKey, workspaceArea } from '../../state/layouts';
import { isMarkedMaximized } from '../../state/window-restore';
import { useDetachedStore } from '../../state/detached';
import { windowMinimum } from '../../state/window-minimums';
import { useUiStyle } from '../../kit/use-ui-style';
import { dockedBelow, followRows, rackHeightFor, rackLines, setRackContent, useRackContent } from './rack-fit';
import { Knob } from '../../widgets/Knob';
import { MenuPortal } from '../../widgets/MenuPortal';
import {
  DEFAULT_FILTER_ID,
  matchesChannel,
  matchesKind,
  matchesQuery,
  RACK_FILTERS,
} from './filters';
import { getChannelDrag, isChannelDrag, setChannelDrag } from './channel-drag';
import { RACK_KEYS } from './rack-keys';
import { useSoundDrop } from './useSoundDrop';
import { asSingleCommand, createGroupBusCommands, setGroupBusCommands } from './group-bus';
import { humanizeStepsCommand, randomizeStepsCommand } from './step-tools';
import { stepKey } from './step-key';
import { DEFAULT_VELOCITY, isMelodic, playStepOf, STEP, stepIndexOf } from './steps';
import {
  paintGestureCommand,
  startPaintGesture,
  touchErase,
  touchPaint,
  type PaintGesture,
} from './paint-gesture';
import { channelMenu, isKeyboardClick } from './instrument-menu';
import { localizedDefaultName } from '../../i18n/default-names';
import { addInstrumentChannel, selectionFor } from '../../state/add-channel';
import { Button, EmptyState } from '../../kit';
import { routeNewChannel } from '../mixer/auto-route';
import { hearRoll } from '../rolls/hear-roll';
import { RollPanel } from '../rolls/RollPanel';
import { rollBars, rollingOver, rollText, rampText, stepWithRoll, wheelChange, WheelNotches, type RollBar } from '../rolls/rolls';
import { VelocityGraph } from './VelocityGraph';
import { RepeatBar } from './RepeatBar';
import { usePinnedLead } from './usePinnedLead';
import './rack.css';

/** «+ Añadir canal» en «Clásico»: el nombre y, debajo, para qué sirve. */
const CLASSIC_ADD = { ...CLASSIC_FIND, row: 'menu-item rack-add-item', name: 'rack-add-item-name', detail: 'rack-add-item-blurb' };

/** Pasos visibles ↔ length del patrón en beats. */
const LENGTH_CHOICES = [
  { steps: 16, beats: 4 },
  { steps: 32, beats: 8 },
  { steps: 64, beats: 16 },
] as const;

/** Estado de un menú flotante: dónde va y en qué ventana vive (MenuPortal). */
interface MenuAt {
  x: number;
  y: number;
  anchor: Element;
}

/** Posición de menú a partir del evento que lo abre. */
function menuAtEvent(e: ReactMouseEvent<HTMLElement>): MenuAt {
  return { x: e.clientX, y: e.clientY, anchor: e.currentTarget };
}

// ─────────────────────────────────────────────────────────────────────────────

export function ChannelRack() {
  const activePatternId = useUiStore((s) => s.activePatternId);
  /** Graph editor de velocity abierto (vista local, como en FL). */
  const [graphOpen, setGraphOpen] = useState(false);
  /** El paso con el panel de su redoble abierto. */
  const [rollAt, setRollAt] = useState<(MenuAt & { channelId: Id; step: number }) | null>(null);
  /** Menú contextual de canal (clic derecho en el nombre): id + posición. */
  const [chanMenu, setChanMenu] = useState<(MenuAt & { id: Id }) | null>(null);
  // Las notas y las perillas de cada canal las mira su fila (`ChannelRow`): aquí solo hacen
  // falta las notas con la gráfica o el redoble delante, y el volumen de los buses.
  const project = useProjectParts('Channel Rack', [
    'structure', 'channels:shape', 'patterns:shape', 'mixer:shape', 'samples',
    // Su menú dice el swing del tema.
    ...(chanMenu ? ['song'] : []),
    ...(graphOpen || rollAt ? [`pattern:${patternInUse(store.project, activePatternId)}`] : []),
    ...Object.values(store.project.channelGroups).map((group) => `mixer:${groupBusTrack(store.project, group)}`),
  ]);
  const selectedChannelId = useUiStore((s) => s.pianoRollChannelId);
  const playingPattern = useUiStore((s) => s.playing && s.playMode === 'pattern');

  const [editingName, setEditingName] = useState(false);
  /** Menú de "+ Añadir canal" (desplegable bajo el botón). */
  const [addMenu, setAddMenu] = useState<MenuAt | null>(null);
  const instrumentPlugins = usePluginsStore((s) => s.plugins).filter((p) => p.instrument);
  const cancelName = useRef(false);
  /** Menú contextual del PATRÓN activo (clic derecho en su nombre). */
  const [patMenu, setPatMenu] = useState<MenuAt | null>(null);
  /** Canal cuyo nombre se está renombrando (desde el menú contextual). */
  const [renamingId, setRenamingId] = useState<Id | null>(null);
  /** Carpeta cuyo nombre se está editando en el sitio (recién creada o F2). */
  const [renamingGroupId, setRenamingGroupId] = useState<Id | null>(null);
  /** Menú del bus de una carpeta (elegir pista, estrenar una, quitarlo). */
  const [busMenu, setBusMenu] = useState<(MenuAt & { groupId: Id }) | null>(null);
  /** Canal que se está arrastrando ahora mismo (null = no hay arrastre). */
  const [dragId, setDragId] = useState<Id | null>(null);
  /** Dónde caería si se soltara aquí: solo para pintar la guía. */
  const [dropAt, setDropAt] = useState<ChannelDropTarget | null>(null);
  const soft = useUiStyle() === 'soft';
  useRackHeight(soft, rackLines(project), graphOpen);
  /** Filtro de familia de instrumento y buscador por nombre (solo vista). */
  const [filterId, setFilterId] = useState(DEFAULT_FILTER_ID);
  const [query, setQuery] = useState('');

  const patternId = patternInUse(project, activePatternId);
  const pattern = patternId !== undefined ? project.patterns[patternId] : undefined;
  const patternLength = pattern?.length ?? 0;

  // El paso bajo el playhead NO se lee aquí: lo lee cada celda (y la
  // mini-preview y el graph de velocity) por su cuenta. Leído en la raíz, cada
  // semicorchea sonando re-renderizaba el rack entero (auditoría 03-H4).

  // ── Pintar pasos arrastrando: un gesto, un undo (auditoría 03-H2) ──────────
  // La verdad del gesto vive en el ref (el pointerup puede llegar antes del
  // render del último toque); el estado es su espejo para pintar las celdas
  // pendientes. Se despacha UN comando al soltar, en la ventana dueña del rack
  // (que puede estar desacoplado).
  const gestureRef = useRef<PaintGesture | null>(null);
  const [gesture, setGesture] = useState<PaintGesture | null>(null);
  const detachGestureEnd = useRef<(() => void) | null>(null);
  useEffect(() => () => detachGestureEnd.current?.(), []);

  // ── Probar sonidos en un canal (PRO-07) ────────────────────────────────────
  const rootRef = useRef<HTMLDivElement>(null);
  const soundDrop = useSoundDrop();
  // Los de la librería se leen al abrir el rack con sonidos dentro; uno que no
  // esté en la lista (una carpeta que se añadió después) la hace releer.
  useEffect(() => {
    for (const { sampleId } of Object.values(project.channels)) if (sampleId) ensureIndexed(sampleId);
  }, [project]);

  /** Una copia debajo del canal, que queda elegida. Un solo deshacer. */
  const duplicateChannel = (channelId: Id, withNotes: boolean) => {
    const ch = project.channels[channelId];
    const copy = duplicateChannelCommands(project, channelId, withNotes);
    if (!ch || !copy) return;
    const label = tr(`Duplicar canal "${ch.name}"`, `Duplicate channel “${ch.name}”`);
    store.dispatch({ type: 'batch', label, commands: copy.commands }, { label });
    useUiStore.setState(selectionFor(ch.kind, copy.channelId));
  };

  /** Gira el ritmo del canal un paso: lo que sale por un lado entra por el otro. */
  const rotateSteps = (channelId: Id, dir: -1 | 1) => {
    if (!pattern) return;
    const notes = pattern.notes[channelId] ?? [];
    editNotes(
      { patternId: pattern.id, channelId },
      notes,
      rotate(notes, { by: dir * STEP, length: pattern.length }),
      tr('Girar los pasos', 'Rotate the steps'),
      `rotate:${pattern.id}:${channelId}`,
    );
  };

  // ── Redobles (PRO-05) ──────────────────────────────────────────────────────
  const rollBubble = useRef<BubbleOwner | null>(null);
  /** Lo que hace cada fila, en un sitio que no cambia: así repintar el rack no las repinta. */
  const rowActions = useRef<RowActions>(null!);
  const notches = useRef(new WheelNotches());

  /** Las notas de un paso; si no tiene, la del redoble que le pasa por encima. */
  const stepNotes = (channelId: Id, step: number): Note[] => {
    const notes = pattern?.notes[channelId] ?? [];
    if (notes.some(isMelodic)) return [];
    const own = notes.filter((n) => stepIndexOf(n) === step);
    const over = own.length > 0 ? undefined : rollingOver(notes, step);
    return over ? [over] : own;
  };

  /** Cambia el redoble de un paso: se ve, se oye y la ráfaga se deshace de una vez. */
  const changeRoll = (channelId: Id, targets: readonly Note[], change: RepeatChange): Note | null => {
    const ids = new Set(targets.map((n) => n.id));
    const all = pattern?.notes[channelId] ?? [];
    const label = tr(`Redoble en ${project.channels[channelId]?.name}`, `Roll on ${project.channels[channelId]?.name}`);
    const commands = pattern ? repeatCommands(pattern.id, channelId, all, ids, (n) => stepWithRoll(n, change)) : [];
    if (commands.length === 0) return null;
    store.dispatch({ type: 'batch', label, commands }, { label, mergeKey: `roll:${pattern!.id}:${channelId}:${[...ids].join()}` });
    const now = store.project.patterns[pattern!.id]?.notes[channelId] ?? [];
    const note = now.find((n) => ids.has(n.id)) ?? null;
    if (note) hearRoll(project.channelOrder.indexOf(channelId), repeatHits(note, now));
    return note;
  };

  /** Alt+rueda sobre un paso: sus golpes; con Mayús, cómo cambia la fuerza. False si ahí no hay nada. */
  const rollByWheel = (e: WheelEvent): boolean => {
    const cell = e.altKey && !e.ctrlKey ? (e.target as Element).closest<HTMLElement>('.rack-steps [data-step]') : null;
    const channelId = cell?.closest<HTMLElement>('[data-rack-row]')?.dataset.rackRow;
    if (!cell || channelId === undefined) return false;
    const targets = stepNotes(channelId, Number(cell.dataset.step));
    if (targets.length === 0) return false;
    const dir = notches.current.push(e);
    if (dir === 0) return true;
    const change = wheelChange(targets[0]!, dir, e.shiftKey);
    const note = (change && changeRoll(channelId, targets, change)) ?? targets[0]!;
    const text = e.shiftKey && note.repeat ? rampText(note.repeat.ramp ?? 0) : rollText(note);
    const owner: BubbleOwner = {
      box: () => cell.getBoundingClientRect(),
      anchor: () => cell,
      content: () => ({ text }),
      full: () => ({ name: '', text }),
      readOnly: true,
      commit: () => false,
      focus: () => {},
    };
    rollBubble.current = owner;
    bubble.nudge(owner);
    return true;
  };
  const onRollWheel = useRef(rollByWheel);
  onRollWheel.current = rollByWheel;
  const ready = pattern !== undefined;
  usePinnedLead(rootRef, ready);
  // A mano y no con `onWheel`: el de React es pasivo y la fila se iría desplazando debajo.
  useEffect(() => {
    const root = rootRef.current;
    if (!ready || !root) return undefined;
    const onWheel = (e: WheelEvent) => {
      if (onRollWheel.current(e)) e.preventDefault();
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', onWheel);
      if (rollBubble.current) bubble.drop(rollBubble.current);
    };
  }, [ready]);

  const keys = useEditorKeys(rootRef, RACK_KEYS, (key, repeat) => {
    const channelId = channelInUse(project, selectedChannelId);
    if (channelId === undefined) return false;
    if (key === 'rotate-left' || key === 'rotate-right') {
      rotateSteps(channelId, key === 'rotate-left' ? -1 : 1);
      return true;
    }
    if (key === 'duplicate') {
      if (!repeat) duplicateChannel(channelId, true);
      return true;
    }
    return stepSound(channelId, key === 'sound-prev' ? -1 : 1);
  });

  if (!pattern || patternId === undefined) {
    return <div className="rack rack-empty">{tr('No hay patrones en el proyecto.', 'There are no patterns in the project.')}</div>;
  }

  const steps = Math.max(1, Math.round(pattern.length / STEP));
  const patternIndex = project.patternOrder.indexOf(patternId);
  // El solo de una CARPETA cuenta como solo de sus canales (ver model/groups.ts
  // en @orbit/core): el LED del rack tiene que enseñar lo mismo que compila el
  // motor, o el canal se pinta encendido mientras suena el silencio.
  const anySolo = anyChannelSoloOn(project);

  // ── Vista filtrada ────────────────────────────────────────────────────────
  // Se conserva el índice ORIGINAL del canal: previewNote va por
  // posición en channelOrder, no por posición en la lista visible.
  const visibleRows: { id: Id; index: number; channel: Channel }[] = [];
  project.channelOrder.forEach((id, index) => {
    const channel = project.channels[id];
    if (channel && matchesChannel(channel, filterId, query, project.samples)) {
      visibleRows.push({ id, index, channel });
    }
  });
  /** Cuántos canales caen en cada filtro con el buscador puesto. */
  const filterCount = (id: string): number =>
    project.channelOrder.reduce((acc, cid) => {
      const ch = project.channels[cid];
      return ch && matchesKind(ch, id, project.samples) && matchesQuery(ch, query) ? acc + 1 : acc;
    }, 0);

  // ── Carpetas ──────────────────────────────────────────────────────────────
  // Se pintan en su orden y con sus canales dentro; lo que no está en ninguna
  // (o apunta a una que ya no existe) va suelto al final, como siempre.
  const groupedRows = project.channelGroupOrder
    .map((gid) => project.channelGroups[gid])
    .filter((g): g is ChannelGroup => g !== undefined)
    .map((group) => ({
      group,
      rows: visibleRows.filter((r) => r.channel.groupId === group.id),
    }))
    // Con un filtro puesto, una carpeta sin nada que enseñar solo estorba.
    .filter(({ rows }) => rows.length > 0 || (filterId === DEFAULT_FILTER_ID && query === ''));
  const looseRows = visibleRows.filter(
    (r) => !r.channel.groupId || !project.channelGroups[r.channel.groupId],
  );

  // El graph editor sigue al canal seleccionado; si el filtro lo esconde,
  // cae al primero visible para no quedarse en blanco.
  const graphRow = visibleRows.find((r) => r.id === selectedChannelId) ?? visibleRows[0];

  const goTo = (dir: -1 | 1) => {
    const next = project.patternOrder[patternIndex + dir];
    if (next) setActivePattern(next);
  };

  /** Clips de la playlist que viven de este patrón (se van con él al borrarlo). */
  const clipsOfPattern = patternClipCount(patternId);

  /** Play del propio rack: suena SOLO este patrón, desde el principio. */
  const playRack = () => {
    if (playingPattern) {
      stopPlayback();
      return;
    }
    stopPlayback(); // caret a 0
    setActivePattern(patternId);
    setPlayMode('pattern');
    void play();
  };

  // ── Acciones del menú contextual de canal ──────────────────────────────────

  const menuChannel = chanMenu ? project.channels[chanMenu.id] : undefined;
  const menuNotes = chanMenu ? (pattern?.notes[chanMenu.id]?.length ?? 0) : 0;

  /** Cierra el gesto de pintar: un solo comando con todo lo tocado. */
  const commitGesture = () => {
    const g = gestureRef.current;
    gestureRef.current = null;
    setGesture(null);
    if (!g) return;
    const p = store.project;
    const done = paintGestureCommand(
      g,
      (cid) => {
        const ch = p.channels[cid];
        return ch ? stepKey(p, ch) : null;
      },
      (cid) => p.channels[cid]?.name ?? '',
    );
    if (done) store.dispatch(done.command, { label: done.label });
  };

  /** Toca una celda dentro del gesto (lo abre si no lo había). */
  const touchStep = (channelId: Id, op: StepOp, step: number, noteIds: readonly string[], view: Window) => {
    const prev = gestureRef.current ?? startPaintGesture(patternId);
    const next = op === 'add' ? touchPaint(prev, channelId, step) : touchErase(prev, channelId, step, noteIds);
    if (next === gestureRef.current) return;
    if (op === 'remove') setRollAt(null);
    gestureRef.current = next;
    setGesture(next);
    if (detachGestureEnd.current) return;
    const end = () => {
      detach();
      commitGesture();
    };
    const detach = () => {
      view.removeEventListener('pointerup', end);
      view.removeEventListener('pointercancel', end);
      view.removeEventListener('blur', end);
      detachGestureEnd.current = null;
    };
    view.addEventListener('pointerup', end);
    view.addEventListener('pointercancel', end);
    // Soltar fuera de la ventana no llega como pointerup: perder el foco cierra.
    view.addEventListener('blur', end);
    detachGestureEnd.current = detach;
  };

  /** Añade un paso cada `every` celdas (solo en las vacías), como FL. */
  const fillEvery = (channelId: Id, every: number) => {
    const ch = project.channels[channelId];
    if (!ch) return;
    const key = stepKey(store.project, ch);
    const occupied = new Set(
      (pattern.notes[channelId] ?? []).filter((n) => !isMelodic(n)).map(stepIndexOf),
    );
    const notes: Note[] = [];
    for (let i = 0; i < steps; i += every) {
      if (occupied.has(i)) continue;
      notes.push({
        id: newId(),
        start: i * STEP,
        duration: STEP,
        key,
        velocity: DEFAULT_VELOCITY,
        pan: 0,
        slide: false,
      });
    }
    if (notes.length > 0) {
      store.dispatch(
        { type: 'addNotes', patternId, channelId, notes },
        {
          label:
            every === 1
              ? tr(`Llenar todos los pasos de ${ch.name}`, `Fill every step of ${ch.name}`)
              : tr(`Llenar cada ${every} pasos de ${ch.name}`, `Fill every ${every} steps of ${ch.name}`),
        },
      );
    }
  };

  /** Borra todas las notas del canal en el patrón activo. */
  const clearChannel = (channelId: Id) => {
    const ch = project.channels[channelId];
    const list = pattern.notes[channelId] ?? [];
    if (!ch || list.length === 0) return;
    store.dispatch(
      { type: 'removeNotes', patternId, channelId, noteIds: list.map((n) => n.id) },
      { label: tr(`Vaciar ${ch.name} en ${localizedDefaultName(pattern.name)}`, `Clear ${ch.name} in ${localizedDefaultName(pattern.name)}`) },
    );
  };

  /**
   * Randomiza los pasos del canal: probabilidad por posición (los pulsos
   * pesan más) y velocity variada, en UN solo undo. Sustituye los pasos que
   * hubiera pero deja intacta la melodía del Piano Roll.
   */
  const randomizeSteps = (channelId: Id) => {
    const ch = project.channels[channelId];
    if (!ch) return;
    const cmd = randomizeStepsCommand({
      patternId,
      channelId,
      key: stepKey(store.project, ch),
      notes: pattern.notes[channelId] ?? EMPTY_NOTES,
      steps,
      patternLength: pattern.length,
    });
    if (cmd) store.dispatch(cmd, { label: tr(`Randomizar pasos de ${ch.name}`, `Randomize ${ch.name} steps`) });
  };

  /** Humaniza: timing ligeramente corrido y velocity variada, en un undo. */
  const humanizeSteps = (channelId: Id) => {
    const ch = project.channels[channelId];
    if (!ch) return;
    const cmd = humanizeStepsCommand({
      patternId,
      channelId,
      key: stepKey(store.project, ch),
      notes: pattern.notes[channelId] ?? EMPTY_NOTES,
      steps,
      patternLength: pattern.length,
    });
    if (cmd) store.dispatch(cmd, { label: tr(`Humanizar ${ch.name}`, `Humanize ${ch.name}`) });
  };

  const deleteChannel = (channelId: Id) => {
    const ch = project.channels[channelId];
    if (!ch) return;
    store.dispatch({ type: 'removeChannel', channelId }, { label: tr(`Borrar canal "${ch.name}"`, `Delete channel “${ch.name}”`) });
    if (selectedChannelId === channelId) useUiStore.setState({ pianoRollChannelId: null });
    // El editor de sonido se queda apuntando a un canal que ya no existe: se
    // suelta para que muestre su placeholder en vez de un panel fantasma.
    if (useUiStore.getState().channelEditorId === channelId) {
      useUiStore.setState({ channelEditorId: null });
    }
    // Borrar un canal es justo el momento en que su sample puede quedarse sin
    // nadie que lo nombre: que el worklet suelte lo que de verdad sobra (ver
    // auditoría v3.5, tarea db8986f2 / ac6c9c8f — antes esto solo pasaba al
    // reemplazar el proyecto entero, nunca en mitad de una sesión de trabajo).
    collectSessionSamples();
  };

  /** Editor de sonido del canal (lo mismo que el doble clic en su nombre). */
  const openSoundEditor = (channelId: Id) => {
    const ch = project.channels[channelId];
    if (!ch) return;
    useUiStore.setState({ ...selectionFor(ch.kind, channelId), channelEditorId: channelId });
    useUiStore.getState().openWindow('channelEditor');
  };

  const setChannelColor = (channelId: Id, color: string) => {
    store.dispatch(
      { type: 'patchChannel', channelId, patch: { color } },
      { label: tr('Color de canal', 'Channel color'), mergeKey: `rack:${channelId}:color` },
    );
  };

  // ── Carpetas ──────────────────────────────────────────────────────────────

  /** Carpeta nueva, con el canal dado dentro si se pasa uno (un solo undo). */
  const addGroup = (channelId?: Id) => {
    const group: ChannelGroup = {
      id: newId(),
      name: tr(`Carpeta ${project.channelGroupOrder.length + 1}`, `Folder ${project.channelGroupOrder.length + 1}`),
      color: project.channels[channelId ?? '']?.color ?? CHANNEL_COLOR_DEFAULT,
      collapsed: false,
    };
    const commands: Command[] = [{ type: 'addChannelGroup', group }];
    if (channelId) {
      commands.push({ type: 'patchChannel', channelId, patch: { groupId: group.id } });
    }
    const label = tr('Carpeta nueva', 'New folder');
    store.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      { label },
    );
    setRenamingGroupId(group.id);
  };

  /** Mueve un canal a una carpeta; cadena vacía = sacarlo (ver Channel.groupId). */
  const moveToGroup = (channelId: Id, groupId: Id | '') => {
    const name = groupId ? project.channelGroups[groupId]?.name : null;
    store.dispatch(
      { type: 'patchChannel', channelId, patch: { groupId } },
      { label: name ? tr(`Mover a "${name}"`, `Move to “${name}”`) : tr('Sacar de la carpeta', 'Remove from folder') },
    );
  };

  // ── Arrastrar canales ─────────────────────────────────────────────────────
  // El asa es el nombre del canal. Soltarlo sobre otra fila lo pone encima o
  // debajo de ella —y con la carpeta de ESA fila—; sobre la cabecera de una
  // carpeta entra al final de ella; en la zona de sueltos, sale. La cuenta
  // (índice + carpeta) vive en planChannelDrop, en @orbit/core.

  /** ¿El puntero está en la mitad de ARRIBA de la fila? Decide el lado. */
  const dropsBefore = (e: ReactDragEvent<HTMLElement>): boolean => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  };

  const endDrag = () => {
    setDragId(null);
    setDropAt(null);
  };

  /** Mismo destino que el ya marcado: evita repintar el rack en cada dragover. */
  const sameTarget = (a: ChannelDropTarget | null, b: ChannelDropTarget): boolean => {
    if (!a || a.kind !== b.kind) return false;
    if (a.kind === 'row' && b.kind === 'row') return a.channelId === b.channelId && a.before === b.before;
    if (a.kind === 'group' && b.kind === 'group') return a.groupId === b.groupId;
    return true;
  };

  /** Acepta el arrastre y marca dónde caería (la guía la pinta `dropAt`). */
  const dragOverTarget = (e: ReactDragEvent<HTMLElement>, target: ChannelDropTarget) => {
    if (!isChannelDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    setDropAt((prev) => (sameTarget(prev, target) ? prev : target));
  };

  /**
   * Suelta el canal. El destino se recalcula aquí con la geometría del propio
   * drop —no se confía en el último dragover— y todo va en UN paso de undo.
   */
  const dropChannel = (e: ReactDragEvent<HTMLElement>, target: ChannelDropTarget) => {
    if (!isChannelDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    const channelId = getChannelDrag(e.dataTransfer) || dragId;
    endDrag();
    if (!channelId) return;
    const plan = planChannelDrop(project, channelId, target);
    if (!plan) return;

    const commands: Command[] = [];
    if (plan.changesGroup) {
      commands.push({ type: 'patchChannel', channelId, patch: { groupId: plan.groupId } });
    }
    if (plan.moves) commands.push({ type: 'moveChannel', channelId, toIndex: plan.toIndex });
    const name = project.channels[channelId]?.name ?? tr('canal', 'channel');
    const dest = plan.groupId ? project.channelGroups[plan.groupId]?.name : null;
    const label = plan.changesGroup
      ? dest
        ? tr(`Mover ${name} a "${dest}"`, `Move ${name} to “${dest}”`)
        : tr(`Sacar ${name} de la carpeta`, `Remove ${name} from the folder`)
      : tr(`Mover ${name} de sitio`, `Reorder ${name}`);
    store.dispatch(
      commands.length === 1 ? commands[0]! : { type: 'batch', label, commands },
      { label },
    );
  };

  /**
   * Lado por el que caería en esta fila un canal (o un sonido, que nace como canal
   * ahí); null = no es el destino.
   */
  const dropSideOf = (id: Id): 'before' | 'after' | null => {
    const at = dropAt ?? soundDrop.over;
    return at?.kind === 'row' && at.channelId === id ? (at.before ? 'before' : 'after') : null;
  };

  const isGroupTarget = (groupId: Id): boolean => {
    const at = dropAt ?? soundDrop.over;
    return at?.kind === 'group' && at.groupId === groupId;
  };

  const newHere = soundDrop.many ? tr('Canales nuevos aquí', 'New channels here') : tr('Canal nuevo aquí', 'New channel here');

  /** Qué pasaría al soltar el sonido en esta fila: se dice antes de soltar. */
  const soundHintOf = (id: Id): string | null => {
    const at = soundDrop.over;
    if (at?.kind === 'row' && at.channelId === id) return newHere;
    if (at?.kind !== 'swap' || at.channelId !== id) return null;
    const name = localizedDefaultName(project.channels[id]?.name ?? '');
    return tr(`Cambiar el sonido de «${name}»`, `Change the sound of “${name}”`);
  };

  const rollNotes = rollAt ? stepNotes(rollAt.channelId, rollAt.step) : [];

  const patchGroup = (groupId: Id, patch: Partial<Omit<ChannelGroup, 'id'>>, label: string) =>
    store.dispatch({ type: 'patchChannelGroup', groupId, patch }, { label, mergeKey: `group:${groupId}:${label}` });

  /** ¿La carpeta lleva ese flag? (para encender su botón). */
  const groupFlagOn = (groupId: Id, flag: 'mute' | 'solo'): boolean =>
    project.channelGroups[groupId]?.[flag] === true;

  /**
   * Mute/solo de la CARPETA, no de sus canales.
   *
   * Antes se le marcaba el flag a cada canal en un lote: apagabas la percusión,
   * volvías, y el canal que ya estaba muteado a mano se había desmuteado solo.
   * Ahora el flag vive en la carpeta y el compilador lo suma al de cada canal,
   * así que volver del mute devuelve a cada uno exactamente como estaba.
   *
   * Despachaba `patchChannelGroup` directo, con `label` pero sin `mergeKey`
   * (hueco del mismo barrido que el pan de un send, ver SendMenu.tsx). Hoy es un
   * botón de clic discreto, no un arrastre, así que no se ve — pero clonar tal
   * cual el patrón de `patchGroup` (tres líneas arriba) habría sido un arreglo
   * que no arregla nada: `patchGroup` mete la ETIQUETA en la clave
   * (`group:${groupId}:${label}`), y aquí la etiqueta cambia con el estado
   * («Activar mute» ↔ «Quitar mute»), así que dos clics seguidos jamás
   * compartirían clave y nunca se fundirían.
   *
   * La clave va por el CAMPO (`group:${groupId}:${flag}`), constante pase lo
   * que pase con el estado — el mismo criterio que `patchInputRoute` aplica
   * hasta a sus checkboxes (`armed`, `monitor`): dos clics del mismo flag
   * dentro de la ventana de fusión son la misma decisión repetida ("encendí,
   * me arrepentí, apagué") y un solo undo debe devolver al estado de ANTES de
   * la ráfaga, no dejar un paso intermedio fantasma en el historial.
   */
  const toggleGroupFlag = (groupId: Id, flag: 'mute' | 'solo') => {
    const group = project.channelGroups[groupId];
    if (!group) return;
    const next = group[flag] !== true;
    const label = next
      ? tr(`Activar ${flag} en "${group.name}"`, `${flag === 'mute' ? 'Mute' : 'Solo'} “${group.name}”`)
      : tr(`Quitar ${flag} en "${group.name}"`, `Un${flag} “${group.name}”`);
    store.dispatch(
      { type: 'patchChannelGroup', groupId, patch: { [flag]: next } },
      { label, mergeKey: `group:${groupId}:${flag}` },
    );
  };

  // ── Bus de la carpeta ─────────────────────────────────────────────────────
  // La carpeta declara en qué pista de mixer desemboca y el compilador lo
  // resuelve a enrutado normal (ver model/groups.ts en @orbit/core): desde aquí
  // solo se apunta el número. Los comandos se arman en `group-bus.ts`.

  /** Deja el bus de la carpeta en la pista dada (null = quitarlo). */
  const setGroupBus = (groupId: Id, busTrack: number | null) => {
    const group = project.channelGroups[groupId];
    if (!group) return;
    const change = setGroupBusCommands(project, group, busTrack);
    if (!change) return;
    const command = asSingleCommand(change.commands, change.label);
    if (command) store.dispatch(command, { label: change.label });
  };

  /** Estrena el bus en la primera pista libre del mixer. */
  const createGroupBus = (groupId: Id) => {
    const group = project.channelGroups[groupId];
    if (!group) return;
    const change = createGroupBusCommands(project, group);
    if (!change) {
      notifyBanner(tr('No queda ninguna pista de mixer libre para el bus', 'There’s no free mixer track left for the bus'));
      return;
    }
    const command = asSingleCommand(change.commands, change.label);
    if (command) store.dispatch(command, { label: change.label });
  };

  /** Volumen del bus: es el fader de toda la sección. */
  const setGroupBusVolume = (busTrack: number, volume: number) => {
    store.dispatch(
      { type: 'patchMixerTrack', trackIndex: busTrack, patch: { volume } },
      { mergeKey: `mixer:${busTrack}:vol`, label: tr('Volumen del bus', 'Bus volume') },
    );
  };

  const dissolveGroup = (groupId: Id) => {
    const group = project.channelGroups[groupId];
    store.dispatch(
      { type: 'removeChannelGroup', groupId },
      { label: tr(`Deshacer carpeta "${group?.name ?? ''}"`, `Ungroup “${group?.name ?? ''}”`) },
    );
  };

  /**
   * Una fila de canal. Se saca a función porque ahora se pinta desde dos
   * sitios (dentro de una carpeta y suelta) y la lista de props es larga.
   */
  const renderRow = ({ id, index, channel }: { id: Id; index: number; channel: Channel }) => (
    <ChannelRow
      key={id}
      channelId={id}
      channelIndex={index}
      patternId={patternId}
      steps={steps}
      selected={selectedChannelId === id}
      busTrack={busOfChannel(project, id)}
      // Pista de mixer donde de verdad compila el canal: `channel.mixerTrack`
      // es el campo crudo, pero uno sin pista propia dentro de una carpeta con
      // bus compila en el BUS del grupo (mismo `trackOfChannel` de
      // `@orbit/core` que ya usan MixTab.tsx, run-export.ts y executor.ts —
      // una sola implementación de la regla, no una copia por sitio).
      effectiveTrack={trackOfChannel(project, id)}
      audible={channelAudible(project, channel, anySolo)}
      pendingAdds={gesture?.patternId === patternId ? gesture.adds[id] : undefined}
      pendingRemoves={gesture?.patternId === patternId ? gesture.removes[id] : undefined}
      renaming={renamingId === id}
      dragging={dragId === id}
      dropSide={dropSideOf(id)}
      dropHint={soundHintOf(id)}
      actions={rowActions}
    />
  );
  rowActions.current = {
    touchStep,
    openRoll: (id, step, cell) => {
      const box = cell.getBoundingClientRect();
      setRollAt({ channelId: id, step, x: box.left, y: box.bottom + 6, anchor: cell });
    },
    renameDone: () => setRenamingId(null),
    dragStart: (id, e) => {
      setChannelDrag(e.dataTransfer, id);
      setDragId(id);
    },
    dragEnd: endDrag,
    dragOver: (id, e) => dragOverTarget(e, { kind: 'row', channelId: id, before: dropsBefore(e) }),
    drop: (id, e) => dropChannel(e, { kind: 'row', channelId: id, before: dropsBefore(e) }),
    menu: (id, e) => {
      e.preventDefault();
      // Sin clamp a mano: MenuPortal mide el menú y lo mete en la ventana
      // que de verdad lo contiene (también si el rack está desacoplado,
      // donde window.innerWidth era el de la principal).
      setChanMenu({ id, ...menuAtEvent(e) });
    },
  };

  const commitName = (raw: string) => {
    setEditingName(false);
    if (cancelName.current) {
      cancelName.current = false;
      return;
    }
    const name = raw.trim();
    if (!name || name === pattern.name) return;
    store.dispatch(
      { type: 'patchPattern', patternId, patch: { name } },
      { label: tr(`Renombrar patrón a "${name}"`, `Rename pattern to “${name}”`) },
    );
  };

  const setLength = (beats: number) => {
    if (pattern.length === beats) return;
    store.dispatch(
      { type: 'patchPattern', patternId, patch: { length: beats } },
      { label: tr(`Patrón a ${Math.round(beats / STEP)} pasos`, `Pattern to ${Math.round(beats / STEP)} steps`) },
    );
  };

  /**
   * Canal tocado por un plugin JS de instrumento: el kind interno da igual
   * (el plugin sustituye a la voz), pero se guardan sus perillas declaradas
   * para que el motor se las pase con setParams.
   */
  const addPluginChannel = (plugin: PluginInfo) => {
    const channel = createChannel('synth', project.channelOrder.length, plugin.name);
    channel.instrumentPluginId = plugin.id;
    for (const spec of plugin.params) channel.params[spec.key] = spec.default;
    routeNewChannel(store.project, channel);
    store.dispatch(
      { type: 'addChannel', channel },
      { label: tr(`Añadir "${plugin.name}" (plugin JS)`, `Add “${plugin.name}” (JS plugin)`) },
    );
    setAddMenu(null);
  };

  /** Abre o cierra el menú de «+ Añadir canal» colgado de su botón. */
  const toggleAddMenu = (el: HTMLElement) => {
    // El elemento se guarda ANTES del updater: React vacía currentTarget en
    // cuanto el manejador vuelve.
    const r = el.getBoundingClientRect();
    setAddMenu((open) => (open ? null : { x: r.left, y: r.bottom + 4, anchor: el }));
  };

  const addChannel = (kind: InstrumentKind) => {
    addInstrumentChannel(kind);
    setAddMenu(null);
  };

  return (
    <div
      ref={rootRef}
      className="rack"
      onPointerDown={() => reportActivity('Channel Rack')}
      {...keys}
      {...soundDrop.handlers}
    >
      <div className="rack-head">
        <div className="rack-pattern">
          <button
            className={`rack-play${playingPattern ? ' on' : ''}`}
            onClick={playRack}
            title={
              playingPattern
                ? tr('Parar', 'Stop')
                : tr('Escuchar este patrón (solo el Channel Rack)', 'Play this pattern (Channel Rack only)')
            }
          >
            {playingPattern ? <IconStop className="glyph" size={12} fill="currentColor" /> : <IconPlay className="glyph" size={12} fill="currentColor" />}
          </button>
          <button
            className="rack-nav"
            onClick={() => goTo(-1)}
            disabled={patternIndex <= 0}
            title={tr('Patrón anterior', 'Previous pattern')}
          >
            <IconChevron className="glyph left" size={12} />
          </button>
          <button
            className="rack-nav"
            onClick={() => goTo(1)}
            disabled={patternIndex >= project.patternOrder.length - 1}
            title={tr('Patrón siguiente', 'Next pattern')}
          >
            <IconChevron className="glyph" size={12} />
          </button>
          <span className="rack-dot" style={{ background: pattern.color }} />
          {editingName ? (
            <input
              className="rack-name-input"
              defaultValue={pattern.name}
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
            <span
              className="rack-pattern-name"
              title={tr(
                'Doble clic: renombrar · clic derecho: menú del patrón (clonar, borrar…)',
                'Double-click: rename · right-click: pattern menu (clone, delete…)',
              )}
              onDoubleClick={() => setEditingName(true)}
              onContextMenu={(e) => {
                e.preventDefault();
                setPatMenu(menuAtEvent(e));
              }}
            >
              {localizedDefaultName(pattern.name)}
            </span>
          )}
          <span className="rack-pattern-count">
            {patternIndex + 1}/{project.patternOrder.length}
          </span>
          <button className="rack-nav" onClick={addPattern} title={tr('Nuevo patrón', 'New pattern')}>
            +
          </button>
          <button
            className="rack-nav clone"
            onClick={() => clonePattern(patternId)}
            title={tr('Clonar patrón (notas incluidas)', 'Clone pattern (notes included)')}
          >
            ⧉
          </button>
        </div>
        <div className="rack-head-tools">
          <RepeatBar patternId={patternId} />
          <button
            className={`rack-len wide${graphOpen ? ' active' : ''}`}
            onClick={() => setGraphOpen((v) => !v)}
            title={tr('Editor de fuerza (velocity): la fuerza de cada paso del canal seleccionado', 'Graph editor: step velocity of the selected channel')}
          >
            {tr('Fuerza', 'Velocity')}
          </button>
          <div className="rack-lengths" title={tr('Pasos del patrón', 'Pattern steps')}>
            {LENGTH_CHOICES.map((c) => (
              <button
                key={c.steps}
                className={`rack-len${pattern.length === c.beats ? ' active' : ''}`}
                onClick={() => setLength(c.beats)}
              >
                {c.steps}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rack-filters">
        {RACK_FILTERS.map((f) => {
          const count = filterCount(f.id);
          // Los que están a cero no dicen nada, salvo el puesto y el de quitar filtros.
          if (soft && count === 0 && filterId !== f.id && f.id !== DEFAULT_FILTER_ID) return null;
          return (
            <button
              key={f.id}
              className={`rack-filter${filterId === f.id ? ' active' : ''}${count === 0 ? ' empty' : ''}`}
              title={f.title}
              onClick={() => setFilterId(f.id)}
            >
              {f.label}
              <span className="rack-filter-count">{count}</span>
            </button>
          );
        })}
        <div className="rack-search">
          <IconSearch size={12} />
          <input
            className="rack-search-input"
            type="search"
            placeholder={tr('Buscar canal…', 'Search channels…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setQuery('');
              }
            }}
          />
          {query !== '' && (
            <button className="rack-search-clear" title={tr('Limpiar búsqueda', 'Clear search')} onClick={() => setQuery('')}>
              <IconClose className="glyph" size={12} />
            </button>
          )}
        </div>
      </div>

      {soft && visibleRows.length > 0 && <RackColumns />}
      <div className="rack-rows">
        {project.channelOrder.length === 0 && !soft && (
          <div className="rack-hint">{tr('Sin canales — añade un instrumento abajo.', 'No channels — add an instrument below.')}</div>
        )}
        {project.channelOrder.length === 0 && soft && (
          <EmptyState
            icon={<IconChannelRack size={32} />}
            title={tr('Sin canales todavía', 'No channels yet')}
            actions={
              <>
                <Button look="fill" onClick={(e) => toggleAddMenu(e.currentTarget)}>{tr('Añadir canal', 'Add channel')}</Button>
                <Button onClick={() => useUiStore.getState().openWindow('composer')}>{tr('Componer un beat', 'Compose a beat')}</Button>
              </>
            }
          />
        )}
        {project.channelOrder.length > 0 && visibleRows.length === 0 && (
          <div className="rack-hint">
            {tr('Ningún canal pasa el filtro.', 'No channel matches the filter.')}{' '}
            <button
              className="rack-hint-link"
              onClick={() => {
                setFilterId(DEFAULT_FILTER_ID);
                setQuery('');
              }}
            >
              {tr('Quitar filtros', 'Clear filters')}
            </button>
          </div>
        )}
        {groupedRows.map(({ group, rows }) => {
          const bus = groupBusTrack(project, group);
          const busTrack = bus === null ? undefined : project.mixer[bus];
          return (
          <div className="rack-group" key={group.id}>
            <div
              data-rack-group={group.id}
              className={`rack-group-head${isGroupTarget(group.id) ? ' drop' : ''}`}
              style={{ borderLeftColor: group.color }}
              onDragOver={(e) => dragOverTarget(e, { kind: 'group', groupId: group.id })}
              onDrop={(e) => dropChannel(e, { kind: 'group', groupId: group.id })}
            >
              <button
                className="rack-group-fold"
                title={group.collapsed ? tr('Desplegar carpeta', 'Expand folder') : tr('Plegar carpeta', 'Collapse folder')}
                onClick={() =>
                  patchGroup(group.id, { collapsed: !group.collapsed }, tr('Plegar carpeta', 'Collapse folder'))
                }
              >
                <IconChevron className={`glyph${group.collapsed ? '' : ' down'}`} size={12} />
              </button>
              {renamingGroupId === group.id ? (
                <input
                  className="rack-group-name-input"
                  defaultValue={group.name}
                  autoFocus
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name && name !== group.name) patchGroup(group.id, { name }, tr('Renombrar carpeta', 'Rename folder'));
                    setRenamingGroupId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') setRenamingGroupId(null);
                  }}
                />
              ) : (
                <button
                  className="rack-group-name"
                  title={tr('Doble clic para renombrar', 'Double-click to rename')}
                  onDoubleClick={() => setRenamingGroupId(group.id)}
                  onClick={() =>
                    patchGroup(group.id, { collapsed: !group.collapsed }, tr('Plegar carpeta', 'Collapse folder'))
                  }
                >
                  {group.name}
                </button>
              )}
              <span className="rack-group-count">{rows.length}</span>
              {/* Bus de la carpeta: la pista de mixer donde suma la sección. Con
                  bus se pinta además su fader, que es "bajar toda la percusión"
                  sin abrir el mixer. */}
              <button
                className={`rack-group-bus${bus !== null ? ' on' : ''}`}
                title={
                  bus !== null
                    ? tr(
                        `Suma en la pista ${bus} (${busTrack?.name ?? ''}) — clic para cambiarla`,
                        `Sums into track ${bus} (${busTrack?.name ?? ''}) — click to change it`,
                      )
                    : tr(
                        'Sin bus: la carpeta solo organiza. Clic para darle una pista de mixer',
                        'No bus: the folder only organizes. Click to give it a mixer track',
                      )
                }
                onPointerDown={(e) => {
                  e.stopPropagation();
                  const el = e.currentTarget;
                  const r = el.getBoundingClientRect();
                  setBusMenu((open) =>
                    open && open.groupId === group.id
                      ? null
                      : { x: r.left, y: r.bottom + 4, anchor: el, groupId: group.id },
                  );
                }}
              >
                {bus !== null ? `Bus ${bus}` : 'Bus —'}
              </button>
              {bus !== null && busTrack && (
                <Knob
                  value={busTrack.volume}
                  min={0}
                  max={2}
                  defaultValue={1}
                  magnet={1}
                  size={20}
                  name={tr('Volumen del bus', 'Bus volume')}
                  format={formatGain}
                  onChange={(v) => setGroupBusVolume(bus, v)}
                  paramRef={{ kind: 'mixer', trackIndex: bus, param: 'volume' }}
                />
              )}
              <button
                className={`rack-group-btn mute${groupFlagOn(group.id, 'mute') ? ' on' : ''}`}
                title={tr('Mute de toda la carpeta', 'Mute the whole folder')}
                onClick={() => toggleGroupFlag(group.id, 'mute')}
              >
                M
              </button>
              <button
                className={`rack-group-btn solo${groupFlagOn(group.id, 'solo') ? ' on' : ''}`}
                title={tr('Solo de toda la carpeta', 'Solo the whole folder')}
                onClick={() => toggleGroupFlag(group.id, 'solo')}
              >
                S
              </button>
              <label className="rack-group-color" title={tr('Color de la carpeta', 'Folder color')}>
                <input
                  type="color"
                  value={group.color}
                  onChange={(e) => patchGroup(group.id, { color: e.target.value }, tr('Color de carpeta', 'Folder color'))}
                />
              </label>
              <button
                className="rack-group-btn"
                title={tr('Deshacer la carpeta (los canales se quedan sueltos)', 'Ungroup the folder (channels stay loose)')}
                onClick={() => dissolveGroup(group.id)}
              >
                <IconClose className="glyph" size={12} />
              </button>
              {soundDrop.over && isGroupTarget(group.id) && <DropHint text={newHere} />}
            </div>
            {!group.collapsed && rows.map(renderRow)}
            {!group.collapsed && rows.length === 0 && (
              <div
                data-rack-group={group.id}
                className={`rack-group-empty${isGroupTarget(group.id) ? ' drop' : ''}`}
                onDragOver={(e) => dragOverTarget(e, { kind: 'group', groupId: group.id })}
                onDrop={(e) => dropChannel(e, { kind: 'group', groupId: group.id })}
              >
                {tr(
                  'Carpeta vacía — arrástrale canales por su nombre (o muévelos desde su menú).',
                  'Empty folder — drag channels in by their name (or move them from their menu).',
                )}
              </div>
            )}
          </div>
          );
        })}
        {/* Zona de sueltos: además de alojar los canales sin carpeta, es donde
            se suelta uno para SACARLO de la suya, así que se deja una franja
            viva debajo de la última fila aunque no haya nada. */}
        <div
          className={`rack-loose${dragId !== null ? ' active' : ''}${
            dropAt?.kind === 'loose' ? ' drop' : ''
          }`}
          onDragOver={(e) => dragOverTarget(e, { kind: 'loose' })}
          onDrop={(e) => dropChannel(e, { kind: 'loose' })}
        >
          {looseRows.map(renderRow)}
          {soundDrop.over?.kind === 'loose' && (
            <div className="rack-drop-end">
              {soundDrop.many ? tr('Canales nuevos al final', 'New channels at the end') : tr('Canal nuevo al final', 'New channel at the end')}
            </div>
          )}
          {dragId !== null && (
            <div className="rack-loose-hint">
              {tr('Suelta aquí para dejarlo fuera de las carpetas', 'Drop here to keep it out of any folder')}
            </div>
          )}
        </div>
      </div>

      {graphOpen && graphRow && (
        <VelocityGraph
          channel={graphRow.channel}
          patternId={patternId}
          notes={pattern.notes[graphRow.id] ?? EMPTY_NOTES}
          steps={steps}
          patternLength={pattern.length}
        />
      )}

      {rollAt && rollNotes[0] && (
        <RollPanel
          key={`${rollAt.channelId}:${rollAt.step}`}
          at={rollAt}
          title={tr(
            `Redoble · ${localizedDefaultName(project.channels[rollAt.channelId]?.name ?? '')}, paso ${stepIndexOf(rollNotes[0]) + 1}`,
            `Roll · ${localizedDefaultName(project.channels[rollAt.channelId]?.name ?? '')}, step ${stepIndexOf(rollNotes[0]) + 1}`,
          )}
          note={rollNotes[0]}
          room={pattern.length - stepIndexOf(rollNotes[0]) * STEP}
          onChange={(change) => changeRoll(rollAt.channelId, rollNotes, change)}
          onClose={() => setRollAt(null)}
        />
      )}

      {patMenu && (
        <MenuPortal
          anchor={patMenu.anchor}
          x={patMenu.x}
          y={patMenu.y}
          className="rack-pat-menu"
          onClose={() => setPatMenu(null)}
        >
          <div className="rack-chan-menu-title" style={{ borderLeftColor: pattern.color }}>
            {localizedDefaultName(pattern.name)}
          </div>
          <button
            className="menu-item"
            onClick={() => {
              setEditingName(true);
              setPatMenu(null);
            }}
          >
            {tr('Renombrar…', 'Rename…')}
          </button>
          <label className="menu-item rack-chan-color">
            {tr('Cambiar color', 'Change color')}
            <input
              type="color"
              value={pattern.color}
              onChange={(e) => setPatternColor(patternId, e.target.value)}
            />
          </label>
          <button
            className="menu-item"
            title={tr('Copia el patrón con sus notas justo después de este', 'Copies the pattern with its notes right after this one')}
            onClick={() => {
              clonePattern(patternId);
              setPatMenu(null);
            }}
          >
            {tr('Clonar patrón', 'Clone pattern')}
          </button>
          <RepeatBar patternId={patternId} onDone={() => setPatMenu(null)} />
          {/* Siempre queda uno: el core LANZA al borrar el último. */}
          {canRemovePattern() && (
            <>
              <div className="menu-sep" />
              <button
                className="menu-item danger"
                title={
                  clipsOfPattern > 0
                    ? tr(
                        `Se lleva ${clipsOfPattern} clip(s) de la playlist — Ctrl+Z lo devuelve todo`,
                        `Takes ${clipsOfPattern} clip(s) from the playlist with it — Ctrl+Z brings it all back`,
                      )
                    : tr('Ctrl+Z lo devuelve', 'Ctrl+Z brings it back')
                }
                onClick={() => {
                  removePattern(patternId);
                  setPatMenu(null);
                }}
              >
                {tr('Borrar patrón', 'Delete pattern')}
                {clipsOfPattern > 0 && (
                  <span className="menu-shortcut">{clipsOfPattern} clip(s)</span>
                )}
              </button>
            </>
          )}
        </MenuPortal>
      )}

      {chanMenu && menuChannel && (
        <MenuPortal
          anchor={chanMenu.anchor}
          x={chanMenu.x}
          y={chanMenu.y}
          className="rack-chan-menu"
          onClose={() => setChanMenu(null)}
        >
          <div className="rack-chan-menu-title" style={{ borderLeftColor: menuChannel.color }}>
            {menuChannel.name}
          </div>
          <button
            className="menu-item"
            title={tr(
              'Todo lo que se le puede hacer a este sonido: perillas, recorte, efectos propios y mezcla',
              'Everything you can do to this sound: knobs, trim, its own effects and mix',
            )}
            onClick={() => {
              openSoundEditor(chanMenu.id);
              setChanMenu(null);
            }}
          >
            {tr('Editor de sonido…', 'Sound editor…')}
          </button>
          <button
            className="menu-item"
            title={tr('Editar las notas de este canal', 'Edit this channel’s notes')}
            onClick={() => {
              openPianoRoll(chanMenu.id);
              setChanMenu(null);
            }}
          >
            Piano Roll
          </button>
          <DuckMenuItem at={{ chain: 'channel', channelId: chanMenu.id }} onDone={() => setChanMenu(null)} />
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => {
              fillEvery(chanMenu.id, 2);
              setChanMenu(null);
            }}
          >
            {tr('Llenar cada 2 pasos', 'Fill every 2 steps')}
          </button>
          <button
            className="menu-item"
            onClick={() => {
              fillEvery(chanMenu.id, 4);
              setChanMenu(null);
            }}
          >
            {tr('Llenar cada 4 pasos', 'Fill every 4 steps')}
          </button>
          <button
            className="menu-item"
            onClick={() => {
              fillEvery(chanMenu.id, 1);
              setChanMenu(null);
            }}
          >
            {tr('Llenar todos los pasos', 'Fill every step')}
          </button>
          {menuNotes > 0 && (
            <button
              className="menu-item"
              onClick={() => {
                clearChannel(chanMenu.id);
                setChanMenu(null);
              }}
            >
              {tr('Vaciar canal en este patrón', 'Clear channel in this pattern')}
            </button>
          )}
          <div className="menu-sep" />
          <button
            className="menu-item"
            title={tr('Reparte pasos al azar (los pulsos pesan más) con velocity variada', 'Scatters random steps (beats weigh more) with varied velocity')}
            onClick={() => {
              randomizeSteps(chanMenu.id);
              setChanMenu(null);
            }}
          >
            {tr('Randomizar pasos', 'Randomize steps')}
          </button>
          {menuNotes > 0 && (
            <button
              className="menu-item"
              title={tr('Corre un pelín el timing y varía la velocity de lo que ya hay', 'Nudges the timing slightly and varies the velocity of what’s there')}
              onClick={() => {
                humanizeSteps(chanMenu.id);
                setChanMenu(null);
              }}
            >
              {tr('Humanizar', 'Humanize')}
            </button>
          )}
          <div className="menu-sep" />
          <div className="rack-add-sep">{tr('Swing de este canal', 'This channel’s swing')}</div>
          {(
            [
              [tr(`Seguir el tema (${formatMpc(project.swing)})`, `Follow the song (${formatMpc(project.swing)})`), null],
              [tr('Recto', 'Straight'), 0],
            ] as const
          ).map(([label, swing]) => (
            <button
              key={label}
              className="menu-item"
              role="menuitemradio"
              aria-checked={ownSwing(menuChannel) === swing}
              onClick={() => {
                store.dispatch(channelSwingCommand(chanMenu.id, swing), {
                  label: tr(`Swing de ${menuChannel.name}`, `${menuChannel.name} swing`),
                });
                setChanMenu(null);
              }}
            >
              <span>
                {/* La marca de Clásico; en Suave la pone `aria-checked`, en su columna. */}
                {ownSwing(menuChannel) === swing && <span className="menu-tick">✓ </span>}
                {label}
              </span>
            </button>
          ))}
          <button
            className="menu-item"
            role="menuitemradio"
            aria-checked={(ownSwing(menuChannel) ?? 0) > 0}
            onClick={() => {
              useUiStore.setState({ channelEditorTab: 'mix' });
              openSoundEditor(chanMenu.id);
              setChanMenu(null);
            }}
          >
            <span>
              {(ownSwing(menuChannel) ?? 0) > 0 && <span className="menu-tick">✓ </span>}
              {(ownSwing(menuChannel) ?? 0) > 0
                ? tr(`Propio: ${formatMpc(ownSwing(menuChannel)!)}…`, `Its own: ${formatMpc(ownSwing(menuChannel)!)}…`)
                : tr('Propio…', 'Its own…')}
            </span>
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => {
              setRenamingId(chanMenu.id);
              setChanMenu(null);
            }}
          >
            {tr('Renombrar…', 'Rename…')}
          </button>
          <button
            className="menu-item"
            title={tr('Una copia debajo, con sus notas en todos los patrones', 'A copy below, with its notes in every pattern')}
            onClick={() => {
              duplicateChannel(chanMenu.id, true);
              setChanMenu(null);
            }}
          >
            {tr('Duplicar canal', 'Duplicate channel')}
          </button>
          <button
            className="menu-item"
            title={tr('El mismo sonido, con su mezcla y sus efectos, sin ninguna nota', 'The same sound, with its mix and effects, without any notes')}
            onClick={() => {
              duplicateChannel(chanMenu.id, false);
              setChanMenu(null);
            }}
          >
            {tr('Duplicar sin notas', 'Duplicate without notes')}
          </button>
          <label className="menu-item rack-chan-color">
            {tr('Cambiar color', 'Change color')}
            <input
              type="color"
              value={menuChannel.color}
              onChange={(e) => setChannelColor(chanMenu.id, e.target.value)}
            />
          </label>
          <div className="menu-sep" />
          <div className="rack-add-sep">{tr('Carpeta', 'Folder')}</div>
          {project.channelGroupOrder
            .map((gid) => project.channelGroups[gid])
            .filter((g): g is ChannelGroup => g !== undefined)
            .map((g) => (
              <button
                key={g.id}
                className="menu-item"
                role="menuitemradio"
                aria-checked={menuChannel.groupId === g.id}
                onClick={() => {
                  moveToGroup(chanMenu.id, g.id);
                  setChanMenu(null);
                }}
              >
                {g.name}
              </button>
            ))}
          {menuChannel.groupId && (
            <button
              className="menu-item"
              onClick={() => {
                moveToGroup(chanMenu.id, '');
                setChanMenu(null);
              }}
            >
              {tr('Sacar de la carpeta', 'Remove from folder')}
            </button>
          )}
          <button
            className="menu-item"
            onClick={() => {
              addGroup(chanMenu.id);
              setChanMenu(null);
            }}
          >
            {tr('Carpeta nueva con este canal…', 'New folder with this channel…')}
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item danger"
            onClick={() => {
              deleteChannel(chanMenu.id);
              setChanMenu(null);
            }}
          >
            {tr('Borrar canal', 'Delete channel')}
          </button>
        </MenuPortal>
      )}

      {busMenu && project.channelGroups[busMenu.groupId] && (
        <MenuPortal
          anchor={busMenu.anchor}
          x={busMenu.x}
          y={busMenu.y}
          className="rack-bus-menu"
          onClose={() => setBusMenu(null)}
        >
          <div className="rack-add-sep">
            {tr(
              `Bus de «${project.channelGroups[busMenu.groupId]!.name}»`,
              `“${project.channelGroups[busMenu.groupId]!.name}” bus`,
            )}
          </div>
          {(() => {
            const groupId = busMenu.groupId;
            const current = groupBusTrack(project, project.channelGroups[groupId]);
            const free = freeBusTrack(project);
            return (
              <>
                {free !== null && (
                  <button
                    className="menu-item"
                    title={tr(
                      'Le da la primera pista de mixer libre y la bautiza con el nombre de la carpeta',
                      'Gives it the first free mixer track and names it after the folder',
                    )}
                    onClick={() => {
                      createGroupBus(groupId);
                      setBusMenu(null);
                    }}
                  >
                    {tr(`Estrenar la pista ${free}`, `Use new track ${free}`)}
                  </button>
                )}
                {current !== null && (
                  <button
                    className="menu-item"
                    title={tr(
                      'La carpeta vuelve a ser solo organización; los canales siguen sonando donde estaban',
                      'The folder goes back to just organizing; channels keep playing where they were',
                    )}
                    onClick={() => {
                      setGroupBus(groupId, null);
                      setBusMenu(null);
                    }}
                  >
                    {tr('Sin bus', 'No bus')}
                  </button>
                )}
                <div className="rack-add-sep">{tr('Pistas del mixer', 'Mixer tracks')}</div>
                <div className="rack-bus-list">
                  {project.mixer.map((track, i) =>
                    i === 0 ? null : (
                      <button
                        key={track.id}
                        className="menu-item"
                        role="menuitemradio"
                        aria-checked={current === i}
                        onClick={() => {
                          setGroupBus(groupId, i);
                          setBusMenu(null);
                        }}
                      >
                        {i} · {track.name}
                      </button>
                    ),
                  )}
                </div>
              </>
            );
          })()}
        </MenuPortal>
      )}

      <div className="rack-addrow">
        <div className="rack-add">
          {/* Con el rack vacío ya lo ofrece el hueco, en grande; en «Clásico», no. */}
          {(project.channelOrder.length > 0 || !soft) && (
            <button
              className="rack-add-btn"
              aria-haspopup="menu"
              aria-expanded={addMenu !== null}
              onPointerDown={(e) => {
                // Abre en pointerdown y CORTA la propagación: MenuPortal escucha
                // el cierre en la ventana, así que sin esto el mismo clic que
                // abre el menú lo cerraría acto seguido.
                if (e.button !== 0) return;
                e.stopPropagation();
                toggleAddMenu(e.currentTarget);
              }}
              onClick={(e) => {
                // Enter/Espacio (y un click() programático) solo llegan aquí: sin
                // esto el menú no se abría con teclado. El clic de ratón ya lo
                // atendió el pointerdown.
                if (isKeyboardClick(e)) toggleAddMenu(e.currentTarget);
              }}
            >
              {soft ? <><IconPlus size={14} />{tr('Añadir canal', 'Add channel')}</> : tr('+ Añadir canal', '+ Add channel')}
            </button>
          )}
          <button
            className="rack-add-btn"
            title={tr(
              'Agrupa canales para no perderte; dale un bus y además se mezclan juntos',
              'Groups channels so you don’t get lost; give it a bus and they also mix together',
            )}
            onClick={() => addGroup()}
          >
            {soft ? tr('Nueva carpeta', 'New folder') : tr('+ Carpeta', '+ Folder')}
          </button>
          {addMenu && (
            <MenuPortal
              anchor={addMenu.anchor}
              x={addMenu.x}
              y={addMenu.y}
              className="fx-pick-menu"
              onClose={() => setAddMenu(null)}
            >
              <SearchList
                label={tr('Buscar instrumento', 'Search instruments')}
                memory="instruments"
                classic={CLASSIC_ADD}
                find={(query, recent) => channelMenu({ query, plugins: instrumentPlugins, recent })}
                onPick={({ kind, plugin }) => {
                  if (kind) addChannel(kind);
                  else if (plugin) addPluginChannel(plugin);
                }}
                empty={tr('Ningún instrumento se llama así', 'No instrument matches that name')}
              />
            </MenuPortal>
          )}
        </div>
      </div>
    </div>
  );
}

/** Qué es cada columna: las dos perillas eran iguales y no decían cuál era cuál. */
function RackColumns() {
  return (
    <div className="rack-columns" aria-hidden="true">
      <div className="rack-columns__lead">
        <span className="rack-columns__vol">{tr('Vol', 'Vol')}</span>
        <span className="rack-columns__pan">Pan</span>
        <span className="rack-columns__mix">{tr('Pista', 'Track')}</span>
      </div>
    </div>
  );
}

/** La ventana del rack sigue a sus filas mientras nadie la haya cambiado de alto. */
function useRackHeight(soft: boolean, lines: { rows: number; groups: number }, graph: boolean): void {
  const height = rackHeightFor(lines, graph);
  // Cambia sin que cambien las filas al restaurar el escritorio, que llega después.
  const known = useRackContent((s) => s.height);
  useLayoutEffect(() => {
    const before = known ?? height;
    setRackContent(height);
    const { windows } = useUiStore.getState();
    const { detached } = useDetachedStore.getState();
    if (!soft || before === height || detached['channelRack'] || isMarkedMaximized('channelRack')) return;
    const box = windows.channelRack;
    const others = Object.entries(windows).filter(([id, w]) => id !== 'channelRack' && w.open && !detached[id as keyof typeof windows]).map(([, w]) => w);
    const h = followRows(box, before, height, others, workspaceArea().h, windowMinimum('channelRack').h);
    if (h === null) return;
    useUiStore.setState({ windows: { ...windows, channelRack: { ...box, h } } });
    // No lo ha movido nadie a mano: al cambiar el escritorio, el reparto sigue siendo el suyo.
    syncReflowKey();
  }, [soft, height, known]);
}

const EMPTY_NOTES: readonly Note[] = [];
const NO_ROLLS: ReadonlyMap<number, RollBar[]> = new Map();

// ── Fila de canal ────────────────────────────────────────────────────────────

/** Lo que una fila le pide al rack. */
interface RowActions {
  /** Toque de una celda dentro del gesto de pintar del rack. */
  touchStep: (channelId: Id, op: StepOp, step: number, noteIds: readonly string[], view: Window) => void;
  /** Alt+clic en un paso encendido: el panel de su redoble. */
  openRoll: (channelId: Id, step: number, cell: Element) => void;
  renameDone: () => void;
  /** Arrastre desde el nombre (el asa). */
  dragStart: (channelId: Id, e: ReactDragEvent<HTMLElement>) => void;
  dragEnd: () => void;
  /** La fila entera acepta el drop de otro canal. */
  dragOver: (channelId: Id, e: ReactDragEvent<HTMLElement>) => void;
  drop: (channelId: Id, e: ReactDragEvent<HTMLElement>) => void;
  /** Clic derecho en el nombre: abre el menú contextual del canal. */
  menu: (channelId: Id, e: ReactMouseEvent<HTMLElement>) => void;
}

interface ChannelRowProps {
  channelId: Id;
  /** Índice en channelOrder (lo usa previewNote). */
  channelIndex: number;
  patternId: Id;
  steps: number;
  selected: boolean;
  /**
   * Bus de la carpeta del canal, o null si no está en una con bus. Sirve para
   * que la chapa de pista no mienta: un canal sin pista propia dentro de una
   * carpeta con bus NO sale por el Master, sale por el bus.
   */
  busTrack: number | null;
  /**
   * Pista de mixer donde de verdad compila el canal (`trackOfChannel`,
   * `@orbit/core`): la suya si tiene, o el bus de su carpeta si no. Es la que
   * hay que pasarle a cualquier vista que mida señal (nivel, espectro) — la
   * cruda `channel.mixerTrack` mentiría con un canal sin pista propia dentro
   * de una carpeta con bus.
   */
  effectiveTrack: number;
  /** Suena ahora mismo (mute/solo resueltos): enciende el LED. */
  audible: boolean;
  /** Pasos que el gesto en curso va a pintar / borrar en este canal (se ven ya). */
  pendingAdds: readonly number[] | undefined;
  pendingRemoves: readonly number[] | undefined;
  /** El nombre está en modo edición (lo pide el menú contextual). */
  renaming: boolean;
  /** Esta fila es la que se está arrastrando (se pinta apagada). */
  dragging: boolean;
  /** Guía de inserción: por dónde caería el canal arrastrado. */
  dropSide: 'before' | 'after' | null;
  /** Qué pasaría al soltar aquí el sonido que se arrastra. */
  dropHint: string | null;
  actions: RefObject<RowActions>;
}

/** Dónde está el nombre de un canal; con el rack desplazado, el borde por el que se fue. */
function inSight(el: HTMLElement) {
  const box = el.getBoundingClientRect();
  const view = el.closest('.iw-body, .detached-fill')?.getBoundingClientRect();
  return view ? pulledInto(view, box) : box;
}

/**
 * Una fila, que se repinta sola: con lo de su canal y sus notas en este patrón. Mover una
 * perilla de otro canal o un fader no la toca.
 */
const ChannelRow = memo(function ChannelRow(props: ChannelRowProps) {
  const { channelId, patternId } = props;
  const project = useProjectParts('Fila del rack', [`channel:${channelId}`, `notes:${patternId}:${channelId}`, 'patterns:shape']);
  const channel = project.channels[channelId];
  const pattern = project.patterns[patternId];
  if (!channel || !pattern) return null;
  return <RowBody {...props} channel={channel} notes={pattern.notes[channelId] ?? EMPTY_NOTES} patternLength={pattern.length} />;
});

function RowBody({
  channel,
  channelIndex,
  notes,
  steps,
  patternLength,
  selected,
  busTrack,
  effectiveTrack,
  audible,
  pendingAdds,
  pendingRemoves,
  renaming,
  dragging,
  dropSide,
  dropHint,
  actions,
}: ChannelRowProps & { channel: Channel; notes: readonly Note[]; patternLength: number }) {
  const act = () => actions.current;
  const soft = useUiStyle() === 'soft';
  const [editingMix, setEditingMix] = useState(false);
  /** Las flechas de probar sonidos: solo si el suyo tiene con quién compararse. */
  const canStep = useLibraryIndex((s) => channel.sampleId !== undefined && s.rings.has(channel.sampleId));
  const nameRef = useRef<HTMLSpanElement>(null);
  // El sonido que se acaba de poner se lee en la burbuja: el canal se puede llamar
  // «Bombo», y con las flechas delante su nombre no cabe entero.
  const trial = useSoundTrial((s) => (s.channelId === channel.id ? s : null));
  useEffect(() => {
    if (!trial) return undefined;
    const owner: BubbleOwner = {
      box: () => inSight(nameRef.current!),
      anchor: () => nameRef.current,
      content: () => ({ name: trial.place, text: trial.name }),
      full: () => ({ name: '', text: trial.name }),
      readOnly: true,
      commit: () => false,
      focus: () => {},
    };
    bubble.nudge(owner, TRIAL_SHOW_MS);
    return () => bubble.drop(owner);
  }, [trial]);
  const cancelMix = useRef(false);
  const cancelRename = useRef(false);
  /** Va al bus por no tener pista propia: la chapa enseña el bus, no la M. */
  const viaBus = busTrack !== null && channel.mixerTrack === 0;

  // Vista propia del plugin de INSTRUMENTO (no de un insert de su cadena):
  // solo si el archivo declara `createView`, igual que en el mixer y en la
  // pestaña "Efectos" del editor de canal. El código no se ejecuta aquí — cruza
  // como texto al worker de la vista (ver `view-session.ts`).
  const plugins = usePluginsStore((s) => s.plugins);
  const sources = usePluginsStore((s) => s.sources);
  const instrumentPlugin = channel.instrumentPluginId
    ? plugins.find((p) => p.id === channel.instrumentPluginId)
    : undefined;
  const instrumentPluginSource = instrumentPlugin?.view
    ? sources.get(instrumentPlugin.id)
    : undefined;
  const [viewMenu, setViewMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);

  const commitRename = (raw: string) => {
    act().renameDone();
    if (cancelRename.current) {
      cancelRename.current = false;
      return;
    }
    const name = raw.trim();
    if (!name || name === channel.name) return;
    store.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: { name } },
      { label: tr(`Renombrar canal a "${name}"`, `Rename channel to “${name}”`) },
    );
  };

  const previewKey = useRef(60);
  const melodic = notes.some(isMelodic);

  // Notas por celda (solo en modo steps).
  const cells: Note[][] = Array.from({ length: steps }, () => []);
  if (!melodic) {
    for (const n of notes) {
      const idx = stepIndexOf(n);
      if (idx >= 0 && idx < steps) cells[idx]?.push(n);
    }
  }
  const rolls = melodic ? NO_ROLLS : rollBars(notes, steps);

  const toggleMuteSolo = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (e.ctrlKey || e.metaKey) {
      store.dispatch(
        { type: 'patchChannel', channelId: channel.id, patch: { solo: !channel.solo } },
        {
          label: channel.solo
            ? tr(`Quitar solo de ${channel.name}`, `Unsolo ${channel.name}`)
            : tr(`Solo de ${channel.name}`, `Solo ${channel.name}`),
        },
      );
    } else {
      store.dispatch(
        { type: 'patchChannel', channelId: channel.id, patch: { mute: !channel.mute } },
        {
          label: channel.mute
            ? tr(`Activar ${channel.name}`, `Unmute ${channel.name}`)
            : tr(`Silenciar ${channel.name}`, `Mute ${channel.name}`),
        },
      );
    }
  };

  const setVolume = (volume: number) =>
    store.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: { volume } },
      { label: tr(`Volumen de ${channel.name}`, `${channel.name} volume`), mergeKey: `rack:${channel.id}:vol` },
    );

  const setPan = (pan: number) =>
    store.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: { pan } },
      { label: tr(`Pan de ${channel.name}`, `${channel.name} pan`), mergeKey: `rack:${channel.id}:pan` },
    );

  const select = () =>
    useUiStore.setState((s) => ({
      ...selectionFor(channel.kind, channel.id),
      // Pegado debajo del rack, el Editor de canal enseña el elegido.
      ...(dockedBelow(s.windows.channelRack, s.windows.channelEditor) ? { channelEditorId: channel.id } : null),
    }));

  /**
   * Editor de sonido del canal. Es lo que abre el doble clic desde ahora: al
   * hacerlo sobre un sonido lo que se quiere es TOCARLO (bajarle el reverb,
   * acortarlo, invertirlo), no escribir notas — el Piano Roll sigue a un clic
   * en el menú contextual y en la franja de melodía.
   */
  const openSoundEditor = () => {
    useUiStore.setState({
      ...selectionFor(channel.kind, channel.id),
      channelEditorId: channel.id,
    });
    useUiStore.getState().openWindow('channelEditor');
  };

  const preview = (on: boolean) => {
    if (on) {
      ensureAudioReady();
      previewKey.current = stepKey(store.project, channel);
    }
    previewNote(channelIndex, previewKey.current, on);
  };

  const commitMix = (raw: string) => {
    setEditingMix(false);
    if (cancelMix.current) {
      cancelMix.current = false;
      return;
    }
    const parsed = Math.round(Number(raw));
    if (!Number.isFinite(parsed)) return;
    const mixerTrack = Math.min(25, Math.max(0, parsed));
    if (mixerTrack === channel.mixerTrack) return;
    store.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: { mixerTrack } },
      { label: `${channel.name} → ${defaultMixerTrackName(mixerTrack)}` },
    );
  };

  const knobs = (
    <>
      <Knob
        value={channel.volume}
        min={0}
        max={2}
        defaultValue={0.78}
        magnet={1}
        size={22}
        name={tr('Volumen', 'Volume')}
        format={formatGain}
        onChange={setVolume}
        paramRef={{ kind: 'channelMix', channelId: channel.id, param: 'volume' }}
      />
      <Knob
        value={channel.pan}
        min={-1}
        max={1}
        defaultValue={0}
        size={22}
        name="Pan"
        format={formatPan}
        onChange={setPan}
        paramRef={{ kind: 'channelMix', channelId: channel.id, param: 'pan' }}
      />
    </>
  );

  return (
    <>
    <div
      data-rack-row={channel.id}
      className={`rack-row${selected ? ' sel' : ''}${dragging ? ' dragging' : ''}${
        dropSide ? ` drop-${dropSide}` : dropHint ? ' drop-swap' : ''
      }`}
      onDragOver={(e) => act().dragOver(channel.id, e)}
      onDrop={(e) => act().drop(channel.id, e)}
    >
      {/* Fija al desplazar los pasos de lado (`usePinnedLead`). */}
      <div className="rack-row-lead">
        <button
          className={`rack-led${audible ? ' on' : ''}${channel.solo ? ' solo' : ''}`}
          title={tr('Silenciar canal (Ctrl+clic: solo)', 'Mute channel (Ctrl+click: solo)')}
          onClick={toggleMuteSolo}
        />
        {!soft && knobs}
        {renaming ? (
          <input
            className="rack-rename-input"
            defaultValue={channel.name}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => commitRename(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                cancelRename.current = true;
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <span ref={nameRef} className={`rack-name-cell${canStep ? ' can-step' : ''}`}>
          <button
            className={`rack-name${selected ? ' sel' : ''}`}
            style={{ borderLeftColor: channel.color }}
            title={tr(
              `${channel.name} — clic: seleccionar · doble clic: editor de sonido · mantener: escuchar · arrastrar: mover de sitio o de carpeta · clic derecho: menú (Piano Roll incluido)`,
              `${channel.name} — click: select · double-click: sound editor · hold: preview · drag: reorder or move to a folder · right-click: menu (Piano Roll included)`,
            )}
            draggable
            onDragStart={(e) => {
              // El arrastre se lleva el puntero: sin esto la nota de la audición
              // se queda sonando (no llega ningún pointerup).
              preview(false);
              act().dragStart(channel.id, e);
            }}
            onDragEnd={() => act().dragEnd()}
            onClick={select}
            onDoubleClick={openSoundEditor}
            onContextMenu={(e) => act().menu(channel.id, e)}
            onPointerDown={(e) => {
              if (e.button === 0) preview(true);
            }}
            onPointerUp={() => preview(false)}
            onPointerLeave={() => preview(false)}
            onPointerCancel={() => preview(false)}
          >
            <span className="rack-name-text">{localizedDefaultName(channel.name)}</span>
          </button>
          {canStep && (
            <span className="rack-sound-steps">
              {([-1, 1] as const).map((delta) => (
                <button
                  key={delta}
                  className={`rack-sound-step${delta < 0 ? ' back' : ''}`}
                  tabIndex={-1}
                  title={
                    delta < 0
                      ? tr('Sonido anterior, con las mismas notas (Mayús+↑)', 'Previous sound, same notes (Shift+↑)')
                      : tr('Sonido siguiente, con las mismas notas (Mayús+↓)', 'Next sound, same notes (Shift+↓)')
                  }
                  onClick={() => {
                    select();
                    stepSound(channel.id, delta);
                  }}
                >
                  <IconChevron size={12} />
                </button>
              ))}
            </span>
          )}
          </span>
        )}
        {soft && knobs}
        {editingMix ? (
          <input
            className="rack-mix-input"
            type="number"
            min={0}
            max={25}
            defaultValue={channel.mixerTrack}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => commitMix(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') {
                cancelMix.current = true;
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <button
            className={`rack-mix${viaBus ? ' via-bus' : ''}`}
            title={
              busTrack === null
                ? tr('Pista de mixer (clic para cambiar)', 'Mixer track (click to change)')
                : viaBus
                  ? tr(
                      `Sin pista propia: sale por el bus ${busTrack} de su carpeta (clic para darle una)`,
                      `No track of its own: goes out through its folder’s bus ${busTrack} (click to give it one)`,
                    )
                  : tr(
                      `Pista ${channel.mixerTrack}, y de ahí al bus ${busTrack} de su carpeta`,
                      `Track ${channel.mixerTrack}, then into its folder’s bus ${busTrack}`,
                    )
            }
            onClick={() => setEditingMix(true)}
          >
            {viaBus ? `B${busTrack}` : channel.mixerTrack === 0 ? 'M' : channel.mixerTrack}
          </button>
        )}

        {instrumentPlugin?.view && instrumentPluginSource && (
          <button
            className={`rack-view-btn${viewMenu ? ' on' : ''}`}
            title={tr(`Ver «${instrumentPlugin.name}»`, `View “${instrumentPlugin.name}”`)}
            onClick={(e) => {
              e.stopPropagation();
              setViewMenu((open) =>
                open ? null : { x: e.clientX, y: e.clientY, anchor: e.currentTarget },
              );
            }}
          >
            ⧉
          </button>
        )}
        {/* La ranura existe SIEMPRE: sin ella, las filas con plugin medían 27 px
            más y los pasos quedaban a la derecha de su graph de velocity. */}
        {(!instrumentPlugin?.view || !instrumentPluginSource) && (
          <span className="rack-view-spacer" aria-hidden="true" />
        )}
      </div>

      {melodic ? (
        <MiniPreview
          notes={notes}
          patternLength={patternLength}
          steps={steps}
          color={channel.color}
          onOpen={() => openPianoRoll(channel.id)}
        />
      ) : (
        <div className="rack-steps" onContextMenu={(e) => e.preventDefault()}>
          {cells.map((cellNotes, i) => {
            const removing = pendingRemoves?.includes(i) ?? false;
            const occupied = cellNotes.length > 0 && !removing;
            // Lo que el gesto va a pintar ya se ve pintado (se despacha al soltar).
            const filled = occupied || (pendingAdds?.includes(i) ?? false);
            const first = occupied ? cellNotes[0] : undefined;
            const vel = first ? first.velocity : DEFAULT_VELOCITY;
            // En el acabado suave la fuerza es la altura del relleno, como en la pestaña Fuerza.
            const opacity = soft
              ? 1
              : Math.abs(vel - DEFAULT_VELOCITY) < 0.001 ? 1 : Math.max(0.15, Math.min(1, vel));
            const ids = () => cellNotes.map((n) => n.id);
            const viewOf = (el: Element) => el.ownerDocument.defaultView ?? window;
            return (
              <StepCell
                key={i}
                index={i}
                patternLength={patternLength}
                fill={filled ? channel.color : null}
                opacity={opacity}
                level={soft ? Math.max(0.16, Math.min(1, vel)) : 1}
                bars={removing ? undefined : rolls.get(i)}
                color={channel.color}
                onPointerDown={(e) => {
                  e.preventDefault();
                  const view = viewOf(e.currentTarget);
                  if (e.button === 0 && e.altKey && (occupied || (!filled && rolls.has(i)))) {
                    act().openRoll(channel.id, i, e.currentTarget);
                  } else if (e.button === 0) {
                    if (occupied) act().touchStep(channel.id, 'remove', i, ids(), view);
                    else if (!filled) act().touchStep(channel.id, 'add', i, [], view);
                  } else if (e.button === 2 && occupied) {
                    act().touchStep(channel.id, 'remove', i, ids(), view);
                  }
                }}
                onPointerEnter={(e) => {
                  // Pintar arrastrando (izq: solo celdas vacías; der: borra).
                  const view = viewOf(e.currentTarget);
                  if ((e.buttons & 1) !== 0 && !filled) act().touchStep(channel.id, 'add', i, [], view);
                  else if ((e.buttons & 2) !== 0 && occupied) act().touchStep(channel.id, 'remove', i, ids(), view);
                }}
              />
            );
          })}
        </div>
      )}
      {dropHint && <DropHint text={dropHint} />}
    </div>
    {viewMenu && instrumentPlugin?.view && instrumentPluginSource && (
      <MenuPortal
        anchor={viewMenu.anchor}
        x={viewMenu.x}
        y={viewMenu.y}
        className="rack-plugin-view-menu"
        onClose={() => setViewMenu(null)}
      >
        <div className="rack-add-sep">{instrumentPlugin.name}</div>
        <div className="rack-plugin-view-body">
          <InstrumentPluginView
            pluginId={instrumentPlugin.id}
            source={instrumentPluginSource}
            view={instrumentPlugin.view}
            paramKeys={instrumentPlugin.params.map((p) => p.key)}
            defaults={defaultPluginParams(instrumentPlugin.params)}
            channelId={channel.id}
            trackIndex={effectiveTrack}
          />
        </div>
      </MenuPortal>
    )}
    </>
  );
}

/** Qué pasaría al soltar aquí. Va al final de la fila, pegado al borde que se ve. */
function DropHint({ text }: { text: string }) {
  return (
    <span className="rack-drop-hint">
      <span>{text}</span>
    </span>
  );
}

// ── Mini preview de melodía (no interactivo; el botón abre el Piano Roll) ────

interface MiniPreviewProps {
  notes: readonly Note[];
  patternLength: number;
  steps: number;
  color: string;
  onOpen: () => void;
}

function MiniPreview({ notes, patternLength, steps, color, onOpen }: MiniPreviewProps) {
  let minKey = Infinity;
  let maxKey = -Infinity;
  for (const n of notes) {
    if (n.key < minKey) minKey = n.key;
    if (n.key > maxKey) maxKey = n.key;
  }
  const span = Math.max(1, maxKey - minKey);
  return (
    <button
      className="rack-mini"
      title={tr('Melodía del Piano Roll — clic para editar', 'Piano Roll melody — click to edit')}
      onClick={onOpen}
    >
      {notes.map((n) => {
        const t = (n.key - minKey) / span;
        return (
          <span
            key={n.id}
            className="rack-mini-note"
            style={{
              left: `${(n.start / patternLength) * 100}%`,
              width: `${Math.max(1, (n.duration / patternLength) * 100)}%`,
              top: `${8 + (1 - t) * 66}%`,
              background: color,
            }}
          />
        );
      })}
      <MiniPlayhead patternLength={patternLength} steps={steps} />
      <span className="rack-mini-hint">Piano Roll <IconChevron className="glyph" size={12} /></span>
    </button>
  );
}

// ── Lo que se mueve con el playhead: hojas que se suscriben solas ───────────

/** Qué hace un toque de celda dentro del gesto de pintar. */
type StepOp = 'add' | 'remove';

interface StepCellProps {
  index: number;
  patternLength: number;
  /** Color del relleno, o null si la celda está vacía. */
  fill: string | null;
  opacity: number;
  /** Alto del relleno, de 0 a 1. */
  level: number;
  /** Los golpes de un redoble que caen en este paso. */
  bars: readonly RollBar[] | undefined;
  color: string;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerEnter: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

/**
 * Una celda del step sequencer. Lee ELLA el paso que suena: sonando el patrón,
 * de cada fila solo re-renderizan la celda que se apaga y la que se enciende,
 * no la fila entera ni el rack (auditoría 03-H4).
 */
function StepCell({ index, patternLength, fill, opacity, level, bars, color, onPointerDown, onPointerEnter }: StepCellProps) {
  const here = useUiStore((s) => playStepOf(s, patternLength) === index);
  const cls = [
    'step',
    Math.floor(index / 4) % 2 === 0 ? 'ga' : 'gb',
    index % 4 === 0 && index > 0 ? 'gs' : '',
    here ? 'ph' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls} data-step={index} onPointerDown={onPointerDown} onPointerEnter={onPointerEnter}>
      {fill !== null && !bars && <div className="step-fill" style={{ '--ch': fill, opacity, ...(level < 1 ? { top: 'auto', height: `${level * 100}%` } : null) } as CSSProperties} />}
      {bars?.map((b, k) => (
        <div
          key={k}
          className="step-fill step-hit"
          style={{ '--ch': color, left: `${b.left * 100}%`, width: `${b.width * 100}%`, height: `${Math.max(16, b.level * 100)}%` } as CSSProperties}
        />
      ))}
    </div>
  );
}

/** El cursor de la mini-preview de melodía, con su propia suscripción. */
function MiniPlayhead({ patternLength, steps }: { patternLength: number; steps: number }) {
  const playStep = useUiStore((s) => playStepOf(s, patternLength));
  if (playStep < 0) return null;
  return (
    <span
      className="rack-mini-ph"
      style={{ left: `${(playStep / steps) * 100}%`, width: `${100 / steps}%` }}
    />
  );
}
