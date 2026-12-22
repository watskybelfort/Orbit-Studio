/**
 * «Escucharme en vivo»: todo lo que hace falta para oírse con los efectos de
 * la voz (el Autotune, sobre todo) en UN panel, sin tener que preparar una
 * pista ni saber que existe Ajustes → Audio y MIDI.
 *
 * De arriba abajo, en el orden en que se piensa:
 *   1. el interruptor grande y la frase que dice QUÉ estás oyendo;
 *   2. por qué pista pasa la voz y qué lleva (con «Añadir Autotune» si no
 *      lleva);
 *   3. de dónde entra (micro, nivel, ganancia);
 *   4. por dónde sale (cascos/altavoces) y cuánto retardo suma.
 *
 * Se abre desde el botón de cascos del transporte, desde Grabar → «Escucharme
 * en vivo…» y desde el propio panel del Autotune. Las reglas viven en
 * `monitor-model.ts`; las acciones, en `state/input-monitor.ts`.
 */

import { useEffect, useState } from 'react';
import { newId, tr } from '@orbit/core';
import { engine, store } from '../state/app';
import {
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
import { addAutotuneCommand, chainSummary, latencyText, statusLine, trackLabel } from './monitor-model';
import { closeMonitorPanel, useMonitorPanel } from './monitor-panel';
// Registra quien pone el Autotune al encender «Escucharme» (este módulo lo
// carga la app al arrancar, esté el panel abierto o no).
import './auto-tune';
import '../settings/settings.css';
import './monitor.css';

export function MonitorPanelHost() {
  const open = useMonitorPanel((s) => s.open);
  const x = useMonitorPanel((s) => s.x);
  const y = useMonitorPanel((s) => s.y);
  if (!open) return null;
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
          onClick={toggle}
          title={monitor ? tr('Dejar de escucharme', 'Stop monitoring') : tr('Oírme por la pista elegida', 'Hear myself through the chosen track')}
        >
          <IconHeadphones size={18} />
          <span>{monitor ? tr('Escuchándome', 'Monitoring') : tr('Escucharme', 'Monitor me')}</span>
        </button>
        <p className="mon-status">{statusLine({ monitor, listening, track: name, summary })}</p>
      </div>
      <p className="mon-warn">
        {tr(
          'Con auriculares: por altavoces el micro coge lo que sale y se acopla.',
          'Use headphones: through speakers the mic picks up the output and feeds back.',
        )}
      </p>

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
        <div className="mon-chain">
          {summary.autotune ? (
            <span className="mon-chip on">
              {summary.autotune === 'input'
                ? tr('Autotune en la entrada · se graba afinado', 'Autotune on the input · records tuned')
                : tr('Autotune en los inserts', 'Autotune on the inserts')}
            </span>
          ) : (
            <>
              <span className="mon-chip">
                {summary.autotuneOff
                  ? tr('El Autotune de esta pista está apagado', 'This track’s Autotune is off')
                  : tr('Esta pista no lleva Autotune', 'This track has no Autotune')}
              </span>
              {!summary.autotuneOff && summary.canAdd && (
                <button
                  className="set-reset"
                  onClick={() => {
                    const cmd = addAutotuneCommand(store.project, track, newId);
                    if (cmd) store.dispatch(cmd, { label: tr('Insertar Autotune', 'Insert Autotune') });
                  }}
                >
                  {tr('Añadir Autotune', 'Add Autotune')}
                </button>
              )}
            </>
          )}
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

      {(error || outputError || guard) && <p className="set-error">{guard ?? error ?? outputError}</p>}
    </div>
  );
}
