/**
 * La barra de arriba, en dos filas (DIS-12).
 *
 * Arriba, lo que se mira: los menús, qué proyecto es, dónde caerá la próxima toma, el
 * nivel y los botones de la ventana. Abajo, lo que se pulsa: los cuatro editores, el
 * transporte y las utilidades. Grabando, la cápsula entera va en rojo con el tiempo de
 * la toma, para verlo desde el micro.
 *
 * Lo que se mueve solo —posición, CPU, niveles, tiempo de la toma— son hojas con su
 * propia suscripción: con la canción sonando, la barra no se repinta.
 *
 * «Clásico» sigue con la suya: `TitleBar`, `Transport` y `StudioNavigation`.
 */

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { formatMpc, formatPercent, tr } from '@orbit/core';
import { Button, IconButton, Segmented, Slider } from '../kit';
import { roam } from '../kit/overlay/keys';
import { NOT_TYPING } from '../kit/overlay/typeahead';
import {
  IconBrowser,
  IconClaude,
  IconDown,
  IconExport,
  IconFocus,
  IconHelp,
  IconLayout,
  IconMetronome,
  IconMore,
  IconPause,
  IconPlay,
  IconSearch,
  IconSettings,
  IconStop,
} from '../icons';
import { usePaletteStore } from '../palette';
import { pausePlayback, play, setPlayMode, stopPlayback } from '../state/app';
import { useAutosave } from '../state/autosave';
import { useInputMonitorStore } from '../state/input-monitor';
import { LAYOUT_PRESETS } from '../state/layouts';
import { projectName, useProjectFile } from '../state/project-file';
import { recordedSeconds, setCountInBars, useRecorderStore } from '../state/recorder';
import { useUiStore, type WindowId } from '../state/ui';
import { useProject } from '../state/useProject';
import { formatTakeDuration } from '../state/take-journal';
import { gainToPos } from '../widgets/fader-law';
import { MeterCanvas, MeterSlot } from '../widgets/MeterCanvas';
import { MpcPoints } from '../widgets/MpcPoints';
import { NumberScrubber } from '../widgets/NumberScrubber';
import { BAR_BREAKPOINTS } from './compact-layout';
import { MenuBar } from './MenuBar';
import { MenuButton } from './menu-list';
import { PopoverButton } from './PopoverButton';
import { ArmedChips, KeySelector, PlanFix, RECORD_OPTIONS, useNextTake, useRecordControl, VoicePrepHost } from './RecordMenu';
import { toggleRecordFromUi } from '../state/record-gesture';
import { BAR_EDITORS, editorNavKey, parseEditorNavKey } from './studio-nav-key';
import { moreToolsItems, openStudioGuide, organizeMenuItems, StudioGuideHost } from './StudioNavigation';
import { maximizeOnDoubleClick, WindowButtons } from './TitleBar';
import { CpuDisplay, MonitorButton, PositionDisplay, toggleMetronome, useTempoActions } from './Transport';
import { countInLabel } from './transport-menus';
import { deskPreview } from './desk-preview';
import { PANEL_NAMES, WINDOW_CATALOG, windowTooltip } from './window-catalog';
import { preloadWindow } from './window-panels';
import './TitleBar.css';
import './shell.css';
import './topbar.css';

// ── Fila de arriba ───────────────────────────────────────────────────────────

/** El proyecto, con su punto si hay algo sin guardar, y dónde caerá la próxima toma. */
function ProjectLine() {
  const title = useProject().meta.title;
  const path = useProjectFile((s) => s.path);
  const dirty = useAutosave((s) => s.dirty);
  const take = useNextTake();
  const name = projectName({ title, path });
  return (
    <div className="tb-project">
      {dirty && <span className="tb-project__dirty" role="img" aria-label={tr('Sin guardar', 'Unsaved')} title={tr('Hay cambios sin guardar', 'There are unsaved changes')} />}
      <span className="tb-project__name" title={path ?? name}>{name}</span>
      {take.phase === 'idle' && take.inView && <span className="tb-project__take" title={take.title}>{take.caption}</span>}
      {take.plan?.warning && <PlanFix warning={take.plan.warning} className="tb-chip" />}
      <ArmedChips className="tb-chip" />
    </div>
  );
}

