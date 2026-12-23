/**
 * La lista de los menús de la barra y de los botones con menú («Más
 * herramientas», «Organizar», grabar y tonalidad): las mismas filas, el mismo
 * teclado y los mismos submenús. Dónde se pone, quién la cierra y el foco son de
 * `kit/overlay/`.
 *
 * Un `<select>` no vale para esto: en Windows, una flecha sobre uno cerrado
 * cambia el valor y dispara el cambio, así que tabular y pulsar ↓ abría una
 * ventana sin querer. Aquí solo actúan Intro, Espacio o el clic.
 */

import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { AIM_REST_MS, SUB_OPEN_MS, aim, type Aim } from '../kit/overlay/aim';
import { iconRows, leading, tidy } from '../kit/overlay/entries';
import { focusSurface } from '../kit/overlay/host';
import { hoverOff, point, roam } from '../kit/overlay/keys';
import { Overlay } from '../kit/overlay/Overlay';
import type { CloseReason } from '../kit/overlay/stack';
import { NOT_TYPING } from '../kit/overlay/typeahead';
import type { ButtonLook } from '../kit/Button';
import type { MenuItem } from './menu-model';
import { IconChevron } from '../icons';

export interface MenuListProps {
  items: readonly MenuItem[];
  /** El botón del que cuelga; en un submenú, su fila. */
  anchor: Element | null;
  /** Con la esquina en ese punto (clic derecho), y no colgando de `anchor`. */
  at?: { x: number; y: number };
  /** Se cierra el menú entero: se eligió algo, Esc, un clic fuera… */
  onClose: (reason: CloseReason) => void;
  /** Se abrió con el teclado: el foco entra en la primera fila. */
  autoFocus?: boolean;
  /** Releva al de al lado, sin animación. */
  instant?: boolean;
  /** ← y → donde no hay submenú: en la barra, al menú de al lado. */
  onStep?: (delta: 1 | -1) => void;
  /** Espacio marcó una casilla sin cerrar: hay que volver a pedir las filas. */
  onMark?: () => void;
  /** La barra va sin iconos (Clásico los conserva). */
  icons?: boolean;
  /** Es un submenú. */
  nested?: { layer: number; label: string; box: RefObject<HTMLDivElement | null>; close: () => void };
}

const ROWS = ':scope > .menu-row > .menu-item';
const opens = (item: MenuItem | undefined): boolean => item?.submenu !== undefined && !item.disabled;

