/**
 * La lista de una cadena de efectos: la misma para los inserts y la entrada de
 * una pista del Mixer y para los efectos propios de un canal.
 *
 * Solo se pintan los efectos que hay, a 32 px por fila: encendido, nombre, dato
 * vivo (`fx-live.ts`) y flecha. La mezcla y «más» salen en la fila que se toca o
 * tiene el foco, entre el nombre y el dato, y no lo mueven. En el modelo siguen
 * siendo huecos numerados; aquí los vacíos solo dejan de ocupar pantalla.
 *
 * Con el teclado: ↑ ↓ recorren, Intro abre, Espacio enciende o apaga y Supr
 * quita (`fx-keys.ts`).
 *
 * Lo que está abierto se recuerda por el `id` del efecto y no por su hueco: si
 * alguien lo mueve o lo quita desde otro sitio, no se queda abierto el vecino.
 */

import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { EFFECT_LABELS, effectMixAt, formatPercent, isKnownEffect, tr, type EffectSlot, type Id } from '@orbit/core';
import { store } from '../../state/app';
import { usePluginsStore } from '../../state/plugins';
import { useProject } from '../../state/useProject';
import { IconChevron, IconMore, IconPlus } from '../../icons';
import { FloatingPanel } from '../../widgets/FloatingPanel';
import { Knob } from '../../widgets/Knob';
import { MenuPortal } from '../../widgets/MenuPortal';
import { AutotunePanel } from '../autotune';
import { EffectMenu } from '../mixer/EffectMenu';
import { INPUT_SECTION_LABEL, moveSlotLabel, slotMenuEntries } from '../mixer/input-chain';
import { slotLabel } from '../mixer/mixer-format';
import {
  appendIndex,
  chainKey,
  chainSize,
  gapBefore,
  patchSlotCommand,
  readChain,
  setSlotCommand,
  slotMergeKey,
  type ChainAddress,
  type SlotAddress,
} from './chain-address';
import { chainOwner } from './chain-owner';
import { FxEditor } from './FxEditor';
import { rowAfter, rowKeyAction } from './fx-keys';
import { slotLive } from './fx-live';
import { newEffectSlot, newPluginSlot } from './new-slot';
import { revealDelta } from './reveal';
import './fx-chain.css';

interface Row {
  slot: EffectSlot;
  at: SlotAddress;
  name: string;
}

/** De dónde sale un menú o un panel, y en qué ventana (la dice el ancla). */
interface Spot {
  x: number;
  y: number;
  anchor: Element;
  /**
   * Parada de la lista a la que vuelve el foco al cerrar. Solo si se abrió con
   * el teclado: con el ratón se queda suelto, y así Espacio sigue siendo
   * reproducir y no apaga el efecto que quedó debajo.
   */
  stop: number | null;
}

export function FxChain({ at }: { at: ChainAddress }) {
  // Otra pista u otro canal es otra lista: no hereda lo que estaba abierto.
  return <Chain key={chainKey(at)} at={at} />;
}