/** El nivel del Master, izquierda y derecha: los medidores de siempre, tumbados por CSS. */
function MasterLevel() {
  return (
    <div className="tb-level" title={tr('Nivel del Master, izquierda y derecha', 'Master level, left and right')}>
      <div>
        <MeterSlot source="L" />
        <MeterSlot source="R" />
        <MeterCanvas />
      </div>
    </div>
  );
}

function ClipWarning() {
  const clipped = useUiStore((s) => s.clipped);
  return (
    <button
      type="button"
      className="tb-clip"
      data-on={clipped || undefined}
      aria-label={clipped ? tr('El Master saturó. Quitar el aviso', 'The Master clipped. Clear the warning') : tr('El Master no ha saturado', 'The Master has not clipped')}
      title={clipped ? tr('El Master saturó · clic para quitar el aviso', 'The Master clipped · click to clear the warning') : tr('El Master no ha saturado', 'The Master has not clipped')}
      onClick={() => useUiStore.setState({ clipped: false })}
    />
  );
}

// ── Editores ─────────────────────────────────────────────────────────────────

/** Los demás, por grupos y en tres columnas. */
function Tools({ close }: { close: () => void }) {
  const groups: { label: string; items: ReturnType<typeof moreToolsItems> }[] = [];
  for (const item of moreToolsItems([...BAR_EDITORS, 'export'])) {
    if (item.heading) groups.push({ label: item.label, items: [] });
    else groups.at(-1)!.items.push(item);
  }
  return groups.map((group) => (
    <div key={group.label} className="tb-tools__group" role="group" aria-label={group.label}>
      <h3>{group.label}</h3>
      {group.items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="menu-item"
          title={item.title}
          onPointerEnter={item.onPoint}
          onClick={() => {
            close();
            item.action?.();
          }}
        >
          {item.icon && <item.icon size={16} />}
          <span>{item.label}</span>
          {item.checked && <span className="tb-tools__open" role="img" aria-label={tr('A la vista', 'In view')} />}
          {item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>}
        </button>
      ))}
    </div>
  ));
}

function Editors() {
  const { front, open } = parseEditorNavKey(useUiStore((s) => editorNavKey(s.windows, BAR_EDITORS)));
  const typed = useRef(NOT_TYPING);
  const rows = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>('.menu-item')];
    // A los lados, a la fila de la misma altura en la columna de al lado.
    const from = list.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement);
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && from >= 0) {
      const at = list[from]!.getBoundingClientRect();
      const side = list
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        .filter(({ box }) => (e.key === 'ArrowRight' ? box.left > at.right - 1 : box.right < at.left + 1))
        .sort((a, b) => Math.abs(a.box.left - at.left) - Math.abs(b.box.left - at.left) || Math.abs(a.box.top - at.top) - Math.abs(b.box.top - at.top))[0];
      side?.el.focus();
      e.preventDefault();
    } else roam(e, list, typed);
  };
  return (
    <nav className="tb-editors" aria-label={tr('Editores', 'Editors')}>
      <div
        className="o-seg"
        role="group"
        data-none={front ? undefined : ''}
        style={{ '--n': BAR_EDITORS.length, '--i': front ? BAR_EDITORS.indexOf(front) : 0 } as React.CSSProperties}
      >
        {BAR_EDITORS.map((id) => {
          const { name, short = name, Icon } = WINDOW_CATALOG[id];
          return (
            <button
              key={id}
              type="button"
              aria-current={front === id ? 'true' : undefined}
              aria-label={open.has(id) ? tr(`${name}, abierto`, `${name}, open`) : name}
              title={windowTooltip(id)}
              onPointerEnter={() => void preloadWindow(id)}
              onClick={() => useUiStore.getState().openWindow(id)}
            >
              <Icon size={16} />
              <span className="o-seg__text" data-text={short}>{short}</span>
              {open.has(id) && front !== id && <i className="tb-dot" />}
            </button>
          );
        })}
      </div>
      <PopoverButton
        className="o-ib"
        label={tr('Más herramientas', 'More tools')}
        role="menu"
        bodyClass="tb-tools"
        body={(close) => <Tools close={close} />}
        onBodyKey={rows}
      >
        <IconMore />
      </PopoverButton>
    </nav>
  );
}

// ── Transporte ───────────────────────────────────────────────────────────────

