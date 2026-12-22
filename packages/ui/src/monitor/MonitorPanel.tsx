/**
 * «Escucharme en vivo»: todo lo que hace falta para oírse con los efectos de
 * la voz (el Autotune, sobre todo) en UN panel, sin tener que preparar una
 * pista ni saber que existe Ajustes → Audio y MIDI.
 *
 * De arriba abajo, en el orden en que se piensa:
 *   1. el interruptor grande y la frase que dice QUÉ estás oyendo;
 *   2. el Autotune, con los mismos controles que la vista Simple de su panel
 *      (es el mismo componente), y si se pone solo al encender;
 *   3. por qué pista pasa la voz y qué más lleva;
 *   4. de dónde entra (micro, nivel, ganancia);
 *   5. por dónde sale (cascos/altavoces) y cuánto retardo suma.
 *
 * Se abre desde el botón de cascos del transporte, desde Grabar → «Escucharme
 * en vivo…» y desde el propio panel del Autotune. Las reglas viven en
 * `monitor-model.ts`; las acciones, en `state/input-monitor.ts`.
 */

import { useEffect, useState } from 'react';
import { tr } from '@orbit/core';
import { AutotunePanel } from '../editors/autotune';
import { SimpleTune } from '../editors/autotune/SimpleTune';
import { engine } from '../state/app';
import {
  addVoiceAutotune,
  listenThroughTrack,
  monitorGain,
  monitorTrackIndex,
  refreshInputDevices,
  setInputDevice,
  setInputGain,
  setOutputDevice,
  stopListening,
  toggleInputMonitor,
  useInputGuardReason,
  useInputMonitorStore,
} from '../state/input-monitor';
import { useProject } from '../state/useProject';
import { IconHeadphones } from '../icons';
import { FloatingPanel } from '../widgets/FloatingPanel';
import { autoTuneSkipText, voiceAutotune } from './auto-tune-model';
import { setAutoTuneEnabled, useAutoTunePrefs } from './auto-tune-prefs';
import { chainSummary, latencyText, statusLine, trackLabel } from './monitor-model';
import { closeMonitorPanel, closeTunePanel, openTunePanel, showMonitorPanel, useMonitorPanel } from './monitor-panel';
// Registra quien pone el Autotune al encender «Escucharme» (este módulo lo
// carga la app al arrancar, esté el panel abierto o no).
import './auto-tune';
import '../settings/settings.css';
import './monitor.css';

export function MonitorPanelHost() {
  const open = useMonitorPanel((s) => s.open);
  const x = useMonitorPanel((s) => s.x);
  const y = useMonitorPanel((s) => s.y);
  return (
    <>
      {open && <MonitorFloating x={x} y={y} />}
      <TuneFloating />
    </>
  );
}

/** «Simple» en ese panel: la vista Simple ya está en «Escucharme en vivo». */
function backToSimple(): void {
  closeTunePanel();
  showMonitorPanel();
}

/** El panel entero del Autotune, abierto desde «Ajustes avanzados…». */
function TuneFloating() {
  const tune = useMonitorPanel((s) => s.tune);
  if (!tune) return null;
  return (
    <FloatingPanel x={tune.x} y={tune.y} memoryKey="autotune" title="Orbit Autotune" onClose={closeTunePanel}>
      <AutotunePanel chain={tune.chain} trackIndex={tune.trackIndex} slotIndex={tune.slotIndex} onSimple={backToSimple} />
    </FloatingPanel>
  );
}

function MonitorFloating({ x, y }: { x: number; y: number }) {
  return (
    <FloatingPanel
      x={x}
      y={y}
      memoryKey="monitor"
      className="mon-popup"
      title={
        <span className="mon-title">
          <IconHeadphones size={14} /> {tr('Escucharme en vivo', 'Live monitoring')}
        </span>
      }
      onClose={closeMonitorPanel}
    >
      <MonitorPanel />
    </FloatingPanel>
  );
}

