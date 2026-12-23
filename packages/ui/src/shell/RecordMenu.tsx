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

import { useEffect, useMemo, useRef, useState } from 'react';
import { beatsInBar, detectionMayReplaceKey, formatDb, formatPercent, projectKeyFromDetection, projectKeyLabel, tr, type ProjectKey } from '@orbit/core';
import { harmonyFromNotes } from '@orbit/engine';
import { PopupButton } from '../kit';
import { engine, setPlayMode, store } from '../state/app';
import {
  refreshInputDevices,
  setInputDevice,
  startInputMonitor,
  tuneForTake,
  stopInputMonitor,
  useInputGuardReason,
  useInputMonitorStore,
} from '../state/input-monitor';
import { useLatencyCalibrationStore } from '../state/latency-calibration';
import {
  closeVoicePrep,
  openVoicePrep,
  prepInputStatus,
  prepLatencyText,
  prepTargetText,
  useVoicePrep,
} from '../state/record-prep';
import { planVocalSetup } from '../state/vocal';
import { IconChevron, IconMic } from '../icons';
import { FloatingPanel } from '../widgets/FloatingPanel';
import { recordAutotuneView, toggleRecordAutotune, turnOnRecordMonitor } from '../state/record-autotune-action';
import { toggleMidiArmed, useLiveInputStore } from '../state/live-input';
import { toggleParamRecordArmed, useParamRecord } from '../state/param-record';
import { nextTakeCaption, recordingInView } from '../state/record-plan';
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
import { useProject, useProjectVersion } from '../state/useProject';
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
  // Con el micro ya abierto (midiendo) el grabador no lo abre, y es al abrirlo
  // cuando la voz queda con su Autotune.
  if (phase === 'idle') tuneForTake();
  void toggleRecording();
}

/** Dónde caerá la próxima toma y cómo se dice. */
export function useNextTake() {
  // Lo que cambia la marca: el proyecto, el COMPÁS del caret (no cada frame
  // de posición: 04-H2), las rutas de entrada y las preferencias del
  // grabador. `nextTakePlan` lee los stores al llamarla; estas suscripciones
  // solo dicen cuándo hay que recalcularlo (memo de abajo).
  const version = useProjectVersion();
  const bar = useUiStore((s) => Math.floor(s.positionBeats / beatsInBar(store.project.timeSig)));
  const loopRegion = useUiStore((s) => s.loopRegion);
  const playing = useUiStore((s) => s.playing);
  const channelCount = useInputMonitorStore((s) => s.channelCount);
  const monitor = useInputMonitorStore((s) => s.monitor);
  const trackIndex = useInputMonitorStore((s) => s.trackIndex);
  const listening = useInputMonitorStore((s) => s.listening);
  const phase = useRecorderStore((s) => s.phase);
  const mode = useRecorderStore((s) => s.mode);
  const grid = useRecorderStore((s) => s.grid);
  const countInBars = useRecorderStore((s) => s.countInBars);
  const selection = useRecorderStore((s) => s.selection);

  // C-30: «Próxima toma · compás 1 · Voz» solo con intención de grabar (algo
  // armado a mano, una pista de voz, el micro abierto o una toma en marcha).
  // En un proyecto de beat era ruido fijo en el transporte.
  const inView = recordingInView(store.project, { listening, phase });
  const plan = useMemo(
    () => (phase === 'idle' && inView ? nextTakePlan() : null),
    // `nextTakePlan` lee los stores; estas son las entradas que lo cambian.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, bar, playing, loopRegion, channelCount, monitor, trackIndex, phase, inView, mode, grid, countInBars, selection],
  );
  const caption =
    phase === 'recording'
      ? tr('Grabando · clic en ● para parar', 'Recording · click ● to stop')
      : phase === 'countin'
        ? tr('Cuenta atrás · clic en ● para cancelar', 'Count-in · click ● to cancel')
        : phase === 'saving'
          ? tr('Guardando la toma…', 'Saving the take…')
          : nextTakeCaption(plan);
  const title =
    plan?.warning ?? (plan?.target ? tr(`La toma cae en «${plan.target.trackName}»`, `The take lands on “${plan.target.trackName}”`) : caption);
  return { phase, inView, plan, caption, title };
}

