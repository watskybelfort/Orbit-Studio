/**
 * Lo que flota: menús y paneles. Es el único sitio que toca la plataforma, y
 * reparte el trabajo así:
 *
 * - **Encima de todo**, con la capa superior del navegador (`popover`), no con
 *   un `z-index`. Cuelga de la hoja modal de su botón, o del `body`: con una
 *   hoja abierta, lo que está fuera de ella no recibe clics.
 * - **En su sitio**, con anclaje CSS (`overlay.css`): junto a su botón; si no
 *   cabe, se da la vuelta; si tampoco, se acota y se desplaza por dentro.
 * - **Quién lo cierra**, la pila (`host.ts`).
 * - **El foco** entra al abrir y vuelve al EMPEZAR a cerrar: la tecla siguiente
 *   ya es del editor.
 * - **La salida** (`exit.ts`), 120 ms de fundido que nada espera.
 *
 * Son dos cajas a propósito. `.ov` se coloca y nunca lleva transformaciones, así
 * que quien la mida mide la de verdad; `.ov-surface`, dentro, es la que crece.
 */

import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEventHandler,
  type PointerEventHandler,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { leaveFading, relay, takeOver } from './exit';
import { focusSurface, giveBack, hasFocus, installOverlays, nextLayerId, opener, pushLayer, type Live } from './host';
import { clickBelow, hoverOff, hoverOn } from './keys';
import type { CloseReason, Layer } from './stack';
import { titleOf } from '../tip-host';
import './overlay.css';
import '../menu.css';

export interface OverlayProps {
  /** Un menú se va con cualquier clic fuera. Un panel se queda: se trabaja con él abierto. */
  kind: 'menu' | 'panel';
  /** De quién cuelga: dice en qué ventana y en qué hoja, y a qué se pega. Null = ventana principal. */
  anchor: Element | null;
  /**
   * `below`: debajo de `anchor`. `beside`: a su lado (submenú). `pointer`: con la
   * esquina en `at` (clic derecho). `free`: en `at`, tal cual (panel que se
   * arrastra: de que quepa se ocupa él).
   */
  placement: 'below' | 'beside' | 'pointer' | 'free';
  at?: { x: number; y: number };
  onClose: (reason: CloseReason) => void;
  /** Sin él, `menu`; o `dialog` si dentro hay algo que rellenar. */
  role?: string;
  /** Nombre para el lector de pantalla. Sin él, el del botón que lo abrió. */
  label?: string;
  labelledBy?: string;
  parent?: Layer['parent'];
  /** Sin decirlo: un menú, siempre; un panel, con el foco dentro. */
  escape?: Layer['escape'];
  /**
   * Adónde va el foco al abrir. `first`: a la primera fila. `surface`: a la
   * caja, sin señalar ninguna. `none`: a ningún sitio (submenú con el ratón).
   * Sin decirlo: con el teclado, `first`; con el ratón, `surface`.
   */
  focus?: 'first' | 'surface' | 'none';
  /** Releva a otro en el sitio: sin entrada, y el que se va, sin salida. */
  instant?: boolean;
  /** La caja que se coloca (`.ov`), para quien la mida. */
  boxRef?: RefObject<HTMLDivElement | null>;
  /** Va en lo que se ve (`.ov-surface`). */
  className?: string;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  onPointerMove?: PointerEventHandler<HTMLDivElement>;
  onPointerLeave?: PointerEventHandler<HTMLDivElement>;
  children: ReactNode | ((layer: number) => ReactNode);
}

/**
 * React sube los eventos por el portal hasta el editor que lo abrió: sin esto,
 * un clic en el menú de una perilla la arrastraba. Se corta solo para React; el
 * evento sigue por el documento, donde alguien puede esperar a que sueltes.
 */
const contain = (e: SyntheticEvent): void => {
  e.isPropagationStopped = () => true;
};

const CONTAINED = {
  onPointerDown: contain,
  onPointerMove: contain,
  onPointerUp: contain,
  onPointerCancel: contain,
  onMouseDown: contain,
  onMouseMove: contain,
  onMouseUp: contain,
  onClick: contain,
  onAuxClick: contain,
  onDoubleClick: contain,
  onWheel: contain,
  onKeyUp: contain,
} as const;

/** Lo que recibe el foco al entrar con el teclado. */
const FIRST = 'button:not([disabled],[aria-disabled=true]),[role^=menuitem]:not([aria-disabled=true]),input,select,textarea';

const nameOf = (el: Element | null): string =>
  (el?.getAttribute('aria-label') ?? titleOf(el) ?? (el?.matches('button') ? el.textContent : null) ?? '').trim().slice(0, 80);

