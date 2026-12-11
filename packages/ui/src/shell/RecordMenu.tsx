/**
 * Grabar desde el transporte: UN botón partido y la tonalidad del tema.
 *
 * Antes había seis botones seguidos sin jerarquía (Rec, Voz, la cuenta con su
 * «—»/«1·», el monitor, MIDI y perillas) y Rec y Voz grababan a destinos
 * distintos. Desde la tanda 1 del grabador, Rec sin rutas ya cae en la pista
 * «Voz» (`resolveRecordTarget`, paso 2): Voz dejó de ser otro grabador y pasa
 * a ser una entrada del menú («Grabar en la pista «Voz»»), para cuando hay
 * otra entrada armada y se quiere grabar voz igualmente. Así queda:
 *
 * - **Clic en ●**: graba con el modo actual (o para la toma en marcha).
 * - **Flecha**: el modo (seguir después / encima / desde el cursor), la
 *   rejilla, la cuenta, el clic, el recorte y los otros grabadores.
 * - **Debajo**, en una línea: dónde va a caer la próxima toma
 *   («Próxima toma · compás 9 · Voz»), con la MISMA decisión que usará
 *   `startRecording` (`nextTakePlan`).
 *
 * Las entradas del menú son datos (`transport-menus.ts`, con su test); aquí
 * solo se conectan a los stores.
 */

import { detectionMayReplaceKey, projectKeyFromDetection, projectKeyLabel, type ProjectKey } from '@orbit/core';
import { harmonyFromNotes } from '@orbit/engine';
import { setPlayMode, store } from '../state/app';
import { useInputMonitorStore } from '../state/input-monitor';
import { recordAutotuneView, toggleRecordAutotune, turnOnRecordMonitor } from '../state/record-autotune-action';
import { toggleMidiArmed, useLiveInputStore } from '../state/live-input';
import { toggleParamRecordArmed, useParamRecord } from '../state/param-record';
import { nextTakeCaption } from '../state/record-plan';
import {
  nextTakePlan,
  setClickInCountIn,
  setCountInBars,
  setRecordGrid,
  setRecordMode,
  setTrimSilence,
  toggleRecording,
  useRecorderStore,
} from '../state/recorder';
import { lastLocalUndo, toast, toastWithUndo } from '../state/toasts';
import { useUiStore } from '../state/ui';
import { useProject } from '../state/useProject';
import { recordVoiceTake } from '../palette/default-commands';
import { readBeatKey } from '../state/flow-tune';
import { askYesNo } from './confirm-dialog';
import { MenuButton } from './menu-list';
import {
  countInLabel,
  keyButtonLabel,
  keyDetectionDecision,
  keyMenuItems,
  recordMenuItems,
  recordModeGlyph,
} from './transport-menus';
import { RECORD_MODE_LABELS } from '../state/record-plan';
import './record-menu.css';

/**
 * Grabar o parar desde la interfaz (el botón ● y Alt+R). La toma de audio
 * va a la canción: en modo patrón se capturaría sobre el loop del patrón y no
 * se oiría al dar Play, así que se pasa a canción antes de empezar.
 */
export function toggleRecordFromUi(): void {
  const phase = useRecorderStore.getState().phase;
  if (phase === 'idle' && useUiStore.getState().playMode !== 'song') setPlayMode('song');
  void toggleRecording();
}