export function MenuList({ items: given, anchor, at, onClose, autoFocus = false, instant, onStep, onMark, icons = true, nested }: MenuListProps) {
  const items = tidy(given);
  const looks = icons ? items : items.map((item) => ({ ...item, icon: undefined }));
  const withIcon = iconRows(looks);
  const own = useRef<HTMLDivElement>(null);
  const box = nested?.box ?? own;
  const subBox = useRef<HTMLDivElement>(null);
  /** El submenú abierto; `instant` si releva a otro. */
  const [sub, setSub] = useState<{ index: number; keyboard: boolean; instant: boolean } | null>(null);
  const typed = useRef(NOT_TYPING);
  const path = useRef<Aim>({ x: 0, y: 0, misses: 0 });
  /** La fila que espera para abrir el suyo, o para que se cierre el de otra. */
  const wait = useRef({ index: -1, stop: () => {} });
  /** Espacio en una casilla: marca y el menú sigue abierto. */
  const keep = useRef(false);

  const cancel = () => {
    wait.current.stop();
    wait.current = { index: -1, stop: () => {} };
  };
  const later = (index: number, ms: number, run: () => void) => {
    cancel();
    const view = surface().ownerDocument.defaultView!;
    let frame = 0;
    // Un fotograma más al vencer: si la app iba con retraso, los movimientos del
    // ratón que estaban en cola llegan ahí, justo antes, y anulan la espera.
    const timer = view.setTimeout(() => { frame = view.requestAnimationFrame(() => { cancel(); run(); }); }, ms);
    wait.current = { index, stop: () => { view.clearTimeout(timer); view.cancelAnimationFrame(frame); } };
  };
  useEffect(() => () => wait.current.stop(), []);

  const surface = () => box.current!.firstElementChild as HTMLElement;
  const rows = () => [...surface().querySelectorAll<HTMLButtonElement>(ROWS)];
  const rowOf = (index: number) => rows().find((row) => row.dataset['index'] === String(index)) ?? null;
  const openSub = (index: number, keyboard: boolean) => {
    cancel();
    setSub((now) => (now?.index === index ? now : { index, keyboard, instant: now !== null }));
  };

  /** El ratón se queda en esa fila: se señala, y se abre o se cierra lo que toque. */
  const settle = (index: number) => {
    point(surface(), rowOf(index));
    if (sub?.index === index) cancel();
    else if (!opens(items[index])) {
      cancel();
      setSub(null);
    } else if (sub) openSub(index, false);
    else if (wait.current.index !== index) later(index, SUB_OPEN_MS, () => openSub(index, false));
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const row = rows().find((r) => {
      const { top, bottom } = r.getBoundingClientRect();
      return e.clientY >= top && e.clientY < bottom;
    });
    if (!row) return;
    const index = Number(row.dataset['index']);
    const target = sub && sub.index !== index ? subBox.current : null;
    if (target) {
      // De camino a su submenú se cruzan otras filas: mientras vaya hacia él, ni
      // se señalan ni lo cierran.
      const step = aim(path.current, e.clientX, e.clientY, target.getBoundingClientRect());
      path.current = step.next;
      if (step.hold) {
        hoverOff(surface());
        later(index, AIM_REST_MS, () => { if (!subBox.current?.matches(':hover')) settle(index); });
        return;
      }
    } else path.current = { x: e.clientX, y: e.clientY, misses: 0 };
    settle(index);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = rows().findIndex((row) => row === row.ownerDocument.activeElement);
    const at = Number(rows()[index]?.dataset['index'] ?? -1);
    const item = items[at];
    keep.current = false;
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault();
        if (opens(item)) {
          const first = sub?.index === at ? subBox.current?.querySelector<HTMLElement>('.menu-item') : null;
          if (first) first.focus();
          else openSub(at, true);
        } else if (!item?.disabled) onStep?.(1);
        return;
      case 'ArrowLeft':
        e.preventDefault();
        if (nested) nested.close();
        else onStep?.(-1);
        return;
      case 'Tab':
        e.preventDefault();
        onClose('program');
        return;
      case ' ':
        keep.current = item?.checked !== undefined;
        return;
      default:
        if (roam(e, rows(), typed)) {
          cancel();
          setSub(null);
        }
    }
  };

  const run = (index: number, item: MenuItem, e: ReactMouseEvent<HTMLButtonElement>) => {
    const byKey = e.detail === 0;
    if (item.disabled) return;
    if (item.submenu) return openSub(index, byKey);
    if (byKey && keep.current) {
      item.action?.();
      onMark?.();
      return;
    }
    onClose('select');
    item.action?.();
  };

  return (
    <Overlay
      kind="menu"
      anchor={anchor}
      placement={nested ? 'beside' : at ? 'pointer' : 'below'}
      at={at}
      parent={nested?.layer}
      label={nested?.label}
      focus={autoFocus ? 'first' : nested ? 'none' : 'surface'}
      instant={instant}
      boxRef={box}
      onClose={nested ? nested.close : onClose}
      className={`menu-dropdown popup lead-${leading(looks)}`}
      onKeyDown={onKeyDown}
      onPointerMove={onPointerMove}
      onPointerLeave={(e) => {
        // Fuera de la lista no se señala ninguna, salvo la del submenú abierto.
        if (!sub && e.currentTarget.contains(e.currentTarget.ownerDocument.activeElement)) focusSurface(e.currentTarget);
        cancel();
      }}
    >
      {(layer) =>
        items.map((item, i) =>
          item.separator ? (
            <div key={`sep-${i}`} className="menu-sep" role="separator" />
          ) : item.heading ? (
            <div key={`head-${i}`} className="menu-heading" role="presentation">
              {item.label}
            </div>
          ) : (
            <div key={`${item.label}-${i}`} className="menu-row" role="none">
              <button
                className={`menu-item${item.checked ? ' checked' : ''}${withIcon[i] ? '' : ' no-icon'}`}
                role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
                data-index={i}
                tabIndex={-1}
                title={item.title}
                aria-checked={item.checked}
                aria-haspopup={item.submenu ? 'menu' : undefined}
                aria-expanded={item.submenu ? sub?.index === i : undefined}
                // Y no `disabled`: así las flechas también paran aquí y se lee el motivo.
                aria-disabled={item.disabled || undefined}
                onPointerEnter={item.onPoint}
                onClick={(e) => run(i, item, e)}
              >
                <span className="menu-item-label">
                  <span className="menu-check">{item.checked ? '✓' : ''}</span>
                  <span className="menu-icon">{item.icon ? <item.icon size={16} /> : null}</span>
                  <span className="menu-item-text">{item.label}</span>
                  {item.subtitle && <span className="menu-item-subtitle">{item.subtitle}</span>}
                </span>
                {item.submenu ? (
                  <span className="menu-arrow"><IconChevron className="glyph" size={12} /></span>
                ) : (
                  item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>
                )}
              </button>
              {item.submenu && sub?.index === i && (
                <MenuList
                  items={item.submenu}
                  anchor={rowOf(i)}
                  onClose={onClose}
                  autoFocus={sub.keyboard}
                  instant={sub.instant}
                  onStep={onStep && ((delta) => delta === 1 && onStep(1))}
                  onMark={onMark}
                  icons={icons}
                  nested={{ layer, label: item.label, box: subBox, close: () => setSub(null) }}
                />
              )}
            </div>
          ),
        )
      }
    </Overlay>
  );
}