/** Las entradas del menú de grabar, frescas en cada apertura. */
function recordItems() {
  const { mode, grid, countInBars, clickInCountIn, trimSilence, phase, selection } = useRecorderStore.getState();
  // «Grabar con autotune» se lee del PROYECTO al abrir el menú (no hay
  // estado propio que pueda quedarse desincronizado con un deshacer).
  const tune = recordAutotuneView();
  return recordMenuItems(
    {
      mode, grid, countInBars, clickInCountIn, trimSilence,
      idle: phase === 'idle',
      hasSelection: selection !== null,
      midiArmed: useLiveInputStore.getState().armed,
      paramArmed: useParamRecord.getState().armed,
      autotune: { on: tune.on, blocked: tune.blocked, trackName: tune.trackName, monitorOff: tune.monitorOff, shared: tune.shared },
    },
    {
      setMode: setRecordMode,
      setGrid: setRecordGrid,
      setCountIn: setCountInBars,
      setClick: setClickInCountIn,
      setTrim: setTrimSilence,
      // C-06: la entrada de voz del menú PREPARA (panel con entrada, nivel,
      // pista y latencia); se graba con su botón «Grabar».
      recordVoice: () => openVoicePrep(document.querySelector('.rec-split')),
      toggleMidi: toggleMidiArmed,
      toggleParam: toggleParamRecordArmed,
      toggleAutotune: toggleRecordAutotune,
      turnOnMonitor: turnOnRecordMonitor,
    },
  );
}

/** El botón ● y su flecha: qué hacen y cómo se llaman, en la barra de siempre y en la nueva. */
export function useRecordControl() {
  const phase = useRecorderStore((s) => s.phase);
  const error = useRecorderStore((s) => s.error);
  const countdown = useRecorderStore((s) => s.countdown);
  const mode = useRecorderStore((s) => s.mode);
  const countInBars = useRecorderStore((s) => s.countInBars);
  const selection = useRecorderStore((s) => s.selection);
  const playing = useUiStore((s) => s.playing);
  const modeText = RECORD_MODE_LABELS[mode];
  const recLabel =
    phase === 'recording'
      ? tr('Detener la grabación', 'Stop recording')
      : phase === 'countin'
        ? tr('Cancelar la cuenta atrás', 'Cancel the count-in')
        : tr(`Grabar: ${modeText.label}`, `Record: ${modeText.label}`);
  const recTitle = error
    ? tr(`Grabación: ${error}`, `Recording: ${error}`)
    : phase === 'idle'
      ? `${tr('Grabar', 'Record')} (Alt+R) · ${modeText.label}${mode === 'toma' && selection ? tr(', sobre la selección', ', over the selection') : ''} · ${countInLabel(countInBars)}${playing ? tr(' · rodando: entra en vivo', ' · playing: punches in live') : ''}`
      : recLabel;
  return { phase, countdown, mode, label: recLabel, title: recTitle, items: recordItems };
}

export const RECORD_OPTIONS = {
  title: tr('Modo de grabación, cuenta atrás, clic y otros grabadores', 'Record mode, count-in, click and other recorders'),
  label: tr('Opciones de grabación', 'Recording options'),
};

/** Los grabadores de MIDI y de perillas viven en el menú; armados se ven, para no grabar sin saberlo (clic: desarmar). */
export function ArmedChips({ className = 'tbtn active rec-split__chip' }: { className?: string }) {
  const midiArmed = useLiveInputStore((s) => s.armed);
  const paramArmed = useParamRecord((s) => s.armed);
  const paramRecording = useParamRecord((s) => s.recording);
  return (
    <>
      {midiArmed && (
        <button className={className} title={tr('Grabación MIDI armada · clic para desarmar', 'MIDI recording armed · click to disarm')} onClick={toggleMidiArmed}>
          MIDI
        </button>
      )}
      {paramArmed && (
        <button
          className={`${className}${paramRecording ? ' rec-live' : ''}`}
          title={tr('Grabación de perillas armada · clic para desarmar', 'Knob recording armed · click to disarm')}
          onClick={toggleParamRecordArmed}
        >
          {tr('Perillas', 'Knobs')}
        </button>
      )}
    </>
  );
}

/** La toma caería después del final del beat: la salida, a un clic. */
export function PlanFix({ warning, className = 'tbtn rec-split__chip' }: { warning: string; className?: string }) {
  return (
    <button
      className={className}
      title={tr(
        `${warning} (cambia el modo de grabar a «${RECORD_MODE_LABELS.cursor.label}»)`,
        `${warning} (switches the record mode to “${RECORD_MODE_LABELS.cursor.label}”)`,
      )}
      onClick={() => setRecordMode('cursor')}
    >
      {RECORD_MODE_LABELS.cursor.label}
    </button>
  );
}

export function RecordButton() {
  const { phase, countdown, mode, label: recLabel, title: recTitle, items } = useRecordControl();
  const { inView, plan, caption, title } = useNextTake();

  return (
    <div className="rec-split" role="group" aria-label={tr('Grabar', 'Record')}>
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
          title={RECORD_OPTIONS.title}
          aria-label={RECORD_OPTIONS.label}
        >
          <IconChevron className="glyph down" size={12} />
        </MenuButton>
      </div>
      {(phase !== 'idle' || inView) && (
        <span
          className="rec-split__caption"
          title={title}
        >
          {caption}
        </span>
      )}
      {plan?.warning && <PlanFix warning={plan.warning} />}
      <ArmedChips />
      <VoicePrepHost />
    </div>
  );
}