/** Uno solo, como en FL: el mismo botón pausa. */
function PlayButton() {
  const playing = useUiStore((s) => s.playing);
  const label = playing ? tr('Pausar', 'Pause') : tr('Reproducir', 'Play');
  return (
    <button
      type="button"
      className="tb-play"
      aria-label={label}
      title={playing ? tr('Pausar (guarda la posición)', 'Pause (keeps the position)') : tr('Reproducir (Espacio)', 'Play (Space)')}
      onClick={() => (playing ? pausePlayback() : void play())}
    >
      {playing ? <IconPause size={18} fill="currentColor" /> : <IconPlay size={18} fill="currentColor" />}
    </button>
  );
}

function RecordControl() {
  const { phase, label, title, items } = useRecordControl();
  const active = phase === 'recording' || phase === 'countin';
  return (
    <div className="rec-split tb-rec" role="group" aria-label={tr('Grabar', 'Record')}>
      <button type="button" className="o-ib" aria-label={label} aria-pressed={active} title={title} disabled={phase === 'saving'} onClick={toggleRecordFromUi}>
        <span className="tb-rec__dot" />
      </button>
      <MenuButton className="tb-more" items={items} title={RECORD_OPTIONS.title} aria-label={RECORD_OPTIONS.label}>
        <IconDown size={12} />
      </MenuButton>
      <VoicePrepHost />
    </div>
  );
}

/** Tempo, swing, cuenta atrás, compás y tonalidad. */
function TempoControls() {
  const { project, setSwing, setTimeSigNum, setTimeSigDen, tapTempo } = useTempoActions();
  const countIn = useRecorderStore((s) => s.countInBars);
  const idle = useRecorderStore((s) => s.phase === 'idle');
  return (
    <>
      <Button title={tr('Pulsa al ritmo y el tempo sigue tus clics', 'Click in time and the tempo follows your clicks')} onClick={tapTempo}>
        {tr('Marcar tempo', 'Tap tempo')}
      </Button>
      <div className="tb-tempo__row">
        <span>Swing <small className="tb-tempo__alt">{formatPercent(project.swing)}</small></span>
        <Slider label="Swing" value={project.swing} min={0} max={1} factory={0} format={formatMpc} onChange={setSwing} paramRef={{ kind: 'transport', param: 'swing' }} />
      </div>
      <MpcPoints value={project.swing} onChange={setSwing} />
      <div className="tb-tempo__row">
        <span>{tr('Cuenta atrás', 'Count-in')}</span>
        <Segmented
          label={tr('Cuenta atrás', 'Count-in')}
          value={String(countIn)}
          options={[0, 1, 2].map((bars) => ({ value: String(bars), label: bars === 0 ? tr('No', 'Off') : String(bars), title: countInLabel(bars) }))}
          disabled={!idle}
          onChange={(bars) => setCountInBars(Number(bars))}
        />
      </div>
      <div className="tb-tempo__row">
        <span>{tr('Compás', 'Time signature')}</span>
        <span className="tb-tempo__sig">
          <NumberScrubber value={project.timeSig.num} min={1} max={16} label={tr('Pulsos por compás', 'Beats per bar')} onChange={setTimeSigNum} />
          <span aria-hidden="true">/</span>
          <NumberScrubber value={project.timeSig.den} min={4} max={8} step={4} dragStep={1} label={tr('Figura del pulso', 'Beat note value')} onChange={setTimeSigDen} />
        </span>
      </div>
      <div className="tb-tempo__row">
        <span>{tr('Tonalidad', 'Key')}</span>
        <KeySelector className="o-btn" />
      </div>
    </>
  );
}

const TEMPO_LABEL = tr('Tempo y compás', 'Tempo and time signature');

function Tempo() {
  const { project, setTempo } = useTempoActions();
  const swing = project.swing;
  return (
    <div className="tb-tempo-field">
      <NumberScrubber value={project.tempo} min={20} max={999} step={0.1} dragStep={1} decimals={1} suffix="BPM" label="Tempo" onChange={setTempo} />
      {swing > 0 && <span className="tb-swing" title={`Swing: ${formatMpc(swing)}`}>{formatPercent(swing)}</span>}
      <PopoverButton className="tb-more" label={TEMPO_LABEL} title={tr('Marcar tempo, swing, cuenta atrás, compás y tonalidad', 'Tap tempo, swing, count-in, time signature and key')} bodyClass="tb-tempo" body={() => <TempoControls />}>
        <IconDown size={12} />
      </PopoverButton>
    </div>
  );
}