function Chain({ at }: { at: ChainAddress }) {
  const project = useProject();
  const plugins = usePluginsStore((s) => s.plugins);
  /** Efecto con las perillas desplegadas. */
  const [openId, setOpenId] = useState<Id | null>(null);
  /** Efecto con el panel del Autotune abierto: pide ~520 px, así que flota. */
  const [tune, setTune] = useState<(Spot & { id: Id }) | null>(null);
  /** Efecto con el menú de «más» abierto. */
  const [menu, setMenu] = useState<(Spot & { id: Id }) | null>(null);
  /** Menú de añadir, y el hueco en el que entra lo que se elija. */
  const [picker, setPicker] = useState<(Spot & { slotIndex: number }) | null>(null);
  /** Fila por la que entra el tabulador: solo una, y dentro mandan las flechas. */
  const [cursor, setCursor] = useState(0);
  const root = useRef<HTMLElement>(null);
  const openItem = useRef<HTMLDivElement>(null);
  /** Adónde va el foco cuando la lista se repinte: una parada, o un efecto recién llegado. */
  const focusNext = useRef<number | Id | null>(null);

  const slots = readChain(project, at);
  const owner = chainOwner(project, at);
  const free = appendIndex(slots);
  const rows = slots.flatMap<Row>((slot, slotIndex) =>
    slot ? [{ slot, at: { ...at, slotIndex }, name: slotLabel(slot, plugins) }] : [],
  );
  const rowOf = (id: string | undefined): Row | undefined => rows.find((r) => r.slot.id === id);

  // Al desplegar un efecto, a la vista entero (o al menos desde su fila): la
  // columna del Mixer es corta y las perillas quedaban por debajo del borde.
  useLayoutEffect(() => {
    if (openId && openItem.current) reveal(openItem.current);
  }, [openId]);

  useLayoutEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    const stops = focusStops(root.current);
    const stop = typeof next === 'number' ? stops[Math.min(next, stops.length - 1)] : stops.find((s) => s.dataset.stop === next);
    if (!stop) return;
    focusNext.current = null;
    focusStop(stop);
  });

  const toggle = ({ slot, at: where, name }: Row): void => {
    store.dispatch(patchSlotCommand(where, { enabled: !slot.enabled }), {
      label: slot.enabled ? tr(`Apagar ${name}`, `Turn off ${name}`) : tr(`Encender ${name}`, `Turn on ${name}`),
    });
  };

  const remove = (row: Row, stop: number | null): void => {
    focusNext.current = stop;
    store.dispatch(setSlotCommand(row.at, null), {
      label: tr(`Quitar ${row.name} de «${owner.name}»`, `Remove ${row.name} from “${owner.name}”`),
    });
  };

  const add = (spot: Spot & { slotIndex: number }, slot: EffectSlot, name: string): void => {
    store.dispatch(setSlotCommand({ ...at, slotIndex: spot.slotIndex }, slot), {
      label:
        at.chain === 'input'
          ? tr(`Efecto de entrada ${name} en «${owner.name}»`, `Input effect ${name} on “${owner.name}”`)
          : tr(`Insertar ${name} en «${owner.name}»`, `Insert ${name} on “${owner.name}”`),
    });
    // El Autotune se abre con su nombre, en su panel; el resto enseña sus
    // perillas al entrar.
    setOpenId(slot.kind === 'autotune' ? null : slot.id);
    if (spot.stop !== null) focusNext.current = slot.id;
    setPicker(null);
  };

  const open = ({ slot }: Row, e: ReactMouseEvent<HTMLElement>): void => {
    if (slot.kind !== 'autotune') {
      setOpenId(openId === slot.id ? null : slot.id);
      return;
    }
    // En el Mixer la fila está pegada al borde derecho: el panel sale a su
    // izquierda. En el Editor de canal hay sitio debajo.
    const r = e.currentTarget.getBoundingClientRect();
    const place = at.chain === 'channel' ? { x: r.left, y: r.bottom + 2 } : { x: r.left - 320, y: r.top };
    setTune({ ...place, id: slot.id, anchor: e.currentTarget, stop: keyboardStop(root.current) });
    setOpenId(null);
  };

  /** Un menú, justo debajo del botón que lo abre. */
  const below = (e: ReactMouseEvent<HTMLElement>): Spot => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.left, y: r.bottom + 2, anchor: e.currentTarget, stop: keyboardStop(root.current) };
  };

  /** Cerrar sin elegir nada: el foco, a donde estaba. */
  const dismiss = (spot: Spot, close: () => void) => () => {
    focusNext.current = spot.stop;
    close();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    const el = e.target as HTMLElement;
    const stops = focusStops(root.current);
    const i = stops.findIndex((s) => s.contains(el));
    // Las perillas y los desplegables tienen sus propias teclas.
    if (i < 0 || el.tagName !== 'BUTTON') return;
    const action = rowKeyAction(e);
    if (!action) return;
    const row = rowOf(stops[i]?.dataset.stop);
    if (action === 'remove' && !row) return;
    // Espacio sobre el nombre enciende o apaga; en los demás botones, los pulsa.
    if (action === 'toggle' && !(row && el.classList.contains('fxc-name'))) return;
    // Ni Reproducir (Espacio) ni borrar notas (Supr) en el editor de debajo.
    e.preventDefault();
    e.stopPropagation();
    if (action === 'toggle') {
      if (row && !e.repeat) toggle(row);
    } else if (action === 'remove') {
      if (row && !e.repeat) remove(row, i);
    } else {
      focusStop(stops[rowAfter(action, i, stops.length)]);
    }
  };

  const pickLast = (e: ReactMouseEvent<HTMLElement>): void => {
    if (free !== null) setPicker({ ...below(e), slotIndex: free });
  };
  const fullText = tr(`No caben más: ${chainSize(at.chain)} efectos`, `No room left: ${chainSize(at.chain)} effects`);
  const current = Math.min(cursor, Math.max(0, rows.length - 1));
  const tuned = rowOf(tune?.id);
  const menuRow = rowOf(menu?.id);

  return (
    <section
      ref={root}
      className={`fxc ${at.chain}`}
      aria-label={at.chain === 'input' ? INPUT_SECTION_LABEL : tr('Efectos', 'Effects')}
      onKeyDown={onKeyDown}
    >
      {at.chain === 'input' && (
        <header
          className="fxc-head input"
          title={tr(
            'Efectos de entrada: se aplican a la voz ANTES de grabarla. Te oyes con ellos al cantar y la toma se graba así (la voz cruda se guarda aparte).',
            'Input effects: applied to the vocal BEFORE recording it. You hear yourself through them while singing and the take is recorded that way (the raw vocal is kept separately).',
          )}
        >
          <span className="fxc-title">{INPUT_SECTION_LABEL}</span>
          <span className="fxc-hint">{tr('se graba', 'recorded')}</span>
          <button
            type="button"
            className="fxc-head-add"
            data-stop=""
            disabled={free === null}
            title={free === null ? fullText : tr('Añadir un efecto de entrada (se graba con él)', 'Add an input effect (recorded with it)')}
            aria-label={tr('Añadir un efecto de entrada', 'Add an input effect')}
            onClick={pickLast}
          >
            <IconPlus size={14} />
          </button>
        </header>
      )}
      {at.chain === 'insert' && (
        <header className="fxc-head" title={tr('Cadena de inserción: los efectos van antes del fader', 'Insert chain: the effects come before the fader')}>
          <span className="fxc-title">{tr('Efectos', 'Effects')}</span>
        </header>
      )}
      {(rows.length > 0 || at.chain !== 'input') && (
        <div className="fxc-list">
          {rows.map((row, i) => {
            const { slot, name } = row;
            const opened = slot.id === openId || slot.id === tune?.id;
            // De una versión más nueva: ni perillas ni mezcla, que aquí no harían nada.
            const known = isKnownEffect(slot.kind);
            const tab = i === current ? 0 : -1;
            const more = (e: ReactMouseEvent<HTMLElement>): void => {
              e.preventDefault();
              const spot = below(e);
              setMenu({ ...spot, ...(e.type === 'contextmenu' && spot.stop === null ? { x: e.clientX, y: e.clientY } : null), id: slot.id });
            };
            return (
              <div
                key={slot.id}
                className={`fxc-item${opened ? ' open' : ''}${slot.enabled ? '' : ' off'}${slot.id === menu?.id ? ' held' : ''}`}
                ref={slot.id === openId ? openItem : undefined}
                onFocus={() => setCursor(i)}
              >
                <div className="fxc-row" data-stop={slot.id} onContextMenu={more}>
                  <button
                    type="button"
                    className="fxc-led"
                    role="switch"
                    aria-checked={slot.enabled}
                    aria-label={name}
                    title={slot.enabled ? tr('Apagar (Espacio)', 'Turn off (Space)') : tr('Encender (Espacio)', 'Turn on (Space)')}
                    tabIndex={tab}
                    onClick={() => toggle(row)}
                  >
                    <span className="fxc-dot" />
                  </button>
                  <button
                    type="button"
                    className="fxc-name"
                    aria-expanded={opened}
                    title={
                      slot.kind === 'autotune'
                        ? tr('Abrir el panel del Autotune (Intro)', 'Open the Autotune panel (Enter)')
                        : known
                          ? tr('Ver sus perillas (Intro)', 'See its knobs (Enter)')
                          : tr('Ver qué pasa con él (Intro)', 'See what happens to it (Enter)')
                    }
                    tabIndex={tab}
                    onClick={(e) => open(row, e)}
                  >
                    {name}
                  </button>
                  <span className="fxc-tools">
                    {known && (
                      <Knob
                        value={slot.mix}
                        min={0}
                        max={1}
                        defaultValue={effectMixAt(project, row.at, slot.kind)}
                        size={28}
                        name={tr(`Mezcla de ${name}`, `${name} mix`)}
                        format={formatPercent}
                        onChange={(mix) =>
                          store.dispatch(patchSlotCommand(row.at, { mix }), {
                            mergeKey: slotMergeKey(row.at, 'mix'),
                            label: tr(`Mezcla de ${name}`, `${name} mix`),
                          })
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="fxc-more"
                      title={tr('Más', 'More')}
                      aria-label={tr(`Más opciones de ${name}`, `More options for ${name}`)}
                      aria-haspopup="menu"
                      tabIndex={tab}
                      onClick={more}
                    >
                      <IconMore size={16} />
                    </button>
                  </span>
                  {/* El dato y la flecha abren igual que el nombre: son la otra
                      mitad del mismo blanco. Fuera del tabulador y del lector. */}
                  <button
                    type="button"
                    className="fxc-live"
                    tabIndex={-1}
                    aria-hidden="true"
                    title={known ? tr(`Mezcla ${formatPercent(slot.mix)}`, `Mix ${formatPercent(slot.mix)}`) : undefined}
                    onClick={(e) => open(row, e)}
                  >
                    <span className="fxc-value">{slotLive(slot)}</span>
                    <IconChevron size={14} />
                  </button>
                </div>
                {slot.id === openId && slot.kind !== 'autotune' && <FxEditor at={row.at} slot={slot} />}
              </div>
            );
          })}
          {at.chain !== 'input' && (
            <button
              type="button"
              className="fxc-add"
              data-stop=""
              disabled={free === null}
              title={free === null ? fullText : tr('Buscar un efecto y ponerlo al final', 'Search for an effect and put it at the end')}
              onClick={pickLast}
            >
              <IconPlus size={14} />
              {tr('Añadir efecto', 'Add effect')}
            </button>
          )}
        </div>
      )}
      {picker && (
        <MenuPortal x={picker.x} y={picker.y} anchor={picker.anchor} className="fx-pick-menu" onClose={dismiss(picker, () => setPicker(null))}>
          <EffectMenu
            voice={owner.voice}
            // La entrada no lleva plugins de usuario: corren en el hilo de audio
            // de la reproducción, no en el de la captura. Y un plugin que solo
            // es instrumento no hace nada en una cadena.
            plugins={at.chain === 'input' ? [] : plugins.filter((p) => p.effect)}
            onInsert={(kind) => add(picker, newEffectSlot(kind, store.project, at), EFFECT_LABELS[kind])}
            onInsertPlugin={(p) => add(picker, newPluginSlot(p), p.name)}
            footer={
              <div className="fx-pick-footer">
                <button
                  className="menu-item"
                  onClick={() => {
                    // El ?. doble cubre la web (sin puente) y preloads viejos sin `plugins`.
                    void window.orbit?.plugins?.openFolder();
                    dismiss(picker, () => setPicker(null))();
                  }}
                >
                  {tr('Abrir carpeta de plugins…', 'Open plugins folder…')}
                </button>
              </div>
            }
          />
        </MenuPortal>
      )}
      {menu && menuRow && (
        <MenuPortal x={menu.x} y={menu.y} anchor={menu.anchor} className="mixer-menu fxc-menu" onClose={dismiss(menu, () => setMenu(null))}>
          <RowMenu
            row={menuRow}
            slots={slots}
            onDone={dismiss(menu, () => setMenu(null))}
            onToggle={() => toggle(menuRow)}
            onAddBefore={(slotIndex) => setPicker({ x: menu.x, y: menu.y, anchor: menu.anchor, stop: menu.stop, slotIndex })}
            onRemove={() => remove(menuRow, menu.stop)}
          />
        </MenuPortal>
      )}
      {tune && tuned && (
        <FloatingPanel
          x={tune.x}
          y={tune.y}
          anchor={tune.anchor}
          memoryKey="autotune"
          title={tuned.at.chain === 'channel' ? `Orbit Autotune · ${owner.name}` : `Orbit Autotune · ${tuned.at.trackIndex} · ${owner.name}`}
          onClose={dismiss(tune, () => setTune(null))}
        >
          <AutotunePanel {...tuned.at} />
        </FloatingPanel>
      )}
    </section>
  );
}

/** El menú de una fila: lo que no se hace todos los días, y quitar, lejos de la mezcla. */
function RowMenu({
  row,
  slots,
  onDone,
  onToggle,
  onAddBefore,
  onRemove,
}: {
  row: Row;
  slots: readonly (EffectSlot | null)[];
  onDone: () => void;
  onToggle: () => void;
  onAddBefore: (slotIndex: number) => void;
  onRemove: () => void;
}) {
  const project = useProject();
  const { slot, at } = row;
  const gap = gapBefore(slots, at.slotIndex);
  const track = at.chain === 'channel' ? undefined : project.mixer[at.trackIndex];
  const moves = at.chain === 'channel' || !track ? [] : slotMenuEntries(track, at);
  const run = (action: () => void) => () => {
    onDone();
    action();
  };
  return (
    <>
      <button className="menu-item" onClick={run(onToggle)}>
        {slot.enabled ? tr('Apagar', 'Turn off') : tr('Encender', 'Turn on')}
      </button>
      {gap !== null && (
        <button
          className="menu-item"
          title={tr('Queda un hueco libre justo delante de este efecto', 'There is a free slot right before this effect')}
          onClick={run(() => onAddBefore(gap))}
        >
          {tr('Añadir uno delante…', 'Add one before…')}
        </button>
      )}
      {moves.map((entry) => (
        <button
          key={entry.label}
          className="menu-item"
          title={entry.title}
          disabled={entry.disabled}
          onClick={run(() => {
            if (entry.command) store.dispatch(entry.command, { label: moveSlotLabel(at.chain === 'input' ? 'input' : 'insert') });
          })}
        >
          {entry.label}
        </button>
      ))}
      <div className="menu-sep" />
      <button className="menu-item" onClick={run(onRemove)}>
        {tr('Quitar efecto', 'Remove effect')}
      </button>
    </>
  );
}

// ── El foco y el desplazamiento ──────────────────────────────────────────────

/** Las paradas de las flechas, de arriba abajo: las filas y el botón de añadir. */
function focusStops(root: HTMLElement | null): HTMLElement[] {
  return root ? [...root.querySelectorAll<HTMLElement>('[data-stop]:not(:disabled)')] : [];
}

/** La parada que tiene el foco del TECLADO (el que se ve), o null si se va con el ratón. */
function keyboardStop(root: HTMLElement | null): number | null {
  const el = root?.ownerDocument.activeElement;
  if (!el?.matches(':focus-visible')) return null;
  const i = focusStops(root).findIndex((s) => s.contains(el));
  return i < 0 ? null : i;
}

function focusStop(stop: HTMLElement | undefined): void {
  if (!stop) return;
  // Sin el desplazamiento del navegador: mueve también lo que lleva overflow
  // hidden, y con la ventana medio fuera arrastraría el escritorio.
  (stop.querySelector<HTMLElement>('.fxc-name') ?? stop).focus({ preventScroll: true });
  reveal(stop);
}

/** Trae un elemento a la vista moviendo solo la columna que lo contiene. */
function reveal(item: HTMLElement): void {
  const view = item.ownerDocument.defaultView;
  let column = item.parentElement;
  while (column && view && !/auto|scroll/.test(view.getComputedStyle(column).overflowY)) column = column.parentElement;
  if (column) column.scrollTop += revealDelta(item.getBoundingClientRect(), column.getBoundingClientRect());
}