function MonitorPanel() {
  const project = useProject();
  const listening = useInputMonitorStore((s) => s.listening);
  const monitor = useInputMonitorStore((s) => s.monitor);
  const opening = useInputMonitorStore((s) => s.opening);
  const tuneSkip = useInputMonitorStore((s) => s.tuneSkip);
  const autoTune = useAutoTunePrefs((s) => s.enabled);
  const devices = useInputMonitorStore((s) => s.devices);
  const deviceId = useInputMonitorStore((s) => s.deviceId);
  const outputs = useInputMonitorStore((s) => s.outputs);
  const outputId = useInputMonitorStore((s) => s.outputId);
  const outputSupported = useInputMonitorStore((s) => s.outputSupported);
  const outputError = useInputMonitorStore((s) => s.outputError);
  useInputMonitorStore((s) => s.gain);
  const peak = useInputMonitorStore((s) => s.peak);
  const error = useInputMonitorStore((s) => s.error);
  // La pista se relee en cada repintado: depende del proyecto (rutas) y del
  // interruptor, y las dos cosas ya repintan este componente.
  useInputMonitorStore((s) => s.trackIndex);
  const guard = useInputGuardReason();
  const track = Math.min(monitorTrackIndex(), project.mixer.length - 1);
  const gain = monitorGain();
  const summary = chainSummary(project, track);
  const name = trackLabel(project, track);
  const tune = voiceAutotune(project, track);
  const skipText = monitor || !autoTune ? autoTuneSkipText(tuneSkip) : null;
  const [latency, setLatency] = useState<string | null>(null);

  useEffect(() => {
    void refreshInputDevices();
  }, []);
  // El retardo solo existe con el audio arrancado (lo arranca abrir el micro).
  useEffect(() => {
    setLatency(latencyText(engine.outputLatencySeconds()));
  }, [listening, outputId]);

  const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  const toggle = () => {
    // Doble clic: la apertura ya va en camino, y el segundo la cancelaría.
    if (opening) return;
    if (monitor) stopListening();
    // Sin pista pedida: la voz entra por la suya, o por una libre si la del
    // interruptor es la del bombo (ver `hearWithAutotune`).
    else void toggleInputMonitor();
  };

  return (
    <div className="mon-panel">
      <div className="mon-hero">
        <button
          className={`mon-switch${monitor ? ' on' : ''}`}
          aria-pressed={monitor}
          aria-busy={opening}
          onClick={toggle}
          title={monitor ? tr('Dejar de escucharme', 'Stop monitoring') : tr('Oírme por la pista elegida', 'Hear myself through the chosen track')}
        >
          <IconHeadphones size={18} />
          <span>{opening ? tr('Abriendo el micro…', 'Opening the mic…') : monitor ? tr('Escuchándome', 'Monitoring') : tr('Escucharme', 'Monitor me')}</span>
        </button>
        <div className="mon-hero-text">
          <p className="mon-status">{statusLine({ monitor, listening, track: name, summary })}</p>
          <p className="mon-warn">
            {tr(
              'Usa auriculares: por altavoces el micro coge el beat, se acopla y el Autotune lo afina como si fuera tu voz.',
              'Use headphones: through speakers the mic picks up the beat, feeds back, and the Autotune tunes it as if it were your voice.',
            )}
          </p>
        </div>
      </div>

      {(error || outputError || guard) && (
        <p className="set-error" role="alert">
          {guard ?? error ?? outputError}
        </p>
      )}

      <div className="mon-cols">
        <section className="mon-section mon-tune">
          {tune ? (
            <SimpleTune
              addr={tune}
              slot={tune.slot}
              aside={
                <button
                  type="button"
                  className="mon-link"
                  onClick={(e) => openTunePanel(tune, e.currentTarget)}
                >
                  {tr('Ajustes avanzados…', 'Advanced settings…')}
                </button>
              }
            />
          ) : (
            <div className="mon-empty">
              <h4 className="mon-heading">Autotune</h4>
              <p className="mon-status">
                {skipText ??
                  (monitor || !autoTune
                    ? tr('Tu voz suena sin afinar.', 'Your voice plays untuned.')
                    : tr('Al encender «Escucharme» o grabar, tu voz pasa por un Autotune ya ajustado a la tonalidad del tema.', 'When you turn on “Monitor me” or record, your voice goes through an Autotune already set to the song key.'))}
              </p>
              {(monitor || !autoTune) && (
                <button className="mon-add" disabled={guard !== null} title={guard ?? undefined} onClick={addVoiceAutotune}>
                  {tr('Ponerme Autotune', 'Add Autotune to my voice')}
                </button>
              )}
            </div>
          )}
        </section>

        <div className="mon-col">
          <section className="mon-section">
            <h4 className="mon-heading">{tr('Pasa por la pista', 'Through the track')}</h4>
            <div className="mon-row">
              <select
                className="set-select mon-grow"
                aria-label={tr('Pista por la que te escuchas', 'Track you monitor through')}
                value={track}
                onChange={(e) => void listenThroughTrack(Number(e.target.value))}
              >
                {project.mixer.map((_, i) =>
                  i === 0 ? null : (
                    <option key={i} value={i}>
                      {trackLabel(project, i)}
                    </option>
                  ),
                )}
              </select>
            </div>
            {summary.effects.length > 0 && (
              <p className="mon-note">
                {tr('Lleva', 'Chain')}: {summary.effects.join(' → ')}
              </p>
            )}
          </section>

          <section className="mon-section">
            <h4 className="mon-heading">{tr('Entrada', 'Input')}</h4>
            <div className="mon-row">
              <select
                className="set-select mon-grow"
                aria-label={tr('Micro', 'Microphone')}
                value={deviceId}
                disabled={guard !== null}
                title={guard ?? undefined}
                onChange={(e) => void setInputDevice(e.target.value)}
              >
                <option value="">{tr('El micro del sistema', 'System microphone')}</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="mon-row">
              <span className="mon-label">{tr('Nivel', 'Level')}</span>
              <span className="in-meter mon-grow">
                <span className={`in-meter-fill${peak >= 0.99 ? ' hot' : ''}`} style={{ transform: `scaleX(${Math.min(1, peak)})` }} />
              </span>
              <span className="mon-value">
                {!listening ? '—' : db === -Infinity ? tr('Silencio', 'Silence') : `${db.toFixed(1)} dB`}
              </span>
            </div>
            <div className="mon-row">
              <span className="mon-label">{tr('Ganancia', 'Gain')}</span>
              <input
                className="mon-grow"
                type="range"
                min={0}
                max={4}
                step={0.05}
                value={gain}
                aria-label={tr('Ganancia de entrada', 'Input gain')}
                onChange={(e) => setInputGain(Number(e.target.value))}
              />
              <span className="mon-value">{gain === 0 ? tr('Cerrada', 'Closed') : `${(20 * Math.log10(gain)).toFixed(1)} dB`}</span>
            </div>
          </section>

          <section className="mon-section">
            <h4 className="mon-heading">{tr('Salida', 'Output')}</h4>
            <div className="mon-row">
              <select
                className="set-select mon-grow"
                aria-label={tr('Salida de audio', 'Audio output')}
                value={outputId}
                disabled={!outputSupported}
                onChange={(e) => void setOutputDevice(e.target.value)}
              >
                <option value="">{tr('La salida del sistema', 'System output')}</option>
                {outputs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <p className="mon-note">
              {!outputSupported
                ? tr('Este sistema no deja elegir la salida desde Orbit: cámbiala en Windows.', 'This system does not let Orbit choose the output: change it in Windows.')
                : outputs.length === 0
                  ? tr('Abre el micro para ver los nombres de las salidas.', 'Open the mic to see the output names.')
                  : tr('Todo el audio de Orbit sale por aquí: el beat y tu voz.', 'All of Orbit’s audio goes out here: the beat and your voice.')}
              {latency && ` ${tr('Retardo de salida', 'Output delay')}: ${latency}.`}
            </p>
          </section>

          <section className="mon-section">
            <h4 className="mon-heading">Autotune</h4>
            <label className="mon-check">
              <input
                type="checkbox"
                checked={autoTune}
                onChange={(e) => {
                  setAutoTuneEnabled(e.target.checked);
                  // Encenderlo mientras te oyes en seco es pedirlo ya.
                  if (e.target.checked && monitor && !tune && guard === null) addVoiceAutotune();
                }}
              />
              <span>{tr('Ponerlo solo cada vez que me escuche o grabe', 'Add it automatically whenever I monitor or record')}</span>
            </label>
            {tune && (
              <p className="mon-note">
                {tune.chain === 'input'
                  ? tr('Lo que grabes queda afinado; tu voz sin afinar se guarda aparte.', 'What you record is tuned; your untuned voice is kept separately.')
                  : tr('Va después de grabar: la toma se guarda sin afinar y lo oyes afinado.', 'It runs after recording: the take is saved untuned and you hear it tuned.')}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
