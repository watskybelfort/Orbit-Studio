/**
 * Desplegable de menú compartido: la barra de menús y los botones «Más
 * herramientas» y «Organizar» de la barra de editores pintan la MISMA lista,
 * con el mismo teclado, la misma marca de abierto y los mismos iconos.
 *
 * Esos dos botones eran `<select>` que actuaban en `onChange`: en Chromium
 * para Windows, una flecha sobre un select cerrado con foco cambia el valor y
 * dispara el change, así que tabular y pulsar ↓ abría una ventana o reordenaba
 * el escritorio sin querer. Aquí solo actúan Enter, Espacio o el clic.
 *
 * Los dropdowns usan .popup (regla del acrílico).
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { MENU_Z_VAR } from '../widgets/MenuPortal';
import { dropdownPosition, submenuPosition } from '../widgets/floating-place';
import type { MenuItem } from './menu-model';

/**
 * ¿El clic cayó dentro del menú? Los submenús se pintan por portal en el
 * `body` (ver `SubmenuPortal`), así que `contains` del contenedor ya no basta:
 * cuenta también cualquier desplegable abierto.
 */
export function isInsideMenu(root: Element | null, target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;
  if (root?.contains(target)) return true;
  return target instanceof Element && target.closest('.menu-dropdown') !== null;
}

/**
 * Coloca el desplegable raíz dentro de la ventana. Por CSS cae debajo de su
 * botón y alineado a la izquierda; cerca del borde derecho o del inferior
 * (el botón de grabar, los de la barra de editores) se saldría. Se mide y, si
 * no cabe, se alinea al borde derecho del botón o se abre hacia arriba.
 */
function useRootPlacement(listRef: RefObject<HTMLDivElement | null>, enabled: boolean): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties | undefined>(enabled ? { visibility: 'hidden' } : undefined);
  useLayoutEffect(() => {
    if (!enabled) return;
    const el = listRef.current;
    const button = el?.parentElement?.querySelector(':scope > button');
    const parent = el?.offsetParent;
    if (!el || !button || !parent) {
      setStyle(undefined);
      return;
    }
    const view = el.ownerDocument.defaultView ?? window;
    const b = button.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    const at = dropdownPosition(b, { w: el.offsetWidth, h: el.offsetHeight }, { w: view.innerWidth, h: view.innerHeight });
    setStyle({ left: at.x - p.left, top: at.y - p.top, right: 'auto' });
  }, [enabled, listRef]);
  return style;
}

/**
 * Submenú pintado en el `body`, a la derecha de su fila (o a la izquierda si
 * no cabe) y subido si se saldría por abajo. Dentro de la fila quedaba
 * RECORTADO: el desplegable padre desplaza su contenido (`overflow-y: auto`,
 * para que el menú Ver quepa a 720p), y un contenedor que desplaza recorta
 * también en horizontal todo lo que sobresale — «Abrir reciente» salía cortado.
 */