// ── Preparar la voz (C-06) ──────────────────────────────────────────────────

/** El panel flotante; va con el botón de grabar, que siempre está montado. */
export function VoicePrepHost() {
  const open = useVoicePrep((s) => s.open);
  const x = useVoicePrep((s) => s.x);
  const y = useVoicePrep((s) => s.y);
  if (!open) return null;
  return (
    <FloatingPanel
      x={x}
      y={y}
      memoryKey="voice-prep"
      className="mon-popup"
      title={
        <span className="mon-title">
          <IconMic size={14} /> {tr('Preparar la voz', 'Set up vocals')}
        </span>
      }
      onClose={closeVoicePrep}
    >
      <VoicePrepPanel />
    </FloatingPanel>
  );
}

/**
 * Entrada, nivel, pista y latencia, y la toma con un botón explícito. Abre el
 * micro para medir (sin oírse) y, si lo abrió él, lo cierra al cerrarse sin
 * grabar.
 */
function VoicePrepPanel() {
  const project = useProject();
  const listening = useInputMonitorStore((s) => s.listening);
  const devices = useInputMonitorStore((s) => s.devices);
  const deviceId = useInputMonitorStore((s) => s.deviceId);
  const peak = useInputMonitorStore((s) => s.peak);
  const error = useInputMonitorStore((s) => s.error);
  const guard = useInputGuardReason();
  const phase = useRecorderStore((s) => s.phase);
  const calibration = useLatencyCalibrationStore();

  // Pico máximo desde que se abrió el micro (el del medidor cae enseguida) y
  // cuándo se abrió: con eso se distingue «di algo» de «no llega nada».
  const maxPeak = useRef(0);
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => performance.now());
  if (peak > maxPeak.current) maxPeak.current = peak;
  useEffect(() => {
    if (!listening) {
      setOpenedAt(null);
      maxPeak.current = 0;
      return undefined;
    }
    setOpenedAt(performance.now());
    // Un tic por segundo basta para pasar de «di algo» a «no llega nada».
    const id = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(id);
  }, [listening, deviceId]);

  // Abrir el micro al abrir el panel; cerrarlo al irse si lo abrió el panel y
  // no se quedó grabando.
  useEffect(() => {
    void refreshInputDevices();
    let openedHere = false;
    let alive = true;
    const closeIfOurs = (): void => {
      const st = useInputMonitorStore.getState();
      if (openedHere && st.listening && !st.monitor && useRecorderStore.getState().phase === 'idle') stopInputMonitor();
    };
    if (!useInputMonitorStore.getState().listening) {
      void startInputMonitor('meter').then((ok) => {
        openedHere = ok;
        // Cerrado el panel antes de que el permiso del micro volviera.
        if (!alive) closeIfOurs();
      });
    }
    return () => {
      alive = false;
      closeIfOurs();
    };
  }, []);

  const status = prepInputStatus({
    listening,
    error,
    guard,
    maxPeak: maxPeak.current,
    listeningForMs: openedAt === null ? 0 : now - openedAt,
  });
  const target = planVocalSetup(project);
  const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  const busy = phase !== 'idle';

  return (
    <div className="mon-panel">
      <section className="mon-section">
        <h4 className="mon-heading">{tr('Entrada', 'Input')}</h4>
        <div className="mon-row">
          <PopupButton
            label={tr('Micro', 'Microphone')}
            wide
            classic="set-select mon-grow"
            value={deviceId}
            disabled={guard ?? false}
            options={[{ value: '', label: tr('El micro del sistema', 'System microphone') }, ...devices.map((d) => ({ value: d.id, label: d.label }))]}
            onChange={(id) => void setInputDevice(id)}
          />
        </div>
        <div className="mon-row">
          <span className="mon-label">{tr('Nivel', 'Level')}</span>
          <span className="in-meter mon-grow">
            <span className={`in-meter-fill${peak >= 0.99 ? ' hot' : ''}`} style={{ transform: `scaleX(${Math.min(1, peak)})` }} />
          </span>
          <span className="mon-value">
            {!listening ? '—' : db === -Infinity ? tr('Silencio', 'Silence') : formatDb(db)}
          </span>
        </div>
        <p className={status.level === 'dead' || status.level === 'blocked' ? 'mon-warn' : 'mon-note'} role="status">
          {status.text}
        </p>
        {status.level === 'closed' && (
          <button className="set-reset" onClick={() => void startInputMonitor('meter')}>
            {tr('Abrir el micro', 'Open the mic')}
          </button>
        )}
      </section>

      <section className="mon-section">
        <h4 className="mon-heading">{tr('Pista', 'Track')}</h4>
        <p className="mon-note">{prepTargetText(target)}</p>
      </section>

      <section className="mon-section">
        <h4 className="mon-heading">{tr('Latencia', 'Latency')}</h4>
        <p className="mon-note">{prepLatencyText(calibration, engine.sampleRate)}</p>
      </section>

      <div className="vprep-actions">
        <button
          className="tbtn rec vprep-record"
          disabled={busy || guard !== null}
          title={tr(
            'Pasa a modo Canción, prepara la pista y empieza la toma (con la cuenta atrás)',
            'Switches to Song mode, sets up the track and starts the take (with count-in)',
          )}
          onClick={() => {
            closeVoicePrep();
            recordVoiceTake();
          }}
        >
          <span className="rec-dot" /> {tr('Grabar', 'Record')}
        </button>
        <button className="set-reset" onClick={closeVoicePrep}>
          {tr('Cerrar', 'Close')}
        </button>
      </div>
    </div>
  );
}

