/** Transporte: reproducción, grabación, tempo y niveles. La navegación vive aparte. */

import { useCallback, useRef } from 'react';
import { beatsInBar, meterBeatUnit, tr } from '@orbit/core';
import { engine, pausePlayback, play, setPlayMode, stopPlayback, store } from '../state/app';
import { monitorTrackIndex, useInputMonitorStore } from '../state/input-monitor';
import { toggleMonitorPanel, useMonitorPanel } from '../monitor/monitor-panel';
import {
  IconHeadphones,
  IconMetronome,
  IconPause,
  IconPlay,
  IconStop,
} from '../icons';
import { useProject } from '../state/useProject';
import { useUiStore } from '../state/ui';
import { Knob } from '../widgets/Knob';
import { NumberScrubber } from '../widgets/NumberScrubber';
import { LevelMeter } from '../widgets/LevelMeter';
import { KeySelector, RecordButton } from './RecordMenu';
import { PANEL_NAMES } from './window-catalog';
import './shell.css';

/**
 * Play directo por modo: si ya está sonando EN ESE modo, para; si no, arma el
 * modo y reproduce desde el caret. Lo usan los botones PAT/SONG y la paleta.
 */
export function playDirect(mode: 'pattern' | 'song'): void {
  const ui = useUiStore.getState();
  if (ui.playing && ui.playMode === mode) {
    stopPlayback();
    return;
  }
  setPlayMode(mode);
  void play();
}

