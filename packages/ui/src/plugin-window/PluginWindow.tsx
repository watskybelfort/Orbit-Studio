/**
 * La ventana de un efecto (PLG-11): la misma para todos y para los plugins.
 *
 * Cabecera de 44 con el encendido, el nombre, dónde vive, el preajuste, A/B y la
 * mezcla; en medio, lo que ese efecto tenga que enseñar; al pie, sus perillas. Es
 * opaca porque puede haber doce. Por debajo de 560 px de ancho, A/B se va a «más» y la
 * mezcla es la última perilla: la cabecera nunca se parte en dos filas.
 *
 * Doble clic en la cabecera la deja en cabecera y perillas, o la devuelve.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { effectMixAt, formatPercent, freshEffectParams, isKnownEffect, paramLabel, slotParamRef, tr, type Command, type ParamSpec } from '@orbit/core';
import { RowMenu } from '../editors/fx-chain/FxChain';
import { appendIndex, paramCommand, patchSlotCommand, readChain, setSlotCommand, slotMergeKey } from '../editors/fx-chain/chain-address';
import { duplicateEffect, paste } from '../editors/fx-chain/fx-actions';
import { PresetPicker } from '../editors/fx-chain/PresetPicker';
import { ParamControl } from '../editors/channel/ParamControl';
import { INPUT_SECTION_LABEL } from '../editors/mixer/input-chain';
import { IconClose, IconMore } from '../icons';
import { IconButton, Segmented, Switch } from '../kit';
import { nextLayerId, pushLayer } from '../kit/overlay/host';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { store } from '../state/app';
import { useProject } from '../state/useProject';
import { useUiStore } from '../state/ui';
import { dragPosition, type Size } from '../widgets/floating-place';
import { Knob } from '../widgets/Knob';
import { MenuPortal } from '../widgets/MenuPortal';
import { copied, flipped, otherSide, setAb, settled, useAb, type Side } from './ab';
import { FxBody } from './bodies/FxBody';
import type { SlotControls } from './controls';
import { bandKeys, bandOn, eqBands } from './curves/eq-bands';
import { slotState, stateCommand } from './slot-state';
import { SlotMeter } from './SlotMeters';
import { fxLook, NARROW, REDUCES, ROOMY, UNMETERED, shownSpecs } from './specs';
import { useSlot, useSlotKind, type SlotKind, type SlotView } from './use-slot';
import { boxFx, closeFx, compactFx, fitSize, keepFx, raiseFx, shownBox, type FxWindow } from './window-store';

export function PluginWindow({ win, z, front, room }: { win: FxWindow; z: number; front: boolean; room: Size }) {
  const view = useSlot(win.id);
  return view && <Frame win={win} view={view} z={z} front={front} room={room} />;
}

/** Se agrupa sin mirar el reloj: ir y venir veinte veces es un solo paso. */
const ONE_STEP = { mergeWindowMs: Infinity };
/** Lo que tarda la curva en ir de un lado al otro (`plot.css`), con un margen. */
const MORPH_MS = 200;

