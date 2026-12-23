/**
 * La lista de una cadena de efectos: la misma para los inserts y la entrada de
 * una pista del Mixer y para los efectos propios de un canal.
 *
 * Solo se pintan los efectos que hay, a 32 px por fila: encendido, nombre, dato
 * vivo (`fx-live.ts`) y flecha. La mezcla y «más» salen en la fila que se toca o
 * tiene el foco, entre el nombre y el dato, y no lo mueven. En el modelo siguen
 * siendo huecos numerados; aquí los vacíos solo dejan de ocupar pantalla.
 *
 * Con el teclado: ↑ ↓ recorren, Intro abre, Espacio enciende o apaga, Supr quita,
 * Alt+↑ ↓ lo cambia de sitio y Ctrl+C, X, V y D copian, cortan, pegan y duplican
 * (`fx-keys.ts`). Con el ratón, la fila se arrastra a otro sitio, a otra lista o a una
 * tira del Mixer (`fx-drag.ts`).
 *
 * Lo que está abierto se recuerda por el `id` del efecto y no por su hueco: si
 * alguien lo mueve o lo quita desde otro sitio, no se queda abierto el vecino.
 */

import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { EFFECT_LABELS, effectMixAt, formatPercent, isKnownEffect, tr, type ChainRef, type EffectSlot, type Id } from '@orbit/core';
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
  patchSlotCommand,
  readChain,
  setSlotCommand,
  slotMergeKey,
  type SlotAddress,
} from './chain-address';
import { chainOwner } from './chain-owner';
import { FxEditor } from './FxEditor';
import {
  clearChain,
  duplicateEffect,
  enableChain,
  insertBefore,
  moveEffect,
  paste,
  pasteValues,
  replaceEffect,
} from './fx-actions';
import { copyToClipboard, cutId, useFxClipboard, valuesFor } from './fx-clipboard';
import { CHAIN_ATTR, dropOn, pressRow, useFxDrag } from './fx-drag';
import { FxDragGhost } from './FxDragGhost';
import { beforeAfterMove, rowAfter, rowKeyAction } from './fx-keys';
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

export function FxChain({ at }: { at: ChainRef }) {
  // Otra pista u otro canal es otra lista: no hereda lo que estaba abierto.
  return <Chain key={chainKey(at)} at={at} />;
}

