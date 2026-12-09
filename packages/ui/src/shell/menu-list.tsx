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
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import type { MenuItem } from './menu-model';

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
  /** Cierra el menú entero (tras ejecutar algo). */
  onRun: () => void;
  /** Cierra SOLO esta lista y devuelve el foco a quien la abrió (← y Esc). */
  onClose?: () => void;
  /** Al abrirse por teclado, el foco entra directo en la primera entrada. */
  autoFocus?: boolean;
}

export function MenuList({ items, onRun, onClose, autoFocus }: MenuListProps) {
  const [openSub, setOpenSub] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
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
    <div className="menu-dropdown popup" role="menu" ref={listRef} onKeyDown={onKeyDown}>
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
            // El submenú se pinta DENTRO de la fila: al moverse hacia él, el
            // puntero no sale de la fila y no hay parpadeo al cruzar el hueco.
            onPointerEnter={() => setOpenSub(item.submenu ? i : null)}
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
              <div className="menu-sub">
                <MenuList
                  items={item.submenu}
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
              </div>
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
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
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
