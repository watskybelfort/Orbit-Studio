/**
 * Contenedor de menús flotantes (contextuales y desplegables).
 *
 * Existe porque los menús "que a veces no funcionan" casi nunca están rotos:
 * están PINTADOS DONDE NO SE VEN. Un `position: fixed` deja de referirse al
 * viewport en cuanto un ancestro tiene `transform`, `will-change` o
 * `backdrop-filter` — y la app tiene los tres: las ventanas internas llevan
 * blur en tema acrílico, las cabeceras de la playlist llevan transform de
 * scroll. Con el ancestro convertido en contenedor, el menú se coloca contra
 * una caja de 140 px y su `overflow: hidden` lo recorta entero.
 *
 * Este componente lo saca de ahí:
 * - lo lleva por portal al `body` del documento del ancla, así que también
 *   funciona dentro de una ventana desacoplada;
 * - lo coloca midiéndolo de verdad y lo mete dentro de ESA ventana (no de la
 *   principal, que es lo que hacía que en una ventana desacoplada saliera
 *   fuera de pantalla);
 * - escucha el cierre en el `window` correcto.
 *
 * No cierra por `blur`: perder el foco no es motivo para cerrar un menú, y ese
 * listener hacía desaparecer el menú al abrir un selector de color nativo.
 *
 * Teclado (03-H15, 03-H16): es un `role="menu"`; al abrirse lleva el foco a su
 * primer control (salvo que un campo de dentro ya lo haya pedido), ↑/↓ e
 * Inicio/Fin recorren los botones habilitados, Intro/Espacio los pulsan (lo
 * hace el botón) y Esc cierra. El Esc se escucha en fase de CAPTURA y no sigue
 * su camino: antes llegaba también al editor de debajo, que vaciaba su
 * selección. Al cerrarse, el foco vuelve a donde estaba al abrirse.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { clampToView } from './floating-place';
import { nextMenuIndex } from './menu-keys';

/**
 * Los menús van por encima de todo lo demás de la app. El escalón es el token
 * `--z-portal` de theme/tokens.css (la escala de apilado, H17); el número se
 * queda exportado para quien tenga que ponerse justo debajo (FloatingPanel) y
 * un test comprueba que los dos coinciden.
 */
export const MENU_Z = 4000;
export const MENU_Z_VAR = 'var(--z-portal)';

export interface MenuPortalProps {
  /**
   * Cualquier elemento del editor que abre el menú: solo se usa para saber en
   * qué documento hay que pintarlo. Null = ventana principal.
   */
  anchor?: Element | null;
  /** Posición deseada en coordenadas de viewport (clientX/clientY). */
  x: number;
  y: number;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}

export function MenuPortal({
  anchor,
  x,
  y,
  onClose,
  className = '',
  children,
}: MenuPortalProps) {
  const doc = anchor?.ownerDocument ?? document;
  const view = doc.defaultView ?? window;
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x, y });
  const [measured, setMeasured] = useState(false);

  // Colocar midiendo: el alto de un menú depende de cuántas opciones tenga, y
  // adivinarlo con una constante es justo lo que dejaba media lista fuera. Y
  // se vuelve a medir cada vez que el contenido cambia de tamaño: un menú que
  // crece después de montarse (una lista que llega tarde) no puede quedarse
  // colgando por debajo del borde.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const next = clampToView({ x, y }, { w: el.offsetWidth, h: el.offsetHeight }, { w: view.innerWidth, h: view.innerHeight });
      setPos((prev) => (prev.x === next.x && prev.y === next.y ? prev : next));
      setMeasured(true);
    };
    place();
    const RO = (view as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (!RO) return;
    const observer = new RO(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [x, y, view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // El Esc es del menú: ni el editor de debajo (vaciar la selección) ni
        // otro atajo lo ven.
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const el = ref.current;
      if (!el) return;
      const target = e.target as HTMLElement | null;
      // Las flechas dentro de un campo de texto del menú son del campo.
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      const items = [...el.querySelectorAll<HTMLElement>('button:not([disabled]), [role="menuitem"]:not([aria-disabled="true"])')];
      const current = items.indexOf(doc.activeElement as HTMLElement);
      const next = nextMenuIndex(e.key, current, items.length);
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation();
      items[next]?.focus();
    };
    view.addEventListener('pointerdown', onClose);
    view.addEventListener('keydown', onKey, true);
    view.addEventListener('resize', onClose);
    return () => {
      view.removeEventListener('pointerdown', onClose);
      view.removeEventListener('keydown', onKey, true);
      view.removeEventListener('resize', onClose);
    };
  }, [onClose, view, doc]);

  // De vuelta a donde estaba el foco al abrir, si al cerrar estaba dentro.
  useEffect(() => {
    const before = doc.activeElement as HTMLElement | null;
    const el = ref.current;
    return () => {
      if (el && el.contains(doc.activeElement) && before && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, [doc]);

  // Foco al primer control cuando ya se ve (invisible hasta medirlo, y un
  // elemento con `visibility: hidden` no acepta el foco), salvo que un campo
  // de dentro ya lo haya pedido con autoFocus.
  useEffect(() => {
    const el = ref.current;
    if (!measured || !el || el.contains(doc.activeElement)) return;
    el.querySelector<HTMLElement>('button:not([disabled]), [role="menuitem"], input, select')?.focus({ preventScroll: true });
  }, [measured, doc]);

  return createPortal(
    <div
      ref={ref}
      className={`popup menu-portal ${className}`.trim()}
      role="menu"
      style={{
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        zIndex: MENU_Z_VAR,
        // Hasta medirlo se pinta invisible: si no, se ve saltar de sitio.
        visibility: measured ? 'visible' : 'hidden',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </div>,
    doc.body,
  );
}