function Frame({ win, view, z, front, room }: { win: FxWindow; view: SlotView; z: number; front: boolean; room: Size }) {
  const { slot, at, owner } = view;
  const kind = useSlotKind(slot);
  const root = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  const [bandId, setBand] = useState<string | null>(null);
  const [morph, setMorph] = useState(0);
  const [all, setAll] = useState(false);
  const ranges = useRef<Ranges>(new Map());
  const box = shownBox(win, room);
  const narrow = box.w < NARROW;
  const known = isKnownEffect(slot.kind) && !kind.missing;
  const now = slotState(slot, kind.specs);
  const ab = settled(useAb((s) => s.byId[win.id]), now);
  const side: Side = ab?.side ?? 'A';
  const comparable = known && kind.specs.length > 0;

  const move = useMove(win, box, room);
  const resize = useResize(win, box, room);
  useWindowLayer(root, win);
  useEffect(() => {
    if (!morph) return undefined;
    const done = setTimeout(() => setMorph(0), MORPH_MS);
    return () => clearTimeout(done);
  }, [morph]);

  const send = (command: Command | null, label: string, mergeKey?: string): void => {
    if (command) store.dispatch(command, { label, ...(mergeKey ? { mergeKey } : null) });
  };

  const flip = (): void => {
    const next = flipped(ab, now);
    setAb(win.id, next.ab);
    setMorph(Date.now());
    const label = `${kind.name}: ${next.ab.side}`;
    const command = stateCommand(at, slot, kind.specs, next.apply, label);
    if (command) store.dispatch(command, { label, mergeKey: `ab:${win.id}`, ...ONE_STEP });
  };

  const toggle = (): void =>
    send(
      patchSlotCommand(at, { enabled: !slot.enabled }),
      slot.enabled ? tr(`Apagar ${kind.name}`, `Turn off ${kind.name}`) : tr(`Encender ${kind.name}`, `Turn on ${kind.name}`),
    );

  const mix = (size: number, label?: string) => (
    <Knob
      value={slot.mix}
      min={0}
      max={1}
      defaultValue={effectMixAt(store.project, at, slot.kind)}
      size={size}
      label={label}
      showValue={label !== undefined}
      name={tr(`Mezcla de ${kind.name}`, `${kind.name} mix`)}
      format={formatPercent}
      onChange={(v) => send(patchSlotCommand(at, { mix: v }), tr(`Mezcla de ${kind.name}`, `${kind.name} mix`), slotMergeKey(at, 'mix'))}
    />
  );

  const controls: SlotControls = {
    specs: kind.specs,
    spec: (key) => ranged(ranges.current, kind.specs.find((s) => s.key === key), now.params[key]),
    get: (key) => now.params[key] ?? 0,
    set: (values, what, gesture) => {
      const commands = Object.entries(values)
        .filter(([key, value]) => now.params[key] !== value)
        .map(([key, value]) => paramCommand(at, key, value));
      const label = `${kind.name}: ${what}`;
      if (commands.length === 0) return;
      const command: Command = commands.length === 1 ? commands[0]! : { type: 'batch', label, commands };
      if (gesture) store.dispatch(command, { label, mergeKey: `${slot.id}:${gesture}`, ...ONE_STEP });
      else send(command, label, slotMergeKey(at, Object.keys(values).join('+')));
    },
    // Un plugin declara sus rangos fuera del registro: sin spec, la automatización y el LFO no sabrían entre qué
    // valores moverse. Y la entrada no se reproduce, se graba.
    ref: (key) => (slot.kind === 'plugin' ? undefined : (slotParamRef({ ...at, slot }, key) ?? undefined)),
  };

  const param = (key: string, size: number) => {
    const spec = controls.spec(key);
    return spec && (
      <ParamControl
        key={key}
        spec={spec}
        value={controls.get(key)}
        size={size}
        showValue
        onChange={(v) => controls.set({ [key]: v }, paramLabel(spec.label))}
        paramRef={controls.ref(key)}
      />
    );
  };

  const bands = slot.kind === 'eq' ? eqBands(kind.specs) : [];
  const band = bands.find((b) => b.id === bandId) ?? bands.find((b) => bandOn(b, now.params)) ?? bands.find((b) => b.id === 'mid');
  const { hero } = fxLook(slot.kind, kind.specs);
  // Lo que casi nunca se toca espera detrás de «Más»: a la vista, cuatro mandos como mucho.
  const extra = kind.specs.some((s) => s.more);
  const specs = shownSpecs(slot.kind, kind.specs, now.params, all);
  const footKeys = band ? bandKeys(band) : slot.kind === 'autotune' ? [] : specs.map((s) => s.key).filter((key) => key !== hero);
  const knobs = footKeys.filter((key) => !controls.spec(key)?.options);
  const mixBelow = narrow && known && slot.kind !== 'analyzer';
  const foot = knobs.length > 0 || mixBelow || extra;
  // La entrada no se reproduce, se graba: el motor no la mide.
  const metered = known && at.chain !== 'input' && !UNMETERED.has(slot.kind);
  const title = `${kind.name} · ${owner}`;

  return (
    <section
      ref={root}
      className={`iw popup fxw${front ? ' is-active' : ''}${slot.enabled ? '' : ' is-off'}${narrow ? ' is-narrow' : ''}`}
      style={{ left: box.x, top: box.y, width: box.w, height: win.compact ? undefined : box.h, zIndex: z }}
      data-morph={morph ? '' : undefined}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      onPointerDownCapture={() => raiseFx(win.id)}
      // Llegar con Tab también la trae. Recibir el foco a secas no: al cerrarse un menú vuelve aquí,
      // y taparía la ventana que ese menú acaba de abrir.
      onKeyUpCapture={(e) => e.key === 'Tab' && raiseFx(win.id)}
    >
      <header className="fxw-head" {...move} onDoubleClick={(e) => onEmpty(e, () => compactFx(win.id, !win.compact))}>
        <Switch
          checked={slot.enabled}
          onChange={toggle}
          label={kind.name}
          title={slot.enabled ? tr('Apagar', 'Turn off') : tr('Encender', 'Turn on')}
        />
        <span className="fxw-name" title={kind.name}>{kind.name}</span>
        <OwnerChip view={view} />
        {known && <PresetPicker slot={slot} name={kind.name} />}
        <span className="fxw-gap" />
        {comparable && !narrow && (
          <Segmented
            label={tr('Comparar dos ajustes', 'Compare two settings')}
            value={side}
            options={(['A', 'B'] as const).map((s) => ({ value: s, label: s, title: tr(`Oír los ajustes ${s}`, `Hear settings ${s}`) }))}
            onChange={(to) => to !== side && flip()}
          />
        )}
        {known && !narrow && slot.kind !== 'analyzer' && (
          <span className="fxw-mix">
            <span className="fxw-mix-text">{box.w >= ROOMY && tr('Mezcla', 'Mix')} <b>{formatPercent(slot.mix)}</b></span>
            {mix(28)}
          </span>
        )}
        <IconButton
          label={tr('Más', 'More')}
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 2, anchor: e.currentTarget });
          }}
        >
          <IconMore size={16} />
        </IconButton>
        <IconButton label={tr('Cerrar la ventana', 'Close the window')} title={tr('Cerrar (Esc). El efecto se queda.', 'Close (Esc). The effect stays.')} onClick={() => closeFx(win.id)}>
          <IconClose size={14} />
        </IconButton>
      </header>
      {!win.compact && (
        <div className="fxw-mid">
          {metered && <SlotMeter id={slot.id} which="in" />}
          <div className="fxw-body">
            <ErrorBoundary name={title}>
              <FxBody view={view} kind={kind} specs={specs} hero={hero} param={param} controls={controls} params={now.params} bands={bands} band={band} onBand={setBand} />
            </ErrorBoundary>
          </div>
          {metered && <SlotMeter id={slot.id} which="out" />}
          {metered && REDUCES.has(slot.kind) && <SlotMeter id={slot.id} which="gr" />}
        </div>
      )}
      {foot && (
        <footer className="fxw-foot">
          {knobs.map((key) => param(key, 44))}
          {mixBelow && mix(44, tr('Mezcla', 'Mix'))}
          {extra && (
            <button type="button" className="fxw-all" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? tr('Menos', 'Less') : tr('Más', 'More')}
            </button>
          )}
        </footer>
      )}
      {!win.compact && <div className="iw-resize" {...resize} />}
      {menu && (
        <MenuPortal x={menu.x} y={menu.y} anchor={menu.anchor} className="mixer-menu fxc-menu" onClose={() => setMenu(null)}>
          <WindowMenu
            view={view}
            kind={kind}
            onDone={() => setMenu(null)}
            onToggle={toggle}
            compare={comparable ? {
              side,
              flip: narrow ? flip : undefined,
              copy: () => setAb(win.id, copied(ab, now)),
            } : undefined}
          />
        </MenuPortal>
      )}
    </section>
  );
}

