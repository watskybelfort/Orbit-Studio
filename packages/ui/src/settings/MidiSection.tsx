/**
 * Entrada dentro de Ajustes: qué controladores MIDI escuchan, cómo se
 * interpreta lo que mandan, qué mando está atado a qué parámetro, y —desde el
 * enrutado de entradas— qué canal FÍSICO de la interfaz entra en qué pista.
 *
 * El LED de actividad es la mitad de lo que sirve este panel: cuando un
 * teclado "no funciona" lo primero que hay que saber es si sus mensajes están
 * llegando, y eso no se ve en ningún otro sitio. El medidor por entrada, más
 * abajo, es lo mismo para el audio: con dos micros abiertos es lo único que
 * dice cuál de los dos está saturando.
 */

import { useEffect, useState } from 'react';
import {
  MAX_INPUT_ROUTES,
  describeParamRef,
  projectInputRoutes,
  resolveInputRoutes,
  getLocale,
  tr,
  trCount,
  formatGain,
  formatPercent,
  formatUnit,
} from '@orbit/core';
import { PopupButton, Slider } from '../kit';
import {
  MIDI_QUANTIZE,
  setMidiBendRange,
  setMidiChannel,
  setMidiDeviceEnabled,
  setMidiOctave,
  setMidiQuantize,
  setMidiVelocityCurve,
  setPcPiano,
  useLiveInputStore,
} from '../state/live-input';

import {
  midiSourceLabel,
  midiTarget,
  removeMidiMapping,
  useMidiLearnStore,
} from '../state/midi-learn';
import {
  MIDI_ACTIONS,
  actionSourceLabel,
  clearMidiAction,
  learnMidiAction,
  midiActionLabel,
  stopLearningMidiAction,
  useMidiActions,
} from '../state/midi-actions';
import { BEND_RANGES, VELOCITY_CURVES } from '../state/midi-message';
import { midiLedOffIn } from './midi-activity';
import { useProject } from '../state/useProject';
import {
  addInputRoute,
  patchInputRoute,
  removeInputRoute,
  setInputRouteChannels,
  useInputMonitorStore,
} from '../state/input-monitor';
import { useRecorderStore } from '../state/recorder';
import {
  latencyMs,
  refreshStaleness,
  runLatencyCalibration,
  setLatencyMsManually,
  setLatencySamplesManually,
  useLatencyCalibrationStore,
} from '../state/latency-calibration';
import { NumberScrubber } from '../widgets/NumberScrubber';
import { IconClose } from '../icons';

/**
 * El LED de actividad, con su propia suscripción: cada mensaje MIDI y su
 * apagado repintan solo este punto, no la sección entera (auditoría 04-H15).
 */
function MidiActivityLed() {
  const [, setNow] = useState(0);
  const lastMessageAt = useLiveInputStore((s) => s.lastMessageAt);
  const now = performance.now();
  const offIn = midiLedOffIn(lastMessageAt, now);
  useEffect(() => {
    if (offIn === null) return;
    // Un solo temporizador, hasta el instante en que toca apagarse.
    const id = setTimeout(() => setNow(performance.now()), offIn + 1);
    return () => clearTimeout(id);
  }, [lastMessageAt, offIn]);
  return <span className={`midi-led${offIn !== null ? ' on' : ''}`} />;
}