/** Compás y tonalidad: lo que se cambia una vez por tema. */
function Signature() {
  const { num, den } = useProject().timeSig;
  return (
    <div className="tb-signature">
      <PopoverButton className="tb-text" label={tr(`Compás: ${num}/${den}`, `Time signature: ${num}/${den}`)} bodyClass="tb-tempo" body={() => <TempoControls />}>
        {num}/{den}
      </PopoverButton>
      <KeySelector className="tb-text tb-key" />
    </div>
  );
}

/** Cuánto lleva la toma. Cambia una vez por segundo. */
function TakeClock() {
  const [text, setText] = useState(() => formatTakeDuration(0, 1));
  useEffect(() => {
    const timer = setInterval(() => setText(formatTakeDuration(Math.floor(recordedSeconds()), 1)), 100);
    return () => clearInterval(timer);
  }, []);
  return <span className="tb-clock">{text} <small>{tr('toma', 'take')}</small></span>;
}

/** Lo que entra por el micro. */
function InputLevel() {
  const level = useInputMonitorStore((s) => Math.round((gainToPos(Math.min(1, s.peak)) / gainToPos(1)) * 100) / 100);
  return <span className="tb-input" title={tr('Nivel de entrada', 'Input level')}><i style={{ scale: `${level} 1` }} /></span>;
}

function TakeStatus() {
  const phase = useRecorderStore((s) => s.phase);
  const countdown = useRecorderStore((s) => s.countdown);
  if (phase === 'saving') return <span className="tb-saving" role="status">{tr('Guardando la toma…', 'Saving the take…')}</span>;
  return (
    <div className="tb-take">
      {phase === 'countin' ? <span key={countdown} className="tb-count">{countdown}</span> : <TakeClock />}
      <InputLevel />
    </div>
  );
}

function Capsule() {
  const playMode = useUiStore((s) => s.playMode);
  const metronome = useUiStore((s) => s.metronome);
  const phase = useRecorderStore((s) => s.phase);
  return (
    <div className="tb-capsule" role="group" aria-label={tr('Reproducción y grabación', 'Playback and recording')} data-phase={phase}>
      <Segmented
        label={tr('Qué suena', 'What plays')}
        value={playMode}
        options={[
          { value: 'pattern', label: tr('Patrón', 'Pattern'), title: tr('Suena el patrón del Channel Rack (L cambia)', 'Plays the Channel Rack pattern (L switches)') },
          { value: 'song', label: tr('Canción', 'Song'), title: tr('Suena la canción de la Playlist (L cambia)', 'Plays the Playlist song (L switches)') },
        ]}
        onChange={setPlayMode}
      />
      <hr />
      <IconButton label={tr('Detener', 'Stop')} onClick={stopPlayback}><IconStop fill="currentColor" /></IconButton>
      <PlayButton />
      <RecordControl />
      <hr />
      <PositionDisplay />
      <Tempo />
      {phase === 'idle' ? <Signature /> : <TakeStatus />}
      <hr />
      <IconButton label={tr('Metrónomo', 'Metronome')} on={metronome} onClick={toggleMetronome}><IconMetronome /></IconButton>
      <MonitorButton className="o-ib tb-mon" size={16} />
    </div>
  );
}

// ── Utilidades ───────────────────────────────────────────────────────────────

function Desks({ close }: { close: () => void }) {
  const items = organizeMenuItems().filter((item) => !item.separator);
  const run = (item: (typeof items)[number]) => () => {
    close();
    item.action?.();
  };
  return (
    <>
      <div className="tb-desks__grid" role="none">
        {LAYOUT_PRESETS.map((preset) => {
          const item = items.find((i) => i.label === preset.name)!;
          return (
            <button key={preset.id} type="button" role="menuitem" tabIndex={-1} className="tb-desk" title={preset.hint} onClick={run(item)}>
              <svg viewBox="0 0 72 48" aria-hidden="true">
                {deskPreview(preset).map((r, i) => <rect key={i} {...r} rx={2} />)}
              </svg>
              {preset.name}
            </button>
          );
        })}
      </div>
      {items.slice(LAYOUT_PRESETS.length + 1).map((item) =>
        item.heading ? (
          <div key={item.label} className="menu-heading">{item.label}</div>
        ) : (
          <button key={item.label} type="button" role="menuitem" tabIndex={-1} className="menu-item" onClick={run(item)}>{item.label}</button>
        ),
      )}
    </>
  );
}