export function RecordButton() {
  // Lo que cambia la marca: el proyecto, el caret, las rutas de entrada y las
  // preferencias del grabador. `nextTakePlan` lee los stores al llamarla; estas
  // suscripciones solo piden el repintado.
  useProject();
  useUiStore((s) => s.positionBeats);
  useUiStore((s) => s.loopRegion);
  const playing = useUiStore((s) => s.playing);
  useInputMonitorStore((s) => s.channelCount);
  useInputMonitorStore((s) => s.monitor);
  useInputMonitorStore((s) => s.trackIndex);
  const phase = useRecorderStore((s) => s.phase);
  const error = useRecorderStore((s) => s.error);
  const countdown = useRecorderStore((s) => s.countdown);
  const mode = useRecorderStore((s) => s.mode);
  const grid = useRecorderStore((s) => s.grid);
  const countInBars = useRecorderStore((s) => s.countInBars);
  const clickInCountIn = useRecorderStore((s) => s.clickInCountIn);
  const trimSilence = useRecorderStore((s) => s.trimSilence);
  const selection = useRecorderStore((s) => s.selection);
  const midiArmed = useLiveInputStore((s) => s.armed);
  const paramArmed = useParamRecord((s) => s.armed);
  const paramRecording = useParamRecord((s) => s.recording);

  const plan = phase === 'idle' ? nextTakePlan() : null;
  const caption =
    phase === 'recording'
      ? 'Grabando · clic en ● para parar'
      : phase === 'countin'
        ? 'Cuenta atrás · clic en ● para cancelar'
        : phase === 'saving'
          ? 'Guardando la toma…'
          : nextTakeCaption(plan);
  const modeText = RECORD_MODE_LABELS[mode];

  const items = () => {
    // «Grabar con autotune» se lee del PROYECTO al abrir el menú (no hay
    // estado propio que pueda quedarse desincronizado con un deshacer).
    const tune = recordAutotuneView();
    return recordMenuItems(
      {
        mode, grid, countInBars, clickInCountIn, trimSilence,
        idle: useRecorderStore.getState().phase === 'idle',
        hasSelection: useRecorderStore.getState().selection !== null,
        midiArmed: useLiveInputStore.getState().armed,
        paramArmed: useParamRecord.getState().armed,
        autotune: { on: tune.on, blocked: tune.blocked, trackName: tune.trackName, monitorOff: tune.monitorOff },
      },
      {
        setMode: setRecordMode,
        setGrid: setRecordGrid,
        setCountIn: setCountInBars,
        setClick: setClickInCountIn,
        setTrim: setTrimSilence,
        recordVoice: recordVoiceTake,
        toggleMidi: toggleMidiArmed,
        toggleParam: toggleParamRecordArmed,
        toggleAutotune: toggleRecordAutotune,
        turnOnMonitor: turnOnRecordMonitor,
      },
    );
  };

  const recLabel =
    phase === 'recording' ? 'Detener la grabación' : phase === 'countin' ? 'Cancelar la cuenta atrás' : `Grabar: ${modeText.label}`;
  const recTitle = error
    ? `Grabación: ${error}`
    : phase === 'idle'
      ? `Grabar (Alt+R) · ${modeText.label}${mode === 'toma' && selection ? ', sobre la selección' : ''} · ${countInLabel(countInBars)}${playing ? ' · rodando: entra en vivo' : ''}`
      : recLabel;

  return (
    <div className="rec-split" role="group" aria-label="Grabar">
      <div className="rec-split__buttons">
        <button
          className={`tbtn rec rec-split__main${phase === 'recording' ? ' active' : ''}${phase === 'countin' ? ' rec-live' : ''}`}
          aria-label={recLabel}
          aria-pressed={phase === 'recording' || phase === 'countin'}
          title={recTitle}
          disabled={phase === 'saving'}
          onClick={toggleRecordFromUi}
        >
          {phase === 'countin' ? <span className="countin-num">{countdown}</span> : <span className="rec-dot" />}
          <span className="rec-split__glyph" aria-hidden="true">{recordModeGlyph(mode)}</span>
        </button>
        <MenuButton
          className="tbtn rec-split__arrow"
          items={items}
          title="Modo de grabación, cuenta atrás, clic y otros grabadores"
          aria-label="Opciones de grabación"
        >
          ▾
        </MenuButton>
      </div>
      <span
        className="rec-split__caption"
        title={plan?.warning ?? (plan?.target ? `La toma cae en «${plan.target.trackName}»` : caption)}
      >
        {caption}
      </span>
      {/* La toma caería después del final del beat: el aviso va en el plan y
          aquí, con la salida a un clic. */}
      {plan?.warning && (
        <button
          className="tbtn rec-split__chip"
          title={`${plan.warning} (cambia el modo de grabar a «${RECORD_MODE_LABELS.cursor.label}»)`}
          onClick={() => setRecordMode('cursor')}
        >
          {RECORD_MODE_LABELS.cursor.label}
        </button>
      )}
      {/* Los grabadores de MIDI y de perillas viven en el menú; armados se
          ven aquí, para no grabar sin saberlo (clic: desarmar). */}
      {midiArmed && (
        <button className="tbtn active rec-split__chip" title="Grabación MIDI armada · clic para desarmar" onClick={toggleMidiArmed}>
          MIDI
        </button>
      )}
      {paramArmed && (
        <button
          className={`tbtn active rec-split__chip${paramRecording ? ' rec-live' : ''}`}
          title="Grabación de perillas armada · clic para desarmar"
          onClick={toggleParamRecordArmed}
        >
          Perillas
        </button>
      )}
    </div>
  );
}