/** Pedal o pad para grabar y repetir la toma sin soltar el micro. */
function MidiActionRows() {
  const bindings = useMidiActions((s) => s.bindings);
  const learning = useMidiActions((s) => s.learning);
  // Cerrar Ajustes a medias no deja un pedal esperando a atarse solo.
  useEffect(() => stopLearningMidiAction, []);
  return (
    <>
      <h3 className="set-heading">{tr('Grabar con un pedal o un pad', 'Record with a pedal or a pad')}</h3>
      {MIDI_ACTIONS.map((id) => {
        const source = bindings[id];
        return (
          <div key={id} className="set-row">
            <span className="set-label">{midiActionLabel(id)}</span>
            <button className="tbtn" aria-pressed={learning === id} onClick={() => learnMidiAction(id)}>
              {learning === id
                ? tr('Písalo ahora…', 'Press it now…')
                : source
                  ? actionSourceLabel(source)
                  : tr('Asignar', 'Assign')}
            </button>
            {source && learning !== id && (
              <button className="tbtn" onClick={() => clearMidiAction(id)}>
                {tr('Quitar', 'Remove')}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

export function MidiSection() {
  const project = useProject();
  const devices = useLiveInputStore((s) => s.devices);
  const channel = useLiveInputStore((s) => s.channel);
  const octave = useLiveInputStore((s) => s.octave);
  const pcPiano = useLiveInputStore((s) => s.pcPiano);
  const curve = useLiveInputStore((s) => s.velocityCurve);
  const quantize = useLiveInputStore((s) => s.quantize);
  const bendRange = useLiveInputStore((s) => s.bendRange);
  const bend = useLiveInputStore((s) => s.bendSemitones);

  const heldKeys = useLiveInputStore((s) => s.heldKeys);
  const sustainedKeys = useLiveInputStore((s) => s.sustainedKeys);
  const mappings = useMidiLearnStore((s) => s.mappings);
  const learning = useMidiLearnStore((s) => s.learning);

  const inputDeviceId = useInputMonitorStore((s) => s.deviceId);
  const inputDevices = useInputMonitorStore((s) => s.devices);
  const channelCount = useInputMonitorStore((s) => s.channelCount);
  const routePeaks = useInputMonitorStore((s) => s.routePeaks);
  const inputPeak = useInputMonitorStore((s) => s.peak);
  const inputTrack = useInputMonitorStore((s) => s.trackIndex);
  const inputGain = useInputMonitorStore((s) => s.gain);
  const inputMonitor = useInputMonitorStore((s) => s.monitor);
  const recPhase = useRecorderStore((s) => s.phase);
  const latSamples = useLatencyCalibrationStore((s) => s.delaySamples);
  const latSource = useLatencyCalibrationStore((s) => s.source);
  const latStatus = useLatencyCalibrationStore((s) => s.status);
  const latConfidence = useLatencyCalibrationStore((s) => s.confidence);
  const latError = useLatencyCalibrationStore((s) => s.error);
  const latStale = useLatencyCalibrationStore((s) => s.stale);

  // Cambiar de dispositivo de entrada es EL motivo típico de que el número
  // calibrado deje de valer: recalcular el aviso en cuanto pasa (y también al
  // abrir Ajustes, que es cuando de verdad importa que se vea).
  useEffect(() => {
    refreshStaleness();
  }, [inputDeviceId]);

  const mappingList = Object.values(mappings).sort((a, b) => a.source.localeCompare(b.source));

  // Las rutas del proyecto y su resolución contra el aparato abierto. Se
  // resuelve aquí con el MISMO helper que usan el motor y el grabador: si la
  // UI resolviera por su cuenta, el índice de una entrada podría no significar
  // lo mismo en los tres sitios, y ese índice es lo que enlaza una toma con su
  // pista.
  const declaredRoutes = projectInputRoutes(project);
  const resolvedRoutes = resolveInputRoutes(project, {
    ...(channelCount > 0 ? { channelCount } : null),
    fallback: { mixerTrack: inputTrack, gain: inputGain, monitor: inputMonitor },
  });
  // Cuántos canales ofrecer en los selectores: los del aparato abierto, los
  // que declare la lista de dispositivos, o al menos los que ya usa el
  // proyecto (para poder ver —y arreglar— una ruta que apunta a un canal que
  // esta máquina no tiene).
  const declaredChannels = inputDevices.find((d) => d.id === inputDeviceId)?.channels ?? 0;
  const usedChannels = resolvedRoutes.reduce(
    (max, r) => Math.max(max, r.srcL + 1, r.srcR + 1),
    2,
  );
  const channelOptions = Math.max(2, channelCount, declaredChannels, usedChannels);

  return (
    <>
      <h3 className="set-heading">MIDI</h3>

      <div className="set-row">
        <span className="set-label">{tr('Actividad', 'Activity')}</span>
        <MidiActivityLed />
        <span className="set-value">
          {devices.length === 0
            ? tr('Ningún controlador conectado', 'No controller connected')
            : tr(
                `${heldKeys} nota(s) sonando${sustainedKeys > 0 ? ` · ${sustainedKeys} con pedal` : ''}`,
                `${trCount(heldKeys, 'note', 'notes', 'note', 'notes')} playing${sustainedKeys > 0 ? ` · ${sustainedKeys} sustained` : ''}`,
              )}
        </span>
      </div>

      {devices.length === 0 && (
        <p className="set-note">
          {tr(
            'Enchufa un teclado o una superficie de mandos y aparecerá aquí sola.',
            'Plug in a keyboard or a control surface and it will show up here on its own.',
          )}
        </p>
      )}
      <div className="midi-devices">
        {devices.map((d) => (
          <label key={d.id} className="midi-device">
            <input
              type="checkbox"
              checked={d.enabled}
              onChange={(e) => setMidiDeviceEnabled(d.id, e.target.checked)}
            />
            <span className="midi-device-name">{d.name}</span>
          </label>
        ))}
        <label
          className="midi-device"
          title={tr('Fila Z, la octava central; fila Q, la de arriba. Apagado, las letras quedan solo para los atajos', 'Z row, the middle octave; Q row, the one above. Turned off, letters are only shortcuts')}
        >
          <input type="checkbox" checked={pcPiano} onChange={(e) => setPcPiano(e.target.checked)} />
          <span className="midi-device-name">{tr('Teclado del PC, filas Z y Q (Ctrl+T)', 'Computer keyboard, Z and Q rows (Ctrl+T)')}</span>
        </label>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Canal', 'Channel')}</span>
        <PopupButton
          label={tr('Canal MIDI', 'MIDI channel')}
          classic="set-select"
          value={channel}
          options={Array.from({ length: 17 }, (_, i) => ({ value: i, label: i === 0 ? tr('Todos', 'All') : String(i) }))}
          onChange={setMidiChannel}
        />
        <span className="set-value">
          {channel === 0
            ? tr('Escucha los 16 canales', 'Listens to all 16 channels')
            : tr(`Solo el canal ${channel}`, `Channel ${channel} only`)}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Octava', 'Octave')}</span>
        <Slider
          label={tr('Octava', 'Octave')}
          min={-4}
          max={4}
          step={1}
          factory={0}
          origin={0}
          value={octave}
          format={(v) => (v === 0 ? tr('Sin transponer', 'Not transposed') : `${v > 0 ? '+' : '−'}${trCount(Math.abs(v), 'octava', 'octavas', 'octave', 'octaves')}`)}
          onChange={setMidiOctave}
          classic={{
            after: <span className="set-value">{octave === 0 ? tr('Sin transponer', 'Not transposed') : tr(`${octave > 0 ? '+' : ''}${octave} octava(s)`, `${octave > 0 ? '+' : ''}${octave} octave(s)`)}</span>,
          }}
        />
        <button
          className="set-reset"
          disabled={octave === 0}
          title={tr('Volver a la afinación del teclado', 'Back to the keyboard’s own tuning')}
          onClick={() => setMidiOctave(0)}
        >
          0
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Rueda de tono', 'Pitch wheel')}</span>
        <PopupButton
          label={tr('Rueda de tono', 'Pitch wheel')}
          classic="set-select"
          value={bendRange}
          options={BEND_RANGES.map((r) => ({ value: r, label: `±${r} ${r === 1 ? tr('semitono', 'semitone') : tr('semitonos', 'semitones')}` }))}
          onChange={setMidiBendRange}
          title={tr('Cuánto dobla la rueda arriba del todo', 'How far the wheel bends at full travel')}
        />
        <span className="set-value">
          {/* El valor vivo es la mitad de lo que sirve esto: con la rueda del
              teclado en la mano, es lo único que dice si sus mensajes llegan
              y si el rango es el que se esperaba. */}
          {bend === 0
            ? bendRange === 12
              ? tr('Una octava entera', 'A full octave')
              : tr('Centrada', 'Centered')
            : `${tr('Doblando', 'Bending')} ${formatUnit(bend, 'st', 2, { signed: true })}`}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Pulsación', 'Velocity')}</span>
        <PopupButton
          label={tr('Pulsación', 'Velocity')}
          classic="set-select"
          value={curve}
          options={VELOCITY_CURVES.map((c) => ({ value: c.id, label: c.label }))}
          onChange={setMidiVelocityCurve}
        />
        <span className="set-value">
          {curve === 'soft'
            ? tr('Sube las notas flojas (teclados de acción ligera)', 'Lifts soft notes (light-action keyboards)')
            : curve === 'hard'
              ? tr('Baja las notas flojas (hay que pegarle)', 'Lowers soft notes (you have to hit hard)')
              : curve === 'fixed'
                ? tr('Todas las notas con la misma fuerza', 'Every note at the same velocity')
                : tr('Tal cual lo manda el teclado', 'Exactly as the keyboard sends it')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Grabar a', 'Record quantize')}</span>
        <PopupButton
          label={tr('Grabar a', 'Record quantize')}
          classic="set-select"
          value={quantize}
          options={MIDI_QUANTIZE.map((q) => ({ value: q.id, label: q.label }))}
          onChange={setMidiQuantize}
        />
        <span className="set-value">
          {quantize === 'off'
            ? tr('Los inicios se quedan donde caigan', 'Note starts stay where they land')
            : tr(`Los inicios se cuadran a ${quantize}`, `Note starts snap to ${quantize}`)}
        </span>
      </div>
      <p className="set-note">
        {tr(
          'Grabando sobre un patrón en loop, lo tocado cae al patrón al cerrar cada vuelta: no hay que parar para verlo. Las teclas que sigas pulsando se parten en el cierre y siguen en la vuelta siguiente.',
          'Recording over a looping pattern, what you play lands in the pattern as each pass ends: no need to stop to see it. Keys you are still holding are split at the loop point and carry on into the next pass.',
        )}
      </p>

      <h3 className="set-heading">{tr('Entradas de audio', 'Audio inputs')}</h3>
      <p className="set-note">
        {tr(
          'Con una interfaz de varias entradas, aquí se dice cuál entra por dónde: el micro de la voz a su pista, la guitarra a la suya, y las dos grabando a la vez desde un solo aparato. Sin declarar nada, Orbit usa el par 1-2 de siempre.',
          'With a multi-input interface, this is where you say what comes in where: the vocal mic to its track, the guitar to its own, both recording at once from a single device. With nothing declared, Orbit uses the usual 1-2 pair.',
        )}
      </p>

      <div className="set-row">
        <span className="set-label">{tr('Aparato', 'Device')}</span>
        <span className="set-value">
          {channelCount > 0
            ? tr(
                `${channelCount} ${channelCount === 1 ? 'entrada' : 'entradas'} abiertas`,
                `${trCount(channelCount, 'input', 'inputs', 'input', 'inputs')} open`,
              )
            : declaredChannels > 0
              ? tr(
                  `Declara ${declaredChannels} entrada(s) · abre el micro para usarlas`,
                  `Reports ${trCount(declaredChannels, 'input', 'inputs', 'input', 'inputs')} · open the mic to use them`,
                )
              : tr('Cerrado: abre el micro para saber cuántas entradas trae', 'Closed: open the mic to find out how many inputs it has')}
        </span>
      </div>

      <div className="input-routes">
        {resolvedRoutes.map((route, index) => {
          const declared = route.routeId ? project.inputRoutes[route.routeId] : undefined;
          const mono = route.srcR < 0 || route.srcR === route.srcL;
          const peak = route.routeId ? (routePeaks[index] ?? 0) : inputPeak;
          return (
            <div
              key={route.routeId ?? 'default'}
              className={`input-route${route.available ? '' : ' missing'}`}
            >
              <input
                className="input-route-name"
                value={route.name}
                disabled={!declared}
                title={
                  declared
                    ? tr('Nombre de la entrada', 'Input name')
                    : tr('La entrada por defecto no tiene nombre propio', 'The default input has no name of its own')
                }
                onChange={(e) =>
                  declared && patchInputRoute(declared.id, { name: e.target.value })
                }
              />
              <PopupButton
                label={tr('Canal físico de la interfaz', 'Physical interface channel')}
                classic="set-select"
                value={route.srcL}
                disabled={!declared}
                title={tr('Canal físico de la interfaz', 'Physical interface channel')}
                options={Array.from({ length: channelOptions }, (_, i) => ({ value: i, label: String(i + 1) }))}
                onChange={(srcL) => declared && setInputRouteChannels(declared.id, srcL, mono ? null : route.srcR)}
              />
              <PopupButton
                label={tr('Canal derecho', 'Right channel')}
                classic="set-select"
                value={mono ? -1 : route.srcR ?? -1}
                disabled={!declared}
                title={tr('Canal derecho; en mono el izquierdo llega a los dos lados', 'Right channel; in mono the left one feeds both sides')}
                options={[{ value: -1, label: 'Mono' }, ...Array.from({ length: channelOptions }, (_, i) => ({ value: i, label: String(i + 1) }))]}
                onChange={(value) => declared && setInputRouteChannels(declared.id, route.srcL, value < 0 ? null : value)}
              />
              <label className="input-route-track" title={tr('Pista de mixer por la que entra', 'Mixer track it comes in through')}>
                {tr('Pista', 'Track')}
                <input
                  type="number"
                  min={0}
                  max={project.mixer.length - 1}
                  value={route.mixerTrack}
                  disabled={!declared}
                  onChange={(e) =>
                    declared &&
                    patchInputRoute(declared.id, { mixerTrack: Number(e.target.value) })
                  }
                />
              </label>
              <label className="input-route-gain" title={tr('Ganancia de esta entrada, antes de llegar a la pista', 'Gain of this input, before it reaches the track')}>
                <Slider
                  label={tr('Ganancia de esta entrada', 'Gain of this input')}
                  min={0}
                  max={4}
                  step={0.05}
                  factory={1}
                  value={route.gain}
                  disabled={!declared}
                  format={(v) => (v === 0 ? tr('Cerrada', 'Closed') : formatGain(v))}
                  onChange={(gain) => declared && patchInputRoute(declared.id, { gain })}
                  classic={{ after: <span className="input-route-gain-value">{formatGain(route.gain)}</span> }}
                />
              </label>
              <label className="input-route-flag" title={tr('Graba cuando se pulse Rec', 'Records when Rec is pressed')}>
                <input
                  type="checkbox"
                  checked={route.armed}
                  disabled={!declared}
                  onChange={(e) => declared && patchInputRoute(declared.id, { armed: e.target.checked })}
                />
                {tr('Armar', 'Arm')}
              </label>
              <label className="input-route-flag" title={tr('Se oye por su pista, con su cadena puesta', 'Heard through its track, with its chain on')}>
                <input
                  type="checkbox"
                  checked={route.monitor}
                  disabled={!declared}
                  onChange={(e) =>
                    declared && patchInputRoute(declared.id, { monitor: e.target.checked })
                  }
                />
                {tr('Oír', 'Monitor')}
              </label>
              <span className="input-route-meter" title={tr('Pico de esta entrada, antes de su ganancia', 'Peak of this input, before its gain')}>
                <span style={{ width: `${Math.min(100, peak * 100)}%` }} />
              </span>
              {declared && (
                <button
                  className="custom-del"
                  title={tr('Quitar esta entrada', 'Remove this input')}
                  onClick={() => removeInputRoute(declared.id)}
                >
                  <IconClose className="glyph" size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="set-row">
        <button
          className="tbtn"
          disabled={declaredRoutes.length >= MAX_INPUT_ROUTES}
          title={
            declaredRoutes.length === 0
              ? tr('Hace explícita la entrada de siempre y añade una más', 'Makes the usual input explicit and adds one more')
              : tr('Añade otra entrada', 'Adds another input')
          }
          onClick={addInputRoute}
        >
          {tr('Añadir entrada', 'Add input')}
        </button>
        <span className="set-value">
          {declaredRoutes.length === 0
            ? tr('Sin declarar: el par 1-2 a la pista de siempre', 'None declared: the 1-2 pair to the usual track')
            : tr(`${declaredRoutes.length} de ${MAX_INPUT_ROUTES}`, `${declaredRoutes.length} of ${MAX_INPUT_ROUTES}`)}
        </span>
      </div>

      {resolvedRoutes.some((r) => !r.available) && (
        <p className="set-error">
          {tr(
            'Hay entradas apuntando a canales que este aparato no tiene: no suenan ni graban. Se quedan donde están —enchufar la interfaz las devuelve a la vida— pero mientras tanto no cuentan como armadas.',
            'Some inputs point to channels this device does not have: they neither sound nor record. They stay where they are —plugging the interface back in brings them to life— but meanwhile they do not count as armed.',
          )}
        </p>
      )}

      <h3 className="set-heading">{tr('Mandos aprendidos', 'Learned controls')}</h3>

      {learning !== null && (
        <p className="set-note learning">
          {tr('Esperando a que muevas un mando para atarlo a', 'Waiting for you to move a control to bind it to')}{' '}
          <strong>{describeParamRef(learning, project)}</strong>.
        </p>
      )}
      {mappingList.length === 0 ? (
        <p className="set-note">
          {getLocale() === 'en' ? (
            <>
              None yet. Right-click any knob or fader → <em>Learn MIDI</em>, and move the control on
              your controller. The map is stored per control (CC 74, not "CC 74 on that keyboard"), so
              switching USB ports does not break it.
            </>
          ) : (
            <>
              Ninguno todavía. Clic derecho en cualquier perilla o fader → <em>Aprender MIDI</em>, y
              mueve el mando del controlador. El mapa se guarda por mando (CC 74, no "el CC 74 de ese
              teclado"), así que cambiar de puerto USB no lo rompe.
            </>
          )}
        </p>
      ) : (
        <div className="midi-maps">
          {mappingList.map((m) => (
            <div key={m.source} className="midi-map">
              <span className="midi-map-source">{midiSourceLabel(m.source)}</span>
              <span className="midi-map-target">{describeParamRef(midiTarget(m, project) ?? m.ref, project)}</span>
              <button
                className="custom-del"
                title={tr('Soltar este mando', 'Unbind this control')}
                onClick={() => removeMidiMapping(m.source)}
              >
                <IconClose className="glyph" size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <MidiActionRows />

      <h3 className="set-heading">{tr('Latencia de grabación', 'Recording latency')}</h3>
      <p className="set-note">
        {tr(
          'Entre el micro y el motor hay un buffer del sistema que nadie compensa solo: cada toma cae unos milisegundos tarde respecto de lo que cantaste. Este bucle lo mide sacando un barrido por los altavoces y escuchándolo volver por el micro —hace falta que la salida LLEGUE a la entrada: un cable de salida a entrada, o altavoces con el micro delante. Con cascos puestos no hay bucle que medir, y eso se detecta y se avisa en vez de guardar un cero.',
          'Between the mic and the engine there is a system buffer that nothing compensates on its own: every take lands a few milliseconds later than what you sang. This loop measures it by playing a sweep through the speakers and listening to it come back through the mic —the output has to REACH the input: a cable from output to input, or speakers with the mic in front. With headphones on there is no loop to measure, and that is detected and reported instead of saving a zero.',
        )}
      </p>

      <div className="set-row">
        <span className="set-label">{tr('Bucle', 'Loopback')}</span>
        <button
          className="tbtn"
          disabled={latStatus === 'measuring' || recPhase !== 'idle'}
          title={
            recPhase !== 'idle'
              ? tr('Para la toma en curso antes de calibrar', 'Stop the current take before calibrating')
              : tr('Saca un barrido por los altavoces y lo escucha volver por el micro', 'Plays a sweep through the speakers and listens to it come back through the mic')
          }
          onClick={() => void runLatencyCalibration()}
        >
          {latStatus === 'measuring' ? tr('Midiendo…', 'Measuring…') : tr('Medir latencia', 'Measure latency')}
        </button>
        <span className="set-value">
          {latStatus === 'measuring'
            ? tr('Sonando el barrido y escuchando el micro…', 'Playing the sweep and listening to the mic…')
            : recPhase !== 'idle'
              ? tr('Hay una toma en curso', 'A take is in progress')
              : latConfidence !== null
                ? tr(
                    `Última medida: confianza ${formatPercent(latConfidence)}`,
                    `Last measurement: ${formatPercent(latConfidence)} confidence`,
                  )
                : latSource === 'manual'
                  ? tr('Puesto a mano, sin medir', 'Set by hand, not measured')
                  : tr('Sin calibrar todavía', 'Not calibrated yet')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Retardo', 'Delay')}</span>
        <NumberScrubber
          value={Math.round(latencyMs())}
          min={0}
          max={1000}
          step={1}
          suffix=" ms"
          onChange={setLatencyMsManually}
        />
        <span className="set-value">
          {latSamples === 0
            ? tr('Sin compensar: el clip cae donde se grabó, tal cual', 'No compensation: the clip lands where it was recorded, as is')
            : tr(
                `${latSamples} muestras · cada toma nueva nace corrida esto hacia atrás`,
                `${latSamples} samples · every new take is shifted back by this much`,
              )}
        </span>
        <button
          className="set-reset"
          disabled={latSamples === 0}
          title={tr('Quitar la compensación', 'Remove the compensation')}
          onClick={() => setLatencySamplesManually(0)}
        >
          0
        </button>
      </div>
      <p className="set-note">
        {getLocale() === 'en' ? (
          <>
            The number can be edited by hand: if you know your interface, you know its figure.
            Measuring again overwrites whatever is there, typed or measured. <strong>With wireless
            headphones</strong> the loop cannot be measured and the delay is large (on Bluetooth,
            150–250 ms): record a take, line it up by ear in the Playlist with Alt+←/→ (10 ms; with
            Shift, 1 ms), and enter here how far you moved it. From then on every new take lands in
            place.
          </>
        ) : (
          <>
            El número es editable a mano: quien conoce su interfaz sabe su cifra. Medirlo de nuevo
            sobrescribe lo que haya, a mano o medido. <strong>Con audífonos inalámbricos</strong> el
            bucle no se puede medir y el retardo es grande (en Bluetooth, 150–250 ms): graba una toma,
            cuádrala a oído en la Playlist con Alt+←/→ (10 ms; con Shift, 1 ms), y pon aquí lo que la
            moviste. Desde entonces cada toma nueva cae ya en su sitio.
          </>
        )}
      </p>

      {latStale && (
        <p className="set-error">
          {tr(
            'El aparato de entrada cambió desde la última calibración: este número podría ya no valer. Vuelve a medir.',
            'The input device changed since the last calibration: this number may no longer be valid. Measure again.',
          )}
        </p>
      )}
      {latError && <p className="set-error">{latError}</p>}
    </>
  );
}