/** Dónde vive. Un clic lleva a su pista del Mixer o a su canal. */
function OwnerChip({ view: { at, owner } }: { view: SlotView }) {
  const text = at.chain === 'channel' ? owner : at.chain === 'input' ? `${INPUT_SECTION_LABEL} · ${owner}` : `${at.trackIndex} · ${owner}`;
  const go = (): void => {
    if (at.chain === 'channel') useUiStore.setState({ channelEditorId: at.channelId, pianoRollChannelId: at.channelId });
    else useUiStore.setState({ selectedMixerTrack: at.trackIndex });
    useUiStore.getState().openWindow(at.chain === 'channel' ? 'channelEditor' : 'mixer');
  };
  return (
    <button type="button" className="fxw-owner" title={tr(`Ir a «${owner}»`, `Go to “${owner}”`)} onClick={go}>
      {text}
    </button>
  );
}

interface Compare {
  side: Side;
  /** Solo si el A/B no cabe en la cabecera. */
  flip?: () => void;
  copy: () => void;
}

function WindowMenu({ view, kind, compare, onDone, onToggle }: { view: SlotView; kind: SlotKind; compare?: Compare; onDone: () => void; onToggle: () => void }) {
  const project = useProject();
  const { slot, at, owner } = view;
  const chain = readChain(project, at);
  const next = chain.slice(at.slotIndex + 1).find((s) => s !== null);
  const run = (action: () => void) => () => {
    onDone();
    action();
  };
  const reset = (): void => {
    // Como recién puesto: un limitador vuelve a nacer en «Suave».
    const params = {
      ...Object.fromEntries(kind.specs.map((s) => [s.key, s.default])),
      ...(isKnownEffect(slot.kind) ? freshEffectParams(slot.kind, at.chain) : null),
    };
    const label = tr(`Restablecer ${kind.name}`, `Reset ${kind.name}`);
    const command = stateCommand(at, slot, kind.specs, { params, mix: effectMixAt(project, at, slot.kind) }, label);
    if (command) store.dispatch(command, { label });
  };
  return (
    <>
      {compare?.flip && (
        <button className="menu-item" onClick={run(compare.flip)}>
          {tr(`Oír ${otherSide(compare.side)} (ahora suena ${compare.side})`, `Hear ${otherSide(compare.side)} (now playing ${compare.side})`)}
        </button>
      )}
      {compare && (
        <button className="menu-item" onClick={run(compare.copy)}>
          {tr(`Copiar ${compare.side} a ${otherSide(compare.side)}`, `Copy ${compare.side} to ${otherSide(compare.side)}`)}
        </button>
      )}
      {compare && (
        <button className="menu-item" onClick={run(reset)}>
          {tr('Restablecer', 'Reset')}
        </button>
      )}
      {compare && <div className="menu-sep" />}
      <RowMenu
        row={{ slot, at, name: kind.name }}
        full={appendIndex(chain) === null}
        onDone={onDone}
        onToggle={onToggle}
        onDuplicate={() => duplicateEffect(slot.id, at, kind.name)}
        onPaste={() => paste(at, { before: next?.id ?? null })}
        onRemove={() =>
          store.dispatch(setSlotCommand(at, null), { label: tr(`Quitar ${kind.name} de «${owner}»`, `Remove ${kind.name} from “${owner}”`) })
        }
      />
    </>
  );
}

