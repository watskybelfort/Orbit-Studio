/**
 * `value-control.ts` puesto en un componente: el control se crea una vez y lee
 * lo del último render, así que el valor, los topes y el destino pueden cambiar
 * con el botón pulsado. Devuelve lo que se reparte en el elemento que se agarra.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { bubble } from '../kit/bubble';
import type { Box } from '../kit/overlay/aim';
import { store } from '../state/app';
import { touchParam } from '../state/param-touch';
import { ParamMenu } from './ParamMenu';
import { dragProps, useDragGesture } from './use-drag-gesture';
import { ValueControl, type ValueControlSpec } from './value-control';

/** Lo que rodea al control, si lo hay. */
export interface ValueControlParts {
  /** Dónde sale la burbuja, si no es sobre el control entero (el pulgar del fader). */
  box?: () => Box | null;
  /** La cifra y el nombre que se ven. */
  value?: React.RefObject<Element | null>;
  name?: React.RefObject<Element | null>;
}

export interface UsedValueControl {
  /** Posición 0..1 y cifra de lo que hay ahora. */
  position: number;
  text: string;
  /** En el elemento que se agarra. */
  props: React.HTMLAttributes<Element> & { ref: (el: Element | null) => void };
  /** Abre el campo para escribir el número. */
  edit: () => void;
  /** El menú del clic derecho, si está abierto. */
  menu: ReactNode;
}

const boxOf = (el: Element | null | undefined): Box | null => el?.getBoundingClientRect() ?? null;
const NOWHERE: Box = { left: 0, top: 0, right: 0, bottom: 0 };

export function useValueControl(spec: ValueControlSpec, parts: ValueControlParts = {}): UsedValueControl {
  const latest = useRef({ spec, parts });
  latest.current = { spec, parts };
  const element = useRef<Element | null>(null);
  /** El foco vuelve del campo: el globo no tiene que saltar otra vez. */
  const returning = useRef(false);
  const [control] = useState(
    () =>
      new ValueControl(
        () => latest.current.spec,
        {
          box: () => latest.current.parts.box?.() ?? boxOf(element.current) ?? NOWHERE,
          field: () => boxOf(latest.current.parts.value?.current),
          anchor: () => element.current,
          focus: () => {
            returning.current = true;
            (element.current as HTMLElement | SVGElement | null)?.focus({ preventScroll: true });
            returning.current = false;
          },
          nameCut: () => {
            const el = latest.current.parts.name?.current;
            return el ? el.scrollWidth > el.clientWidth : false;
          },
        },
        { history: store, bubble, touch: touchParam },
      ),
  );
  const gesture = useDragGesture(control.drag);
  const [menu, setMenu] = useState<{ x: number; y: number; anchor: Element } | null>(null);

  useLayoutEffect(() => control.sync(spec.value), [control, spec.value]);
  useEffect(() => () => control.dispose(), [control]);

  // La rueda, sin React: él la escucha en pasivo y no deja parar el
  // desplazamiento, y el panel se iba con cada paso.
  const ref = useCallback(
    (el: Element | null) => {
      element.current = el;
      if (!el) return;
      const onWheel = (e: Event) => {
        e.preventDefault();
        control.onWheel(e as WheelEvent);
      };
      el.addEventListener('wheel', onWheel, { passive: false });
      return () => {
        element.current = null;
        el.removeEventListener('wheel', onWheel);
      };
    },
    [control],
  );

  const closeMenu = useCallback(() => setMenu(null), []);

  return {
    position: spec.toPosition(spec.value),
    text: spec.format(spec.value),
    edit: () => control.edit(),
    props: {
      ref,
      ...dragProps(gesture),
      onDoubleClick: () => control.toFactory(),
      onKeyDown: (e) => control.onKeyDown(e),
      onPointerEnter: (e) => control.onPointerEnter(e),
      onPointerLeave: () => control.onPointerLeave(),
      onFocus: (e) =>
        control.onFocus({ visible: e.currentTarget.matches(':focus-visible'), returning: returning.current }),
      onBlur: () => control.onBlur(),
      onContextMenu: (e) => {
        e.preventDefault();
        e.stopPropagation();
        bubble.dismiss();
        // Sin recortar a mano: MenuPortal lo mide y lo mete dentro de SU ventana.
        setMenu({ x: e.clientX, y: e.clientY, anchor: e.currentTarget });
      },
    },
    menu: menu && (
      <ParamMenu
        value={{
          // Cuando el menú ya se cerró: al cerrarse devuelve el foco al mando, y se lo quitaría al campo.
          type: () => setTimeout(() => control.edit()),
          reset: spec.factory === undefined ? undefined : () => control.toFactory(),
          copy: () => control.copy(),
          paste: control.canPaste() ? () => control.paste() : undefined,
        }}
        target={spec.paramRef}
        x={menu.x}
        y={menu.y}
        anchor={menu.anchor}
        onClose={closeMenu}
      />
    ),
  };
}