function Utilities() {
  const browserOpen = useUiStore((s) => s.browserOpen);
  const claudePanelOpen = useUiStore((s) => s.claudePanelOpen);
  const compact = useUiStore((s) => s.compact);
  const guide = useRef<HTMLButtonElement>(null);
  const typed = useRef(NOT_TYPING);
  const window = (id: WindowId) => ({
    title: windowTooltip(id),
    onPointerEnter: () => void preloadWindow(id),
    onClick: () => useUiStore.getState().openWindow(id),
  });
  const searchTitle = tr('Buscar comandos, editores y acciones (Ctrl+K)', 'Search commands, editors and actions (Ctrl+K)');
  return (
    <div className="tb-utilities">
      <button type="button" className="tb-search" aria-label={tr('Buscar acciones', 'Search actions')} title={searchTitle} onClick={() => usePaletteStore.getState().openPalette()}>
        <IconSearch />
        <span>{tr('Buscar acciones', 'Search actions')}</span>
        <kbd>Ctrl K</kbd>
      </button>
      <IconButton
        label={PANEL_NAMES.browser.name}
        title={`${PANEL_NAMES.browser.name} · ${PANEL_NAMES.browser.purpose}`}
        on={browserOpen && !compact}
        onClick={() => useUiStore.setState({ browserOpen: !browserOpen || compact, compact: false })}
      ><IconBrowser /></IconButton>
      <IconButton
        label="Claude"
        title={`${PANEL_NAMES.claude.name} · ${PANEL_NAMES.claude.purpose}`}
        on={claudePanelOpen && !compact}
        onClick={() => useUiStore.setState({ claudePanelOpen: !claudePanelOpen || compact, compact: false })}
      ><IconClaude /></IconButton>
      <IconButton ref={guide} className="tb-guide" label={tr('Guía del estudio', 'Studio guide')} aria-haspopup="dialog" onClick={openStudioGuide}><IconHelp /></IconButton>
      <IconButton label={WINDOW_CATALOG.settings.name} {...window('settings')}><IconSettings /></IconButton>
      <IconButton className="tb-focus" label={PANEL_NAMES.focus.name} title={`${PANEL_NAMES.focus.name} · ${PANEL_NAMES.focus.purpose}`} on={compact} onClick={() => useUiStore.setState({ compact: !compact })}><IconFocus /></IconButton>
      <PopoverButton
        className="o-ib"
        label={tr('Organizar el escritorio', 'Arrange the workspace')}
        role="menu"
        bodyClass="tb-desks"
        body={(close) => <Desks close={close} />}
        onBodyKey={(e) => {
          const key = e.key === 'ArrowRight' ? 'ArrowDown' : e.key === 'ArrowLeft' ? 'ArrowUp' : e.key;
          roam({ key, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, shiftKey: e.shiftKey, preventDefault: () => e.preventDefault() }, [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')], typed);
        }}
      ><IconLayout /></PopoverButton>
      <Button look="tint" className="tb-export" icon={<IconExport />} aria-label={WINDOW_CATALOG.export.name} {...window('export')}>
        <span>{WINDOW_CATALOG.export.name}</span>
      </Button>
      <StudioGuideHost trigger={guide} />
    </div>
  );
}

export function TopBar({ trafficLights }: { trafficLights: boolean }) {
  return (
    <header className="topbar">
      <div className="tb-top" onDoubleClick={maximizeOnDoubleClick}>
        <div className="tb-top__side">
          {trafficLights && <WindowButtons trafficLights />}
          <MenuBar collapseBelow={BAR_BREAKPOINTS.menus} />
        </div>
        <ProjectLine />
        <div className="tb-top__side">
          <MasterLevel />
          <ClipWarning />
          <CpuDisplay />
          {!trafficLights && <WindowButtons />}
        </div>
      </div>
      <div className="tb-tools-row">
        <Editors />
        <Capsule />
        <Utilities />
      </div>
    </header>
  );
}