// ── Tonalidad del tema ──────────────────────────────────────────────────────

function setKey(key: ProjectKey | null): void {
  const label = key ? `Tonalidad: ${projectKeyLabel(key)}` : 'Quitar la tonalidad';
  store.dispatch({ type: 'setProjectKey', key }, { label });
}

/**
 * «Detectar»: la tonalidad que dicen las notas MIDI que suenan en el arreglo.
 * Una tonalidad elegida a mano no se pisa sin preguntar.
 */
export async function detectProjectKey(): Promise<void> {
  const project = store.project;
  const harmony = harmonyFromNotes(project);
  if (!harmony?.key) {
    toast({ text: 'No hay notas MIDI sonando en el arreglo: no hay de dónde sacar la tonalidad.', kind: 'warning' });
    return;
  }
  const detected = projectKeyFromDetection(harmony.key.root, harmony.key.mode, 'midi', harmony.key.confidence);
  const decision = keyDetectionDecision(project.key, detected, detectionMayReplaceKey);
  const label = projectKeyLabel(detected);
  if (decision === 'igual') {
    toast({ text: `El tema ya está en ${label}.`, kind: 'info' });
    return;
  }
  if (decision === 'preguntar' && project.key) {
    const sure = Math.round((detected.confidence ?? 0) * 100);
    const ok = await askYesNo({
      title: 'Cambiar la tonalidad del tema',
      body: `Ahora es ${projectKeyLabel(project.key)}${project.key.source === 'manual' ? ', elegida a mano' : ''}. Las notas apuntan a ${label} (seguridad ${sure} %). El afinador y «Cuadrar al proyecto» usarán la nueva.`,
      confirmLabel: `Cambiar a ${label}`,
    });
    if (!ok) return;
  }
  setKey(detected);
  toastWithUndo(`Tonalidad del tema: ${label}.`, lastLocalUndo(store));
}

/**
 * «Leer del beat»: el mismo análisis que Afinar al tema (`readBeatKey`). Si la
 * fija, `adoptBeatKey` ya avisa con Deshacer; aquí solo se cuenta lo que no
 * llegó a guardarse.
 */
export async function readProjectKeyFromBeat(): Promise<void> {
  try {
    const reading = await readBeatKey();
    if (!reading.key) toast({ text: 'El beat no dejó clara la tonalidad: elígela en la lista.', kind: 'info' });
  } catch (e: unknown) {
    toast({ text: e instanceof Error ? e.message : 'No se pudo leer el beat.', kind: 'warning' });
  }
}

export function KeySelector() {
  const project = useProject();
  const key = project.key;
  return (
    <MenuButton
      className="tbtn key-select"
      items={() => keyMenuItems(store.project.key, { set: setKey, detect: () => void detectProjectKey(), readBeat: () => void readProjectKeyFromBeat() })}
      title="Tonalidad del tema: la usan el afinador («Afinar al tema») y «Cuadrar al proyecto»"
      aria-label={`Tonalidad del tema: ${keyButtonLabel(key)}`}
    >
      <span className="key-select__label">{keyButtonLabel(key)}</span>
    </MenuButton>
  );
}