// ── Foco, Esc y gestos ───────────────────────────────────────────────────────

/** Coge el foco al abrirse; Esc cierra la que lo tiene, y al irse vuelve a su fila si se vino con el teclado. */
function useWindowLayer(root: React.RefObject<HTMLElement | null>, win: FxWindow): void {
  const latest = useRef(win);
  latest.current = win;
  const { id, home } = win;
  useLayoutEffect(() => {
    const el = root.current!;
    const remove = pushLayer({
      id: nextLayerId(), kind: 'panel', parent: null, escape: 'inside', outside: false, el,
      anchor: null, trigger: null, back: null, close: () => closeFx(id),
    });
    el.focus({ preventScroll: true });
    return () => {
      remove();
      if (!latest.current.byKeyboard || !el.contains(home.activeElement)) return;
      home.querySelector<HTMLElement>(`[data-stop="${CSS.escape(id)}"] .fxc-name`)?.focus({ preventScroll: true });
    };
  }, [root, id, home]);
}

/** Solo sobre lo que no es un control. */
function onEmpty(e: ReactMouseEvent, action: () => void): void {
  if (!(e.target as Element).closest('button,[role=slider],[role=radiogroup],select,input')) action();
}

type Start = { x: number; y: number; box: ReturnType<typeof shownBox> };

function useGrip(win: FxWindow, box: Start['box'], next: (start: Start, dx: number, dy: number) => FxWindow['box']) {
  const start = useRef<Start | null>(null);
  const end = useCallback(() => {
    if (start.current) keepFx(win.id);
    start.current = null;
  }, [win.id]);
  return {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      onEmpty(e, () => {
        start.current = { x: e.clientX, y: e.clientY, box };
        e.currentTarget.setPointerCapture(e.pointerId);
      });
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (s) boxFx(win.id, next(s, e.clientX - s.x, e.clientY - s.y));
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
  };
}

function useMove(win: FxWindow, box: Start['box'], room: Size) {
  return useGrip(win, box, (s, dx, dy) => ({
    ...win.box,
    ...dragPosition({ x: s.box.x + dx, y: s.box.y + dy }, s.box, room, 44, s.box.w),
  }));
}

function useResize(win: FxWindow, box: Start['box'], room: Size) {
  return useGrip(win, box, (s, dx, dy) => ({
    x: s.box.x,
    y: s.box.y,
    ...fitSize({ w: Math.min(s.box.w + dx, room.w - s.box.x - 4), h: Math.min(s.box.h + dy, room.h - s.box.y - 4) }, room),
  }));
}

export type RenderParam = (key: string, size: number) => ReactNode;

type Ranges = Map<string, readonly [number, number]>;

/**
 * El recorrido de un parámetro, abierto hasta donde llegue lo guardado: el compositor y
 * algún proyecto dejan valores fuera, y tocar la perilla los llevaba de golpe al tope.
 * Mientras la ventana sigue abierta no se vuelve a cerrar, o encogería al arrastrar.
 */
function ranged(ranges: Ranges, spec: ParamSpec | undefined, value: number | undefined): ParamSpec | undefined {
  if (!spec || spec.options || value === undefined) return spec;
  const [min, max] = ranges.get(spec.key) ?? [spec.min, spec.max];
  if (value < min || value > max) ranges.set(spec.key, [Math.min(min, value), Math.max(max, value)]);
  const wide = ranges.get(spec.key);
  return wide ? { ...spec, min: wide[0], max: wide[1] } : spec;
}
