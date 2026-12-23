/**
 * Entrada de audio dentro de Ajustes: qué micro entra, por qué pista y con
 * cuánta ganancia, con su medidor.
 *
 * El medidor está aquí y no solo en el transporte porque ajustar la ganancia
 * de entrada es EL motivo de poder escuchar sin monitorizar: se ve el nivel
 * mientras se habla, sin sacarlo por los altavoces.
 */

import { useEffect } from 'react';
import { formatDb, formatGain, tr, trCount } from '@orbit/core';
import { PopupButton, Slider } from '../kit';
import { setAutoTuneEnabled, useAutoTunePrefs } from '../monitor/auto-tune-prefs';
import { openMonitorPanel } from '../monitor/monitor-panel';
import {
  monitorGain,
  monitorTrackIndex,
  refreshInputDevices,
  setInputDevice,
  setInputGain,
  setMonitorTrack,
  toggleInputListening,
  toggleInputMonitor,
  useInputGuardReason,
  useInputMonitorStore,
} from '../state/input-monitor';
import { useProject } from '../state/useProject';

export function InputSection() {
  const project = useProject();
  const listening = useInputMonitorStore((s) => s.listening);
  const monitor = useInputMonitorStore((s) => s.monitor);
  const devices = useInputMonitorStore((s) => s.devices);
  const deviceId = useInputMonitorStore((s) => s.deviceId);
  const opening = useInputMonitorStore((s) => s.opening);
  const autoTune = useAutoTunePrefs((s) => s.enabled);
  // Pista y ganancia, las de la entrada PRINCIPAL: con entradas declaradas son
  // las de su ruta (del proyecto, que ya repinta esto) y no las del store.
  useInputMonitorStore((s) => s.trackIndex);
  useInputMonitorStore((s) => s.gain);
  const trackIndex = monitorTrackIndex();
  const gain = monitorGain();
  const peak = useInputMonitorStore((s) => s.peak);
  const error = useInputMonitorStore((s) => s.error);

  // Cambiar de dispositivo o cerrar el micro cierra el stream, y eso a mitad
  // de una toma la corta en silencio (ver el comentario largo encima de
  // `inputGuardReason` en `input-monitor.ts`). La regla —CUÁNDO se bloquea y
  // CON QUÉ texto— vive solo ahí: `toggleInputListening`/`setInputDevice` ya
  // la aplican de verdad (rechazan aunque algo que no sea este componente los
  // llame), y acá solo se LEE con `useInputGuardReason()` para pintar el
  // mismo motivo, sin repetir la condición `phase !== 'idle'` ni el texto.
  //
  // Decisión: BLOQUEAR, no parar-y-avisar. Parar la toma como efecto
  // colateral de tocar un select sería su propia sorpresa (el usuario pierde
  // igual lo que llevaba cantado, solo que además sin quererlo), y no hay
  // nada en "cambiar de dispositivo" tan urgente que no pueda esperar a que
  // se termine de grabar. Mismo patrón que ya sigue `MidiSection.tsx` con el
  // botón de "Medir latencia" (deshabilitado + título con el motivo mientras
  // `useRecorderStore().phase !== 'idle'`).
  //
  // (El hot-unplug y el cambio de dispositivo del sistema son distintos: ahí
  // no se puede bloquear —el cable ya se fue— así que `input-monitor.ts` para
  // la toma sola y avisa por `useInputMonitorStore().error`, que ya se pinta
  // más abajo.)
  const guardReason = useInputGuardReason();
  const recording = guardReason !== null;

  useEffect(() => {
    void refreshInputDevices();
  }, []);

  const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;

  return (
    <>
      <h3 className="set-heading">{tr('Entrada', 'Input')}</h3>

      <div className="set-row">
        <span className="set-label">{tr('Escucharte', 'Monitoring')}</span>
        <button className="set-reset" onClick={(e) => openMonitorPanel(e.currentTarget)}>
          {tr('Escucharme en vivo…', 'Live monitoring…')}
        </button>
        <span className="set-value">
          {tr(
            'Micro, salida y por qué pista (con su Orbit Tune) te oyes, en un solo panel',
            'Mic, output and which track (with its Orbit Tune) you hear yourself through, in one panel',
          )}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">Orbit Tune</span>
        <button
          className={`set-toggle${autoTune ? ' on' : ''}`}
          role="switch"
          aria-checked={autoTune}
          aria-label={tr('Ponerme Orbit Tune al escucharme o grabar', 'Add Orbit Tune when I monitor or record')}
          onClick={() => setAutoTuneEnabled(!autoTune)}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {autoTune
            ? tr('Al escucharte o grabar, tu voz pasa sola por un Orbit Tune en la tonalidad del tema', 'When you monitor or record, your voice goes through an Orbit Tune in the song key')
            : tr('Te escuchas y te grabas tal cual; el Orbit Tune lo pones tú', 'You hear and record yourself as is; you add Orbit Tune')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Micro', 'Mic')}</span>
        <button
          className={`set-toggle${listening ? ' on' : ''}`}
          disabled={recording}
          title={
            guardReason ?? (listening ? tr('Cerrar el micro', 'Close the mic') : tr('Abrir el micro y medir su nivel', 'Open the mic and meter its level'))
          }
          onClick={() => void toggleInputListening()}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {listening ? tr('Abierto y midiendo', 'Open and metering') : tr('Cerrado', 'Closed')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Nivel', 'Level')}</span>
        <span className="in-meter">
          <span
            className={`in-meter-fill${peak >= 0.99 ? ' hot' : ''}`}
            style={{ transform: `scaleX(${Math.min(1, peak)})` }}
          />
        </span>
        <span className="set-value">
          {!listening ? '—' : db === -Infinity ? tr('Silencio', 'Silence') : formatDb(db)}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Dispositivo', 'Device')}</span>
        <PopupButton
          label={tr('Dispositivo de entrada', 'Input device')}
          classic="set-select"
          value={deviceId}
          disabled={recording && (guardReason ?? true)}
          title={guardReason ?? undefined}
          options={[{ value: '', label: tr('El del sistema', 'System default') }, ...devices.map((d) => ({ value: d.id, label: d.label }))]}
          onChange={(id) => void setInputDevice(id)}
        />
        <span className="set-value">
          {devices.length === 0
            ? tr('Abre el micro para ver la lista con nombres', 'Open the mic to see the list with names')
            : trCount(devices.length, 'entrada', 'entradas', 'input', 'inputs')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Pista', 'Track')}</span>
        <PopupButton
          label={tr('Pista por la que te escuchas', 'Track you monitor through')}
          search={tr('Buscar pista', 'Search tracks')}
          classic="set-select"
          value={trackIndex}
          options={project.mixer.map((t, i) => ({ value: i, label: i === 0 ? 'Master' : `${i} · ${t.name}` }))}
          onChange={setMonitorTrack}
        />
        <span className="set-value">{tr('Se oye con los efectos y el EQ de esa pista', 'Heard with that track’s effects and EQ')}</span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Ganancia', 'Gain')}</span>
        <Slider
          label={tr('Ganancia de entrada', 'Input gain')}
          min={0}
          max={4}
          step={0.05}
          factory={1}
          value={gain}
          format={(v) => (v === 0 ? tr('Cerrada', 'Closed') : formatGain(v))}
          onChange={setInputGain}
          classic={{
            after: <span className="set-value">{gain === 0 ? tr('Cerrada', 'Closed') : formatGain(gain)}</span>,
          }}
        />
        <button className="set-reset" disabled={gain === 1} title={tr('Ganancia unidad', 'Unity gain')} onClick={() => setInputGain(1)}>
          0 dB
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Monitor', 'Monitor')}</span>
        <button
          className={`set-toggle${monitor ? ' on' : ''}`}
          title={tr('Sacar la entrada por su pista', 'Send the input through its track')}
          aria-pressed={monitor}
          aria-busy={opening}
          onClick={() => {
            if (!opening) void toggleInputMonitor();
          }}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">{opening ? tr('Abriendo el micro…', 'Opening the mic…') : monitor ? tr('Sonando', 'On') : tr('Apagado', 'Off')}</span>
      </div>

      {recording && <p className="set-error">{guardReason}</p>}
      {monitor && (
        <p className="set-error">
          {tr(
            'Con altavoces esto es un acople: el micro coge lo que sale y vuelve a entrar. Cascos.',
            'With speakers this feeds back: the mic picks up the output and it loops back in. Use headphones.',
          )}
        </p>
      )}
      {error && <p className="set-error">{error}</p>}
      <p className="set-note">
        {tr(
          'La entrada se suma a su pista ANTES de los inserts, así que se oye con la cadena puesta — cantar con el reverb y el compresor que va a llevar la toma, no la voz seca. El navegador no le mete nada por su cuenta (ni cancelador de eco ni ganancia automática): la cadena la pone Orbit.',
          'The input joins its track BEFORE the inserts, so you hear it with the chain on — singing with the reverb and compressor the take will have, not the dry voice. The browser adds nothing of its own (no echo canceller, no auto gain): Orbit provides the chain.',
        )}
      </p>
    </>
  );
}