function Chain({ at }: { at: ChainRef }) {
  const project = useProject();
  const plugins = usePluginsStore((s) => s.plugins);
  /** Efecto con las perillas desplegadas. */
  const [openId, setOpenId] = useState<Id | null>(null);
  /** Efecto con el panel del Autotune abierto: pide ~520 px, así que flota. */
  const [tune, setTune] = useState<(Spot & { id: Id }) | null>(null);
  /** Efecto con el menú de «más» abierto. */
  const [menu, setMenu] = useState<(Spot & { id: Id }) | null>(null);
  /** El menú de la lista entera. */
  const [listMenu, setListMenu] = useState<Spot | null>(null);
  /** Menú de añadir, y dónde entra lo que se elija: al final, delante de uno o en su lugar. */
  const [picker, setPicker] = useState<(Spot & { before?: Id; instead?: Row }) | null>(null);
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
  const ids = rows.map((r) => r.slot.id);
  const clip = useFxClipboard((s) => s.clip);
  const cut = cutId(project, clip);
  /** Delante de qué fila caería lo que se está arrastrando, si cae en esta lista. */
  const drop = useFxDrag(dropOn(at));
  const dragged = useFxDrag((s) => s.drag?.id ?? null);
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

  const append = (slot: EffectSlot, name: string): Id | null => {
    if (free === null) return null;
    store.dispatch(setSlotCommand({ ...at, slotIndex: free }, slot), {
      label:
        at.chain === 'input'
          ? tr(`Efecto de entrada ${name} en «${owner.name}»`, `Input effect ${name} on “${owner.name}”`)
          : tr(`Insertar ${name} en «${owner.name}»`, `Insert ${name} on “${owner.name}”`),
    });
    return slot.id;
  };

  const add = ({ before, instead, stop }: Spot & { before?: Id; instead?: Row }, slot: EffectSlot, name: string): void => {
    const id = instead
      ? replaceEffect(instead.slot.id, slot, instead.name, name)
      : before
        ? insertBefore(at, slot, before, name)
        : append(slot, name);
    setPicker(null);
    if (!id) return;
    // El Autotune se abre con su nombre, en su panel; el resto enseña sus
    // perillas al entrar.
    setOpenId(slot.kind === 'autotune' ? null : id);
    if (stop !== null) focusNext.current = id;
  };

  /** El foco, al efecto que acaba de llegar o de moverse: con el teclado se sigue desde ahí. */
  const land = (id: Id | null, stop: number | null): void => {
    if (id && stop !== null) focusNext.current = id;
  };
  const after = (id: Id): Id | null => ids[ids.indexOf(id) + 1] ?? null;
  const nudge = (row: Row, step: 'moveUp' | 'moveDown', stop: number | null): void => {
    const before = beforeAfterMove(ids, row.slot.id, step);
    if (before !== undefined) land(moveEffect(row.slot.id, at, before, row.name), stop);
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
    const go = rowAfter(action, i, stops.length);
    if (go !== null) focusStop(stops[go]);
    else if (action === 'moveUp' || action === 'moveDown') {
      if (row) nudge(row, action, i);
    } else if (e.repeat) return;
    // Sobre «Añadir efecto» no hay fila: se pega al final.
    else if (action === 'paste') land(paste(at, { before: row ? after(row.slot.id) : null }), i);
    else if (!row) return;
    else if (action === 'toggle') toggle(row);
    else if (action === 'remove') remove(row, i);
    else if (action === 'duplicate') land(duplicateEffect(row.slot.id, at, row.name), i);
    else copyToClipboard(project, [row.slot.id], row.name, action === 'cut');
  };

  const pickLast = (e: ReactMouseEvent<HTMLElement>): void => {
    if (free !== null) setPicker(below(e));
  };
  /** Con el botón derecho, donde se pulsa; con «más», debajo de él. */
  const listMore = (e: ReactMouseEvent<HTMLElement>): void => {
    e.preventDefault();
    if (rows.length === 0 && !clip) return;
    const spot = below(e);
    setListMenu({ ...spot, ...(e.type === 'contextmenu' && spot.stop === null ? { x: e.clientX, y: e.clientY } : null) });
  };
  const listMoreButton = (rows.length > 0 || clip) && (
    <button
      type="button"
      className="fxc-head-more"
      title={tr('Pegar, copiar o apagar todos', 'Paste, copy or turn all off')}
      aria-label={tr('Más opciones de la lista', 'More options for the list')}
      aria-haspopup="menu"
      onClick={listMore}
    >
      <IconMore size={16} />
    </button>
  );
  const fullText = tr(`No caben más: ${chainSize(at.chain)} efectos`, `No room left: ${chainSize(at.chain)} effects`);
  const current = Math.min(cursor, Math.max(0, rows.length - 1));
  const tuned = rowOf(tune?.id);
  const menuRow = rowOf(menu?.id);
  /** De quién es lo que está abierto: su fila no esconde los botones de los que cuelga. */
  const held = menu?.id ?? picker?.before ?? picker?.instead?.slot.id;

  return (
    <section
      ref={root}
      className={`fxc ${at.chain}${drop === 'end' && rows.length === 0 ? ' drop' : ''}`}
      {...{ [CHAIN_ATTR]: chainKey(at) }}
      aria-label={at.chain === 'input' ? INPUT_SECTION_LABEL : tr('Efectos', 'Effects')}
      onKeyDown={onKeyDown}
    >
      {at.chain === 'input' && (
        <header
          className="fxc-head input"
          onContextMenu={listMore}
          title={tr(
            'Efectos de entrada: se aplican a la voz ANTES de grabarla. Te oyes con ellos al cantar y la toma se graba así (la voz cruda se guarda aparte).',
            'Input effects: applied to the vocal BEFORE recording it. You hear yourself through them while singing and the take is recorded that way (the raw vocal is kept separately).',
          )}
        >
          <span className="fxc-title">{INPUT_SECTION_LABEL}</span>
          <span className="fxc-hint">{tr('se graba', 'recorded')}</span>
          {listMoreButton}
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
      {at.chain !== 'input' && (
        <header
          className="fxc-head"
          title={
            at.chain === 'insert'
              ? tr('Cadena de inserción: los efectos van antes del fader', 'Insert chain: the effects come before the fader')
              : undefined
          }
          onContextMenu={listMore}
        >
          <span className="fxc-title">{tr('Efectos', 'Effects')}</span>
          {listMoreButton}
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
                data-fx={slot.id}
                className={`fxc-item${opened ? ' open' : ''}${slot.enabled ? '' : ' off'}${slot.id === held ? ' held' : ''}${slot.id === cut || slot.id === dragged ? ' away' : ''}${drop === slot.id ? ' drop-before' : ''}${drop === 'end' && i === rows.length - 1 ? ' drop-after' : ''}`}
                ref={slot.id === openId ? openItem : undefined}
                onFocus={() => setCursor(i)}
              >
                <div
                  className="fxc-row"
                  data-stop={slot.id}
                  onContextMenu={more}
                  onPointerDown={(e) => {
                    // La perilla de mezcla se arrastra ella.
                    if (!(e.target as Element).closest('.fxc-tools')) pressRow(e.nativeEvent, e.currentTarget, { id: slot.id, name });
                  }}
                >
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
              onContextMenu={listMore}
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
            full={free === null}
            onDone={dismiss(menu, () => setMenu(null))}
            onToggle={() => toggle(menuRow)}
            onPick={(where) => setPicker({ x: menu.x, y: menu.y, anchor: menu.anchor, stop: menu.stop, ...where })}
            onDuplicate={() => land(duplicateEffect(menuRow.slot.id, at, menuRow.name), menu.stop)}
            onPaste={() => land(paste(at, { before: after(menuRow.slot.id) }), menu.stop)}
            onRemove={() => remove(menuRow, menu.stop)}
          />
        </MenuPortal>
      )}
      {listMenu && (
        <MenuPortal x={listMenu.x} y={listMenu.y} anchor={listMenu.anchor} className="mixer-menu fxc-menu" onClose={dismiss(listMenu, () => setListMenu(null))}>
          <ListMenu at={at} rows={rows} onDone={dismiss(listMenu, () => setListMenu(null))} />
        </MenuPortal>
      )}
      {root.current && <FxDragGhost ids={ids} doc={root.current.ownerDocument} />}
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
  full,
  onDone,
  onToggle,
  onPick,
  onDuplicate,
  onPaste,
  onRemove,
}: {
  row: Row;
  /** No cabe ninguno más. */
  full: boolean;
  onDone: () => void;
  onToggle: () => void;
  /** Elegir otro efecto: para ponerlo delante o en su lugar. */
  onPick: (where: { before: Id } | { instead: Row }) => void;
  onDuplicate: () => void;
  onPaste: () => void;
  onRemove: () => void;
}) {
  const project = useProject();
  const clip = useFxClipboard((s) => s.clip);
  const { slot, at, name } = row;
  const track = at.chain === 'channel' ? undefined : project.mixer[at.trackIndex];
  const moves = at.chain === 'channel' || !track ? [] : slotMenuEntries(track, at).filter((entry) => !entry.disabled);
  const run = (action: () => void) => () => {
    onDone();
    action();
  };
  // Los suyos, no: serían los mismos.
  const values = clip?.cut === slot.id ? null : valuesFor(clip, slot);
  const canPaste = clip && clip.cut !== slot.id && (!full || cutId(project, clip) !== null);
  return (
    <>
      <button className="menu-item" onClick={run(onToggle)}>
        {slot.enabled ? tr('Apagar', 'Turn off') : tr('Encender', 'Turn on')}
      </button>
      <button className="menu-item" onClick={run(() => onPick({ instead: row }))}>
        {tr('Cambiar por otro…', 'Replace with another…')}
      </button>
      {!full && (
        <button className="menu-item" onClick={run(() => onPick({ before: slot.id }))}>
          {tr('Añadir uno delante…', 'Add one before…')}
        </button>
      )}
      <div className="menu-sep" />
      {!full && (
        <button className="menu-item" title="Ctrl+D" onClick={run(onDuplicate)}>
          {tr('Duplicar', 'Duplicate')}
        </button>
      )}
      <button className="menu-item" title="Ctrl+C" onClick={run(() => copyToClipboard(project, [slot.id], name))}>
        {tr('Copiar', 'Copy')}
      </button>
      <button
        className="menu-item"
        title={tr('Ctrl+X. Se queda aquí hasta que lo pegues, y se lleva sus curvas', 'Ctrl+X. It stays here until you paste it, and takes its curves along')}
        onClick={run(() => copyToClipboard(project, [slot.id], name, true))}
      >
        {tr('Cortar', 'Cut')}
      </button>
      {canPaste && (
        <button className="menu-item" title="Ctrl+V" onClick={run(onPaste)}>
          {tr(`Pegar ${clip.name} detrás`, `Paste ${clip.name} after`)}
        </button>
      )}
      {values && (
        <button className="menu-item" title={tr('Las perillas y la mezcla del copiado, en este', 'The knobs and mix of the copied one, on this one')} onClick={run(() => pasteValues(slot, name))}>
          {tr('Pegar solo sus ajustes', 'Paste only its settings')}
        </button>
      )}
      {moves.map((entry) => (
        <button
          key={entry.label}
          className="menu-item"
          title={entry.title}
          onClick={run(() => {
            if (entry.command) store.dispatch(entry.command, { label: moveSlotLabel(at.chain === 'input' ? 'input' : 'insert') });
          })}
        >
          {entry.label}
        </button>
      ))}
      <div className="menu-sep" />
      <button className="menu-item danger" onClick={run(onRemove)}>
        {tr('Quitar efecto', 'Remove effect')}
      </button>
    </>
  );
}

/** El menú de la lista entera. */
function ListMenu({ at, rows, onDone }: { at: ChainRef; rows: readonly Row[]; onDone: () => void }) {
  const project = useProject();
  const clip = useFxClipboard((s) => s.clip);
  const on = rows.some((row) => row.slot.enabled);
  const run = (action: () => void) => () => {
    onDone();
    action();
  };
  const copyAll = (): void => {
    const [first, more] = rows;
    if (first) copyToClipboard(project, rows.map((row) => row.slot.id), more ? tr(`${rows.length} efectos`, `${rows.length} effects`) : first.name);
  };
  return (
    <>
      {clip && (
        <button className="menu-item" onClick={run(() => void paste(at))}>
          {tr(`Pegar ${clip.name} al final`, `Paste ${clip.name} at the end`)}
        </button>
      )}
      {clip && rows.length > 0 && !cutId(project, clip) && (
        <button className="menu-item" onClick={run(() => void paste(at, { replace: true }))}>
          {tr(`Pegar ${clip.name} en vez de estos`, `Paste ${clip.name} instead of these`)}
        </button>
      )}
      {rows.length > 0 && (
        <>
          <button className="menu-item" onClick={run(copyAll)}>
            {tr('Copiar todos', 'Copy all')}
          </button>
          <button className="menu-item" onClick={run(() => enableChain(at, !on))}>
            {on ? tr('Apagar todos', 'Turn all off') : tr('Encender todos', 'Turn all on')}
          </button>
          <div className="menu-sep" />
          <button className="menu-item danger" onClick={run(() => clearChain(at))}>
            {tr('Quitar todos', 'Remove all')}
          </button>
        </>
      )}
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