function SubmenuPortal({ row, children }: { row: HTMLElement | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !row) return;
    const view = row.ownerDocument.defaultView ?? window;
    const r = row.getBoundingClientRect();
    setPos(submenuPosition({ left: r.left, right: r.right, top: r.top - 5 }, { w: el.offsetWidth, h: el.offsetHeight }, { w: view.innerWidth, h: view.innerHeight }));
  }, [row]);
  if (!row) return null;
  return createPortal(
    <div
      ref={ref}
      className="menu-sub"
      style={{
        position: 'fixed',
        left: pos?.x ?? 0,
        top: pos?.y ?? 0,
        zIndex: MENU_Z_VAR,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>,
    row.ownerDocument.body,
  );
}

// ── Teclado de los desplegables ──────────────────────────────────────────────
//
// El recorrido se hace sobre el DOM y con el foco DE VERDAD, no con un índice
// en un estado: así el lector de pantalla sigue al usuario, Enter y Espacio ya
// los sirve el <button> nativo, y no hay dos ideas distintas de "cuál está
// señalado" (la del ratón y la del teclado) que se puedan desincronizar.

/** Botones activables de ESTA lista; los del submenú abierto no cuentan. */
function itemsOf(list: HTMLElement): HTMLButtonElement[] {
  return [...list.querySelectorAll<HTMLButtonElement>(':scope > .menu-row > .menu-item')].filter(
    (b) => !b.disabled,
  );
}

/** Mueve el foco `delta` posiciones dentro de la lista, dando la vuelta. */
function moveFocus(list: HTMLElement, delta: number): void {
  const items = itemsOf(list);
  if (items.length === 0) return;
  const from = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = from < 0 ? (delta > 0 ? 0 : items.length - 1) : (from + delta + items.length) % items.length;
  items[next]?.focus();
}

/** Salta a la siguiente entrada que empiece por esa letra (como en Windows). */
function focusByLetter(list: HTMLElement, letter: string): boolean {
  const items = itemsOf(list);
  if (items.length === 0) return false;
  const from = Math.max(0, items.indexOf(document.activeElement as HTMLButtonElement));
  for (let n = 1; n <= items.length; n++) {
    const candidate = items[(from + n) % items.length]!;
    if ((candidate.dataset['letter'] ?? '') === letter) {
      candidate.focus();
      return true;
    }
  }
  return false;
}

/**
 * Primera letra del label, sin acentos y en minúscula: se busca "a" y sale
 * "Ajustes" igual que "Automatización" (igual que el buscador del Browser).
 */
function firstLetter(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .charAt(0)
    .toLowerCase();
}

export interface MenuListProps {
  items: MenuItem[];
  /** Es un submenú (lo coloca `SubmenuPortal`, no la medición de la raíz). */
  nested?: boolean;
  /** Cierra el menú entero (tras ejecutar algo). */
  onRun: () => void;
  /** Cierra SOLO esta lista y devuelve el foco a quien la abrió (← y Esc). */
  onClose?: () => void;
  /** Al abrirse por teclado, el foco entra directo en la primera entrada. */
  autoFocus?: boolean;
}

export function MenuList({ items, onRun, onClose, autoFocus, nested = false }: MenuListProps) {
  const [openSub, setOpenSub] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rootStyle = useRootPlacement(listRef, !nested);
  /** El submenú que se acaba de abrir con el teclado tiene que recibir el foco. */
  const focusSub = useRef(false);

  useEffect(() => {
    if (autoFocus && listRef.current) itemsOf(listRef.current)[0]?.focus();
  }, [autoFocus]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = listRef.current;
    if (!list) return;
    // Con un submenú abierto hay dos listas escuchando por burbujeo: solo
    // atiende la MÁS INTERNA, o una flecha saltaría dos posiciones.
    if ((e.target as HTMLElement).closest('.menu-dropdown') !== list) return;

    const focused = document.activeElement as HTMLButtonElement | null;
    const index = focused ? Number(focused.dataset['index'] ?? -1) : -1;
    const item = index >= 0 ? items[index] : undefined;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        moveFocus(list, 1);
        return;
      case 'ArrowUp':
        e.preventDefault();
        moveFocus(list, -1);
        return;
      case 'Home':
        e.preventDefault();
        itemsOf(list)[0]?.focus();
        return;
      case 'End': {
        e.preventDefault();
        const all = itemsOf(list);
        all[all.length - 1]?.focus();
        return;
      }
      case 'ArrowRight':
        // Solo se queda la tecla si hay submenú que abrir; si no, sube y la
        // barra la usa para pasar al menú de al lado.
        if (item?.submenu) {
          e.preventDefault();
          e.stopPropagation();
          focusSub.current = true;
          setOpenSub(index);
        }
        return;
      case 'ArrowLeft':
        if (onClose) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
        return;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        if (onClose) onClose();
        else onRun();
        return;
      default:
        break;
    }
    // Letra suelta: salta a la entrada que empieza por ella.
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (focusByLetter(list, e.key.toLowerCase())) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  };

  return (
    <div className="menu-dropdown popup" role="menu" ref={listRef} style={rootStyle} onKeyDown={onKeyDown}>
      {items.map((item, i) =>
        item.separator ? (
          <div key={`sep-${i}`} className="menu-sep" role="separator" />
        ) : item.heading ? (
          <div key={`head-${i}`} className="menu-heading" role="presentation">
            {item.label}
          </div>
        ) : (
          <div
            key={`${item.label}-${i}`}
            className="menu-row"
            data-row={i}
            // El submenú se pinta DENTRO de la fila: al moverse hacia él, el
            // puntero no sale de la fila y no hay parpadeo al cruzar el hueco.
            onPointerEnter={() => {
              setOpenSub(item.submenu ? i : null);
              item.onPoint?.();
            }}
          >
            <button
              className={`menu-item${item.checked ? ' checked' : ''}`}
              role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
              data-index={i}
              data-letter={firstLetter(item.label)}
              {...(item.title ? { title: item.title } : null)}
              {...(item.checked !== undefined ? { 'aria-checked': item.checked } : null)}
              {...(item.submenu
                ? { 'aria-haspopup': 'menu' as const, 'aria-expanded': openSub === i }
                : null)}
              disabled={item.disabled}
              onClick={() => {
                if (item.submenu) {
                  focusSub.current = false;
                  setOpenSub(openSub === i ? null : i);
                  return;
                }
                onRun();
                item.action?.();
              }}
            >
              <span className="menu-item-label">
                <span className="menu-check">{item.checked ? '✓' : ''}</span>
                <span className="menu-icon">{item.icon ? <item.icon size={16} /> : null}</span>
                <span className="menu-item-text">{item.label}</span>
                {item.subtitle && <span className="menu-item-subtitle">{item.subtitle}</span>}
              </span>
              {item.submenu ? (
                <span className="menu-arrow">›</span>
              ) : (
                item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>
              )}
            </button>
            {item.submenu && openSub === i && (
              <SubmenuPortal row={listRef.current?.querySelector<HTMLElement>(`.menu-row[data-row="${i}"]`) ?? null}>
                <MenuList
                  items={item.submenu}
                  nested
                  onRun={onRun}
                  autoFocus={focusSub.current}
                  onClose={() => {
                    setOpenSub(null);
                    // El foco vuelve a la entrada que lo abrió: sin esto se
                    // queda en un botón que acaba de desaparecer y el teclado
                    // deja de mover nada.
                    listRef.current
                      ?.querySelector<HTMLButtonElement>(`.menu-item[data-index="${i}"]`)
                      ?.focus();
                  }}
                />
              </SubmenuPortal>
            )}
          </div>
        ),
      )}
    </div>
  );
}

export interface MenuButtonProps {
  /** Lo que se ve en el botón. */
  children: ReactNode;
  /** Las entradas se piden al abrir: así salen frescas sin suscribirse a nada. */
  items: () => MenuItem[];
  className?: string;
  title?: string;
  'aria-label'?: string;
}

/**
 * Botón que despliega un `MenuList`. Enter, Espacio y ↓ lo abren con el foco
 * dentro; Esc lo cierra y devuelve el foco al botón; un clic fuera lo cierra.
 * Nada se ejecuta hasta elegir una entrada.
 */
export function MenuButton({ children, items, className, title, ...rest }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!isInsideMenu(ref.current, e.target)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    setKeyboard(false);
    if (refocus) buttonRef.current?.focus();
  };

  return (
    <div className="menu menu-button" ref={ref}>
      <button
        ref={buttonRef}
        className={className}
        title={title}
        aria-label={rest['aria-label']}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setKeyboard(false);
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setKeyboard(true);
            setOpen(true);
          } else if (e.key === 'Escape' && open) {
            e.preventDefault();
            close(true);
          }
        }}
      >
        {children}
      </button>
      {open && (
        <MenuList items={items()} autoFocus={keyboard} onRun={() => close(true)} />
      )}
    </div>
  );
}