export function Overlay({
  kind,
  anchor,
  placement,
  at,
  onClose,
  role,
  label,
  labelledBy,
  parent = null,
  escape = kind === 'panel' ? 'inside' : 'always',
  focus,
  instant = false,
  boxRef,
  className = '',
  onKeyDown,
  onPointerMove,
  onPointerLeave,
  children,
}: OverlayProps) {
  const own = useRef<HTMLDivElement>(null);
  const box = boxRef ?? own;
  const spot = useRef<HTMLSpanElement>(null);
  const layer = useRef<Live>(null);
  /** Se pulsó sin mover el ratón desde las flechas: las filas aún no lo veían. */
  const blind = useRef(false);
  const [id] = useState(nextLayerId);
  // Una sola vez: si cambiara con la capa abierta, React la montaría de nuevo.
  const [host] = useState(() => {
    const doc = anchor?.ownerDocument ?? document;
    return anchor?.closest('dialog[open]') ?? doc.querySelector('dialog:modal') ?? doc.body;
  });
  const latest = useRef(onClose);
  latest.current = onClose;

  useLayoutEffect(() => {
    const el = box.current!;
    const doc = el.ownerDocument;
    const view = doc.defaultView ?? window;
    const surface = el.firstElementChild as HTMLElement;
    installOverlays(view);
    const how = opener(view);
    // Un submenú cuelga de una fila: no lo cierra al pulsarla otra vez, y a ella
    // vuelve el foco.
    const nested = placement === 'beside';
    const trigger = placement === 'below' ? anchor : nested ? null : how.control;
    const back = nested ? anchor : how.back;

    if (!role) surface.setAttribute('role', surface.querySelector('input,select,textarea') ? 'dialog' : 'menu');
    if (!label && !labelledBy && nameOf(trigger ?? anchor)) surface.setAttribute('aria-label', nameOf(trigger ?? anchor));

    if (instant) relay();
    const source = placement === 'pointer' ? spot.current : placement === 'free' ? null : (anchor as HTMLElement | null);
    if (placement === 'below' || nested) {
      // Lo que mide sin topes, por si no cabe en ningún lado (`--ov-below`,
      // `--ov-above` y los del submenú). Antes de enseñarlo: después ya estaría acotado.
      el.style.setProperty('--ov-w', `${el.offsetWidth}px`);
      el.style.setProperty('--ov-h', `${el.offsetHeight}px`);
    }
    el.showPopover(source ? { source } : undefined);
    if (placement !== 'pointer') takeOver(el, anchor);

    // La fila que sale debajo del ratón no la ha señalado nadie: hasta que se mueva.
    if (kind === 'menu') hoverOff(surface);
    // Después de enseñarlo: lo que no se ve no acepta el foco. Y si un campo de
    // dentro ya lo pidió (`autoFocus`), es suyo.
    if (focus !== 'none' && !el.contains(doc.activeElement)) {
      const first = (focus ?? (how.by === 'key' && kind === 'menu' ? 'first' : 'surface')) === 'first' && el.querySelector<HTMLElement>(FIRST);
      if (first) first.focus({ preventScroll: true });
      else focusSurface(el);
    }

    layer.current = { id, kind, parent, escape, outside: kind === 'menu', el, anchor, trigger, back, close: (reason) => latest.current(reason) };
    const remove = pushLayer(layer.current);
    return () => {
      remove();
      if (hasFocus(id, el)) giveBack(back, el);
      leaveFading(el, anchor);
    };
    // Una vez: lo que puede cambiar con la capa abierta está en `latest` y en el
    // efecto de abajo; qué es y de quién cuelga no cambia mientras vive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Un panel que ya estaba abierto y ahora es de otro botón (otro Autotune).
  const first = useRef(anchor);
  useLayoutEffect(() => {
    if (anchor === first.current || !layer.current) return;
    first.current = anchor;
    layer.current.anchor = anchor;
    layer.current.trigger = opener(layer.current.el.ownerDocument.defaultView ?? window).control;
  }, [anchor]);

  return (
    <>
      {placement === 'pointer' &&
        // En el `body` y no en la hoja: una hoja con desenfoque haría de marco y
        // el punto se contaría desde su esquina.
        createPortal(<span ref={spot} className="ov-spot" style={{ left: at?.x, top: at?.y }} />, host.ownerDocument.body)}
      {createPortal(
        <div
          ref={box}
          popover="manual"
          className="ov"
          data-kind={kind}
          data-placement={placement}
          data-instant={instant || undefined}
          style={placement === 'free' ? { left: at?.x, top: at?.y } : undefined}
          {...CONTAINED}
          onContextMenu={(e) => {
            e.preventDefault();
            contain(e);
          }}
          // En un menú las teclas son suyas: ni atajos ni el piano del teclado.
          // Un panel las deja seguir: con él abierto se toca y se le da a Play.
          onKeyDown={(e) => (kind === 'menu' ? e.stopPropagation() : contain(e))}
        >
          <div
            className={`ov-surface ${className}`.trimEnd()}
            role={role}
            aria-label={label}
            aria-labelledby={labelledBy}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            onPointerMove={onPointerMove}
            onPointerLeave={onPointerLeave}
            onPointerDown={(e) => {
              blind.current = hoverOn(e.currentTarget);
            }}
            onClick={(e) => {
              if (!blind.current || e.target !== e.currentTarget) return;
              blind.current = false;
              clickBelow(e);
            }}
          >
            {typeof children === 'function' ? children(id) : children}
          </div>
        </div>,
        host,
      )}
    </>
  );
}
