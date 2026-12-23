/**
 * Panel flotante que se arrastra por su barra (el del Autotune, por ahora).
 *
 * Un menú (`MenuPortal`) es de usar y cerrar: se va con cualquier clic fuera.
 * Un PANEL no: mientras afinas el Autotune quieres tocar el fader, darle a
 * Play o mirar la pista, y que eso no te cierre lo que estabas ajustando. Por
 * eso este no se cierra al hacer clic fuera —solo con su ×, o con Esc cuando
 * el foco está dentro—, se puede mover cogiéndolo por la barra y nunca queda
 * fuera de la pantalla:
 *
 * - se coloca midiendo, y se vuelve a colocar cada vez que su contenido cambia
 *   de tamaño o la ventana se encoge (`ResizeObserver` + `resize`);
 * - su alto máximo es el de la ventana: si no cabe, desplaza su contenido,
 *   nunca su barra;
 * - recuerda dónde lo dejaste (por `memoryKey`, mientras dura la sesión), así
 *   que al reabrirlo vuelve al mismo sitio.
 *
 * Va por portal al `body` del documento del ancla, igual que `MenuPortal` (ver
 * allí por qué un `position: fixed` dentro de la app no se refiere al viewport).
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { tr } from '@orbit/core';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { MENU_Z } from './MenuPortal';
import { clampToView, dragPosition, type Point } from './floating-place';

/** Dónde dejó el usuario cada panel (por clave), mientras dura la sesión. */
const remembered = new Map<string, Point>();

export interface FloatingPanelProps {
  /** Elemento del editor que lo abre: decide en qué documento se pinta. */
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
  children: ReactNode;
}

export function FloatingPanel({ anchor, x, y, title, onClose, memoryKey, className = '', children }: FloatingPanelProps) {
  const doc = anchor?.ownerDocument ?? document;
  const view = doc.defaultView ?? window;
  const ref = useRef<HTMLDivElement | null>(null);
  /** Lo que pidió el usuario (o el que lo abrió); lo que se pinta es esto metido en pantalla. */
  const wanted = useRef<Point>((memoryKey && remembered.get(memoryKey)) || { x, y });
  const [pos, setPos] = useState<Point>(wanted.current);
  const [measured, setMeasured] = useState(false);

  const place = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = clampToView(wanted.current, { w: el.offsetWidth, h: el.offsetHeight }, { w: view.innerWidth, h: view.innerHeight });
    setPos((prev) => (prev.x === next.x && prev.y === next.y ? prev : next));
    setMeasured(true);
  }, [view]);

  useLayoutEffect(() => {
    place();
    const el = ref.current;
    const RO = (view as Window & { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    const observer = el && RO ? new RO(place) : null;
    if (el) observer?.observe(el);
    view.addEventListener('resize', place);
    return () => {
      observer?.disconnect();
      view.removeEventListener('resize', place);
    };
  }, [place, view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ref.current?.contains(doc.activeElement)) onClose();
    };
    view.addEventListener('keydown', onKey);
    return () => view.removeEventListener('keydown', onKey);
  }, [doc, onClose, view]);

  const onGripDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // La × (y cualquier botón de la barra) no arrastra.
    if ((e.target as Element).closest('button')) return;
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    const origin = { ...pos };
    const box = { w: el.offsetWidth, h: el.offsetHeight };
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const next = dragPosition(
        { x: origin.x + ev.clientX - start.x, y: origin.y + ev.clientY - start.y },
        box,
        { w: view.innerWidth, h: view.innerHeight },
      );
      wanted.current = next;
      setPos(next);
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      if (memoryKey) remembered.set(memoryKey, wanted.current);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  };

  return createPortal(
    <div
      ref={ref}
      className={`popup floating-panel ${className}`.trim()}
      role="dialog"
      style={{
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        zIndex: MENU_Z - 1,
        visibility: measured ? 'visible' : 'hidden',
      }}
      // Un clic dentro no tiene que llegar a los «clic fuera cierra» de los
      // menús de debajo como si fuera un clic en el editor.
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        className="floating-panel__bar"
        onPointerDown={onGripDown}
        title={tr('Arrastra para mover el panel', 'Drag to move the panel')}
      >
        <span className="floating-panel__title">{title}</span>
        <button
          className="floating-panel__close"
          title={tr('Cerrar el panel', 'Close the panel')}
          aria-label={tr('Cerrar', 'Close')}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <div className="floating-panel__body">
        <ErrorBoundary name={typeof title === 'string' ? title : tr('Panel flotante', 'Floating panel')} place="panel">
          {children}
        </ErrorBoundary>
      </div>
    </div>,
    doc.body,
  );
}
