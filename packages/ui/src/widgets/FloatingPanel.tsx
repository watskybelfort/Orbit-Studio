/**
 * Panel flotante que se arrastra por su barra (el del Autotune, Escucharme en
 * vivo…).
 *
 * Un menú (`MenuPortal`) es de usar y cerrar: se va con cualquier clic fuera.
 * Un PANEL no: mientras afinas el Autotune quieres tocar el fader, darle a
 * Play o mirar la pista, y que eso no te cierre lo que estabas ajustando. Se
 * cierra con su ×, con el botón que lo abrió, o con Esc cuando el foco está
 * dentro (al abrirse, lo está). Y nunca queda fuera de la pantalla:
 *
 * - se coloca midiendo, y se vuelve a colocar cada vez que su contenido cambia
 *   de tamaño o la ventana se encoge (`ResizeObserver` + `resize`);
 * - no tapa el botón que lo abre, para poder cerrarlo desde él;
 * - su alto máximo es el de la ventana: si no cabe, desplaza su contenido,
 *   nunca su barra;
 * - recuerda dónde lo dejaste (por `memoryKey`, mientras dura la sesión), así
 *   que al reabrirlo vuelve al mismo sitio.
 *
 * Las capas, el foco y el Esc son de `kit/overlay/`.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { tr } from '@orbit/core';
import { Overlay } from '../kit/overlay/Overlay';
import { opener } from '../kit/overlay/host';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { bringWindowsBack } from '../state/windows-away';
import { clampToView, clearOf, dragPosition, type Point } from './floating-place';
import { IconClose } from '../icons';

/** Dónde dejó el usuario cada panel (por clave), mientras dura la sesión. */
const remembered = new Map<string, Point>();

export interface FloatingPanelProps {
  /** Elemento del editor que lo abre: decide en qué ventana se pinta. */
  anchor?: Element | null;
  /** Posición pedida (viewport) si no hay una recordada. */
  x: number;
  y: number;
  /** Qué se ve en la barra. */
  title: ReactNode;
  onClose: () => void;
  /** Recordar la posición entre aperturas (p. ej. 'autotune'). */
  memoryKey?: string;
  className?: string;
  /** No es de un efecto: Alt+F12 lo deja donde está. */
  notEffect?: boolean;
  children: ReactNode;
}

export function FloatingPanel({ anchor = null, x, y, title, onClose, memoryKey, className = '', notEffect = false, children }: FloatingPanelProps) {
  // Se acaba de pedir: con los paneles quitados (Alt+F12), abrirlo los devuelve.
  useEffect(() => bringWindowsBack(), []);
  const view = anchor?.ownerDocument.defaultView ?? window;
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  /** Dónde lo puso el usuario; null = donde salga al abrirse. */
  const moved = useRef<Point | null>((memoryKey && remembered.get(memoryKey)) || null);
  /** Dónde estaba el botón que lo abrió, para no taparlo. */
  const [button] = useState(() => opener(view).control?.getBoundingClientRect() ?? null);
  const [pos, setPos] = useState<Point>(moved.current ?? { x, y });

  const place = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const size = { w: el.offsetWidth, h: el.offsetHeight };
    const room = { w: view.innerWidth, h: view.innerHeight };
    const next = moved.current
      ? clampToView(moved.current, size, room)
      : clearOf(clampToView({ x, y }, size, room), size, room, button);
    setPos((prev) => (prev.x === next.x && prev.y === next.y ? prev : next));
  }, [view, x, y, button]);

  useLayoutEffect(() => {
    place();
    const el = box.current;
    const RO = (view as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    const observer = el && RO ? new RO(place) : null;
    if (el) observer?.observe(el);
    view.addEventListener('resize', place);
    return () => {
      observer?.disconnect();
      view.removeEventListener('resize', place);
    };
  }, [place, view]);

  const onGripDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // La × (y cualquier botón de la barra) no arrastra.
    if ((e.target as Element).closest('button')) return;
    const el = box.current;
    if (!el) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    const origin = { ...pos };
    const size = { w: el.offsetWidth, h: el.offsetHeight };
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const next = dragPosition(
        { x: origin.x + ev.clientX - start.x, y: origin.y + ev.clientY - start.y },
        size,
        { w: view.innerWidth, h: view.innerHeight },
      );
      moved.current = next;
      setPos(next);
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      if (memoryKey && moved.current) remembered.set(memoryKey, moved.current);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  };

  return (
    <Overlay
      kind="panel"
      role="dialog"
      labelledBy={titleId}
      anchor={anchor}
      placement="free"
      at={pos}
      boxRef={box}
      onClose={onClose}
      className={`popup floating-panel ${notEffect ? '' : 'is-effect '}${className}`.trimEnd()}
    >
      <div
        className="floating-panel__bar"
        onPointerDown={onGripDown}
        title={tr('Arrastra para mover el panel', 'Drag to move the panel')}
      >
        <span className="floating-panel__title" id={titleId}>{title}</span>
        <button
          className="floating-panel__close"
          title={tr('Cerrar el panel', 'Close the panel')}
          aria-label={tr('Cerrar', 'Close')}
          onClick={onClose}
        >
          <IconClose className="glyph" size={12} />
        </button>
      </div>
      <div className="floating-panel__body">
        <ErrorBoundary name={typeof title === 'string' ? title : tr('Panel flotante', 'Floating panel')} place="panel">
          {children}
        </ErrorBoundary>
      </div>
    </Overlay>
  );
}