/** Cómo se abre un menú de la barra. */
export interface Opened {
  /** El foco entra en la primera fila. */
  keyboard: boolean;
  /** Releva a otro de la barra: sin animación. */
  instant: boolean;
}

export const BY_KEY: Opened = { keyboard: true, instant: false };

/**
 * Un botón de la barra que abre un menú. Lo abre al BAJAR el botón del ratón, y así se
 * puede arrastrar hasta una fila y soltar; con otro de la barra abierto, basta con
 * pasar por encima.
 */
export function barButton(open: boolean, show: (how: Opened) => void) {
  return {
    'data-bar': '',
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    // El foco no pasa por el botón: al cerrar vuelve a quien lo tenía.
    onMouseDown: (e: ReactMouseEvent) => e.preventDefault(),
    // Solo abre: cerrarlo desde aquí es cosa de `kit/overlay/`, que se queda ese gesto.
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.button === 0) show({ keyboard: false, instant: false });
    },
    // El clic de un lector de pantalla, que no baja ningún botón.
    onClick: (e: ReactMouseEvent) => {
      if (e.detail === 0) show(BY_KEY);
    },
    onPointerEnter: (e: ReactPointerEvent) => {
      if (!open && e.currentTarget.ownerDocument.querySelector('[data-bar][aria-expanded=true]')) show({ keyboard: false, instant: true });
    },
  } as const;
}

export interface MenuButtonProps {
  /** Lo que se ve en el botón. */
  children: ReactNode;
  /** Las entradas se piden al abrir: así salen frescas sin suscribirse a nada. */
  items: () => MenuItem[];
  className?: string;
  /** El color del botón, si es uno del kit. */
  look?: ButtonLook;
  title?: string;
  'aria-label'?: string;
}

/** Botón que despliega un `MenuList`. Intro, Espacio y ↓ lo abren con el foco dentro. */
export function MenuButton({ children, items, className, look, title, ...rest }: MenuButtonProps) {
  const [open, setOpen] = useState<Opened | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const button = useRef<HTMLButtonElement>(null);

  return (
    <div className="menu menu-button">
      <button
        ref={button}
        className={className}
        data-look={look}
        title={title}
        aria-label={rest['aria-label']}
        {...barButton(open !== null, setOpen)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          setOpen(BY_KEY);
        }}
      >
        {children}
      </button>
      {open && (
        <MenuList anchor={button.current} items={items()} autoFocus={open.keyboard} instant={open.instant} onClose={() => setOpen(null)} onMark={refresh} />
      )}
    </div>
  );
}