export function Transport() {
  const project = useProject();
  const playing = useUiStore((s) => s.playing);
  const playMode = useUiStore((s) => s.playMode);
  const positionBeats = useUiStore((s) => s.positionBeats);
  const metronome = useUiStore((s) => s.metronome);
  const masterPeak = useUiStore((s) => s.masterPeakL);
  const masterRms = useUiStore((s) => s.masterRms);
  const clipped = useUiStore((s) => s.clipped);
  const cpu = useUiStore((s) => s.cpu);
  const compact = useUiStore((s) => s.compact);
  const monitorOn = useInputMonitorStore((s) => s.monitor);
  const inputPeak = useInputMonitorStore((s) => s.peak);
  // Repinta el título cuando cambia la pista del interruptor.
  useInputMonitorStore((s) => s.trackIndex);
  const monitorPanelOpen = useMonitorPanel((s) => s.open);

  const setTempo = useCallback((tempo: number) => {
    store.dispatch({ type: 'setTempo', tempo }, { mergeKey: 'transport:tempo' });
  }, []);

  const setSwing = useCallback((swing: number) => {
    store.dispatch({ type: 'setSwing', swing }, { mergeKey: 'transport:swing' });
  }, []);

  // Compás: el motor solo usa num para los compases; den queda en 4 u 8.
  const setTimeSigNum = useCallback(
    (num: number) => {
      store.dispatch(
        { type: 'setTimeSig', timeSig: { num: Math.round(num), den: project.timeSig.den } },
        { label: tr('Compás', 'Time signature'), mergeKey: 'transport:timesig' },
      );
    },
    [project.timeSig.den],
  );

  const setTimeSigDen = useCallback(
    (den: number) => {
      store.dispatch(
        { type: 'setTimeSig', timeSig: { num: project.timeSig.num, den: Math.round(den) } },
        { label: tr('Compás', 'Time signature'), mergeKey: 'transport:timesig' },
      );
    },
    [project.timeSig.num],
  );

  // Tap tempo: media de los últimos intervalos (se reinicia tras 2.5 s quieto).
  const taps = useRef<number[]>([]);
  const tapTempo = useCallback(() => {
    const now = performance.now();
    const list = taps.current;
    if (list.length > 0 && now - list[list.length - 1]! > 2500) list.length = 0;
    list.push(now);
    if (list.length > 6) list.shift();
    if (list.length < 2) return;
    const avgMs = (list[list.length - 1]! - list[0]!) / (list.length - 1);
    // BPM con 1 decimal, igual que el scrubber de tempo.
    const bpm = Math.min(999, Math.max(20, Math.round((60000 / avgMs) * 10) / 10));
    store.dispatch({ type: 'setTempo', tempo: bpm }, { mergeKey: 'transport:tempo' });
  }, []);

  const playPattern = useCallback(() => playDirect('pattern'), []);
  const playSong = useCallback(() => playDirect('song'), []);
  const toggleCompact = useCallback(() => {
    useUiStore.setState((s) => ({ compact: !s.compact }));
  }, []);

  // Estado visual de los dos play: `active` = sonando en ese modo;
  // `armed` = parado pero es el modo que usará la tecla Espacio.
  const playBtnClass = (mode: 'pattern' | 'song') =>
    `tbtn play${playing && playMode === mode ? ' active' : ''}${
      !playing && playMode === mode ? ' armed' : ''
    }`;

  const barLength = beatsInBar(project.timeSig);
  const bar = Math.floor(positionBeats / barLength) + 1;
  const beat = Math.floor((positionBeats % barLength) / meterBeatUnit(project.timeSig)) + 1;

  return (
    <div className="transport" role="group" aria-label={tr('Reproducción y grabación', 'Playback and recording')}>
      <div className="transport-group">
        <button
          className={playBtnClass('pattern')}
          aria-label={tr('Reproducir o detener el patrón', 'Play or stop the pattern')}
          aria-pressed={playing && playMode === 'pattern'}
          title={tr('Reproducir el Channel Rack (patrón activo) — Espacio reproduce el modo armado, L lo cambia', 'Play the Channel Rack (active pattern) — Space plays the armed mode, L switches it')}
          onClick={playPattern}
        >
          <IconPlay size={13} />
          <span className="play-label">{tr('Patrón', 'Pattern')}</span>
        </button>
        <button
          className={playBtnClass('song')}
          aria-label={tr('Reproducir o detener la canción', 'Play or stop the song')}
          aria-pressed={playing && playMode === 'song'}
          title={tr('Reproducir la Playlist (canción) — Espacio reproduce el modo armado, L lo cambia', 'Play the Playlist (song) — Space plays the armed mode, L switches it')}
          onClick={playSong}
        >
          <IconPlay size={13} />
          <span className="play-label">{tr('Canción', 'Song')}</span>
        </button>
        <button
          className="tbtn"
          title={tr('Pausa (conserva la posición)', 'Pause (keeps the position)')}
          aria-label={tr('Pausar', 'Pause')}
          disabled={!playing}
          onClick={pausePlayback}
        >
          <IconPause size={15} />
        </button>
        <button className="tbtn" title={tr('Detener', 'Stop')} aria-label={tr('Detener', 'Stop')} onClick={stopPlayback}>
          <IconStop size={15} />
        </button>
        {/* UN botón de grabar, partido: ● graba con el modo elegido y la
            flecha abre el modo, la cuenta, el clic y los otros grabadores
            (voz, MIDI, perillas). Ver RecordMenu.tsx. */}
        <RecordButton />
        {/* Cascos: abre «Escucharme en vivo» (entrada, salida, por qué
            pista pasa la voz y con qué efectos). Antes encendía el monitor a
            ciegas por la pista 1 del mixer, aunque el Autotune estuviera en
            otra: te oías sin afinar y nada decía por qué. */}
        <button
          className={`tbtn mon${monitorOn ? ' active' : ''}${inputPeak >= 0.99 ? ' hot' : ''}${monitorPanelOpen ? ' open' : ''}`}
          aria-label={tr('Escucharme en vivo', 'Live monitoring')}
          aria-pressed={monitorOn}
          aria-expanded={monitorPanelOpen}
          title={
            monitorOn
              ? tr(
                  `Te estás escuchando por la pista ${monitorTrackIndex()} — clic para ver o cambiar entrada, salida y pista`,
                  `You are monitoring through track ${monitorTrackIndex()} — click to see or change input, output and track`,
                )
              : tr(
                  'Escucharme en vivo: micro, salida y por qué pista (con su Autotune) te oyes',
                  'Live monitoring: mic, output and the track (with its Autotune) you hear yourself through',
                )
          }
          onClick={(e) => toggleMonitorPanel(e.currentTarget)}
        >
          <IconHeadphones size={15} />
          <span className="mon-level" style={{ transform: `scaleX(${Math.min(1, inputPeak)})` }} />
        </button>
        <button
          className={`tbtn${metronome ? ' active' : ''}`}
          aria-pressed={metronome}
          aria-label={tr('Metrónomo', 'Metronome')}
          title={tr('Metrónomo', 'Metronome')}
          onClick={() => {
            const next = !metronome;
            useUiStore.setState({ metronome: next });
            engine.setMetronome(next);
          }}
        >
          <IconMetronome size={15} />
        </button>
      </div>

      <div className="transport-group">
        <NumberScrubber
          value={project.tempo}
          min={20}
          max={999}
          step={0.1}
          dragStep={1}
          decimals={1}
          suffix="BPM"
          onChange={setTempo}
        />
        <span className="timesig" title={tr('Compás (pulsos por compás / figura)', 'Time signature (beats per bar / note value)')}>
          <NumberScrubber
            value={project.timeSig.num}
            min={1}
            max={16}
            step={1}
            onChange={setTimeSigNum}
          />
          <span className="timesig-sep">/</span>
          <NumberScrubber
            value={project.timeSig.den}
            min={4}
            max={8}
            step={4}
            dragStep={1}
            onChange={setTimeSigDen}
          />
        </span>
        <Knob
          value={project.swing}
          min={0}
          max={1}
          defaultValue={0}
          label="Swing"
          size={26}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={setSwing}
          paramRef={{ kind: 'transport', param: 'swing' }}
        />
        <button
          className="tbtn tap tap-tempo"
          title={tr('Marcar tempo (Tap tempo): pulsa al ritmo y el BPM sigue tus clics', 'Tap tempo: click in time and the BPM follows your clicks')}
          onClick={tapTempo}
        >
          {tr('Marcar tempo', 'Tap tempo')}
        </button>
        <KeySelector />
      </div>

      <div className="transport-group pos" title={tr('Compás : beat', 'Bar : beat')}>
        <span className="pos-display">
          {bar}:{beat}
        </span>
      </div>

      {/* Empuja medidores, CPU y Zen a la derecha de la toolbar. */}
      <div className="transport-spacer" />

      <div className="transport-group meter-group" title={tr('Nivel master (peak + línea RMS)', 'Master level (peak + RMS line)')}>
        <LevelMeter peak={masterPeak} rms={masterRms} height={22} />
        <button
          className={`clip-led${clipped ? ' on' : ''}`}
          aria-label={clipped ? tr('Restablecer aviso de saturación', 'Reset clipping warning') : tr('Sin saturación', 'No clipping')}
          title={clipped ? tr('Hubo clipping — clic para resetear', 'Clipping occurred — click to reset') : tr('Sin clipping', 'No clipping')}
          onClick={() => useUiStore.setState({ clipped: false })}
        />
      </div>

      <div className="transport-group">
        <span
          className={`cpu-display${cpu > 0.85 ? ' hot' : cpu > 0.6 ? ' warm' : ''}`}
          title={tr('Carga del motor de audio', 'Audio engine load')}
        >
          CPU {Math.round(cpu * 100)}%
        </span>
        <button
          className={`tbtn zen${compact ? ' active' : ''}`}
          aria-pressed={compact}
          title={`${PANEL_NAMES.focus.name}: ${PANEL_NAMES.focus.purpose}`}
          onClick={toggleCompact}
        >
          {PANEL_NAMES.focus.name}
        </button>
      </div>
    </div>
  );
}