// ── Tonalidad del tema ──────────────────────────────────────────────────────

function setKey(key: ProjectKey | null): void {
  const label = key ? tr(`Tonalidad: ${projectKeyLabel(key)}`, `Key: ${projectKeyLabel(key)}`) : tr('Quitar la tonalidad', 'Clear the key');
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
    toast({ text: tr('No hay notas MIDI sonando en el arreglo: no hay de dónde sacar la tonalidad.', 'No MIDI notes are playing in the arrangement: there is nothing to read the key from.'), kind: 'warning' });
    return;
  }
  const detected = projectKeyFromDetection(harmony.key.root, harmony.key.mode, 'midi', harmony.key.confidence);
  const decision = keyDetectionDecision(project.key, detected, detectionMayReplaceKey);
  const label = projectKeyLabel(detected);
  if (decision === 'igual') {
    toast({ text: tr(`El tema ya está en ${label}.`, `The song is already in ${label}.`), kind: 'info' });
    return;
  }
  if (decision === 'preguntar' && project.key) {
    const sure = formatPercent(detected.confidence ?? 0);
    const ok = await askYesNo({
      title: tr('Cambiar la tonalidad del tema', 'Change the song key'),
      body: tr(
        `Ahora es ${projectKeyLabel(project.key)}${project.key.source === 'manual' ? ', elegida a mano' : ''}. Las notas apuntan a ${label} (seguridad ${sure}). El afinador y «Cuadrar al proyecto» usarán la nueva.`,
        `It is now ${projectKeyLabel(project.key)}${project.key.source === 'manual' ? ', picked by hand' : ''}. The notes point to ${label} (confidence ${sure}). The tuner and “Fit to project” will use the new one.`,
      ),
      confirmLabel: tr(`Cambiar a ${label}`, `Change to ${label}`),
    });
    if (!ok) return;
  }
  setKey(detected);
  toastWithUndo(tr(`Tonalidad del tema: ${label}.`, `Song key: ${label}.`), lastLocalUndo(store));
}

/**
 * «Leer del beat»: el mismo análisis que Afinar al tema (`readBeatKey`). Si la
 * fija, `adoptBeatKey` ya avisa con Deshacer; aquí solo se cuenta lo que no
 * llegó a guardarse.
 */
export async function readProjectKeyFromBeat(): Promise<void> {
  try {
    const reading = await readBeatKey();
    if (!reading.key) toast({ text: tr('El beat no dejó clara la tonalidad: elígela en la lista.', 'The beat did not make the key clear: pick it from the list.'), kind: 'info' });
  } catch (e: unknown) {
    toast({ text: e instanceof Error ? e.message : tr('No se pudo leer el beat.', 'Could not read the beat.'), kind: 'warning' });
  }
}

export function KeySelector({ className = 'tbtn key-select' }: { className?: string }) {
  const project = useProject();
  const key = project.key;
  return (
    <MenuButton
      className={className}
      items={() => keyMenuItems(store.project.key, { set: setKey, detect: () => void detectProjectKey(), readBeat: () => void readProjectKeyFromBeat() })}
      title={tr('Tonalidad del tema: la usan el afinador («Afinar al tema») y «Cuadrar al proyecto»', 'Song key: used by the tuner (“Tune to the song”) and “Fit to project”')}
      aria-label={tr(`Tonalidad del tema: ${keyButtonLabel(key)}`, `Song key: ${keyButtonLabel(key)}`)}
    >
      <span className="key-select__label">{keyButtonLabel(key)}</span>
    </MenuButton>
  );
}
