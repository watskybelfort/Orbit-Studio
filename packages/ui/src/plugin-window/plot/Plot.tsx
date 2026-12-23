/**
 * Las piezas de una gráfica que se toca: el marco que se mide, la rejilla y los nodos.
 * Las cuentas van aparte (`axes.ts`, `node-drag.ts`) y las curvas, en `curves/`.
 *
 * Lo que se mueve con el audio va en un lienzo debajo (`PlotSpectrum`, `PlotHistory`);
 * la curva, los nodos y las letras, en SVG encima, que solo cambian con un valor.
 *
 * Un nodo se arrastra, se gira con la rueda y se lleva con las flechas; doble clic o
 * Supr lo devuelven a fábrica y el clic derecho abre su menú. Un clic en vacío coge el
 * más cercano.
 */

import {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react';
import { paramLabel, paramStep, type ParamSpec } from '@orbit/core';
import { store } from '../../state/app';
import { touchParam } from '../../state/param-touch';
import type { Size } from '../../widgets/floating-place';
import { ParamMenu, type NamedTarget } from '../../widgets/ParamMenu';
import { fromPosition, toPosition } from '../../widgets/knob-scale';
import type { SlotControls } from '../controls';
import { beginNodeDrag, moveNode, nudge, type NodeDrag, type NodeSide, type NodeSides } from './node-drag';
import { toUnit } from './axes';
import './plot.css';

interface Grabbable {
  at: () => { x: number; y: number };
  grab: (e: ReactPointerEvent) => void;
}

const PlotNodes = createContext<{ size: Size; nodes: Map<string, Grabbable> } | null>(null);

export interface PlotProps {
  /** Qué dibuja, para el lector de pantalla. */
  label: string;
  /** El lienzo con lo que se mueve, debajo. */
  live?: ReactNode;
  children: (size: Size) => ReactNode;
}

export function Plot({ label, live, children }: PlotProps) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [nodes] = useState(() => new Map<string, Grabbable>());
  const shared = useMemo(() => ({ size, nodes }), [size, nodes]);

  useLayoutEffect(() => {
    const el = root.current!;
    const view = (el.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
    const measure = () => setSize((was) => (was.w === el.clientWidth && was.h === el.clientHeight ? was : { w: el.clientWidth, h: el.clientHeight }));
    const observer = new view.ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const grabNearest = (e: ReactPointerEvent<SVGSVGElement>): void => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    const near = [...nodes.values()]
      .map((node) => ({ node, d: Math.hypot(node.at().x - (e.clientX - r.left), node.at().y - (e.clientY - r.top)) }))
      .sort((a, b) => a.d - b.d)[0];
    near?.node.grab(e);
  };

  return (
    <div className="plot" ref={root}>
      {live}
      <PlotNodes value={shared}>
        {size.w > 0 && size.h > 0 && (
          <svg className="plot-svg" width={size.w} height={size.h} role="group" aria-label={label} onPointerDown={grabNearest}>
            {children(size)}
          </svg>
        )}
      </PlotNodes>
    </div>
  );
}

export interface Mark {
  /** Sitio, 0..1. */
  at: number;
  label?: string;
  /** La línea donde no pasa nada. */
  strong?: boolean;
}

/** Líneas finas con su cifra: `x` de izquierda a derecha, `y` de abajo arriba. */
export function PlotGrid({ size: { w, h }, x = [], y = [] }: { size: Size; x?: readonly Mark[]; y?: readonly Mark[] }) {
  return (
    <g className="plot-grid" aria-hidden="true">
      {x.map((m) => {
        const at = Math.round(m.at * w) + 0.5;
        return (
          <g key={m.at}>
            <line x1={at} x2={at} y1={0} y2={h} data-strong={m.strong || undefined} />
            {m.label && <text x={at + 4} y={h - 5}>{m.label}</text>}
          </g>
        );
      })}
      {y.map((m) => {
        const at = Math.round((1 - m.at) * h) + 0.5;
        return (
          <g key={m.at}>
            <line x1={0} x2={w} y1={at} y2={at} data-strong={m.strong || undefined} />
            {m.label && <text x={5} y={at - 4}>{m.label}</text>}
          </g>
        );
      })}
    </g>
  );
}

const EDGE = 11;

export interface PlotNodeProps {
  controls: SlotControls;
  /** «Medios». */
  name: string;
  /** Todo lo suyo en una línea: «2,80 kHz (Fa7) · −3,0 dB · Q 1,1». */
  text: string;
  /** Qué mueve cada eje. Sin uno, se queda en el sitio de `at`. */
  x?: NodeSide;
  y?: NodeSide;
  /** Su sitio, 0..1, en el eje que no mueve nada. */
  at?: { x?: number; y?: number };
  /** El tercer valor: rueda, RePág y AvPág. */
  third?: string;
  /** `line`: una línea de lado a lado (un umbral), con el nodo encima. */
  shape?: 'dot' | 'line';
  /** No está haciendo nada. */
  off?: boolean;
  /** Lo que lleva dentro: su número. */
  badge?: string;
  selected?: boolean;
  onSelect?: () => void;
}

export function PlotNode({ controls, name, text, x, y, at, third, shape = 'dot', off, badge, selected, onSelect }: PlotNodeProps) {
  const { size, nodes } = useContext(PlotNodes)!;
  const id = useId();
  const el = useRef<SVGGElement | null>(null);
  const drag = useRef<{ pointer: number; x: number; y: number; state: NodeDrag } | null>(null);
  const [over, setOver] = useState(false);
  const [held, setHeld] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const sides: NodeSides = { ...(x ? { x } : null), ...(y ? { y } : null) };
  const place = (side: NodeSide | undefined, fixed: number | undefined): number =>
    Math.min(1, Math.max(0, side ? toUnit(side.axis, controls.get(side.key)) : (fixed ?? 0.5)));
  // En un extremo se queda entero dentro: un corte abierto está justo en el borde.
  const inside = (v: number, max: number): number => Math.min(Math.max(v, EDGE), max - EDGE);
  const px = { x: inside(place(x, at?.x) * size.w, size.w), y: inside((1 - place(y, at?.y)) * size.h, size.h) };

  const change = (values: Record<string, number>): void => {
    controls.set(values, name);
    const ref = controls.ref((y ?? x)?.key ?? '');
    if (ref) touchParam(ref);
  };

  const factory = (): void =>
    change(Object.fromEntries([x?.key, y?.key, third].flatMap((key) => {
      const spec = key === undefined ? undefined : controls.spec(key);
      return spec ? [[spec.key, spec.default]] : [];
    })));

  const turn = (by: number, fine: boolean): void => {
    const spec = third === undefined ? undefined : controls.spec(third);
    if (spec) change({ [spec.key]: turned(spec, controls.get(spec.key), by, fine) });
  };

  const begin = (e: ReactPointerEvent): void => {
    const g = el.current!;
    e.preventDefault();
    g.setPointerCapture(e.pointerId);
    (g as SVGGElement & { focus(o: object): void }).focus({ preventScroll: true, focusVisible: false });
    drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, state: beginNodeDrag(sides, controls.get) };
    store.beginGesture();
    setHeld(true);
    onSelect?.();
  };

  const end = (): void => {
    if (!drag.current) return;
    drag.current = null;
    store.endGesture();
    setHeld(false);
  };

  // Si se va a medio arrastre, Deshacer no se queda abierto.
  useEffect(() => () => {
    if (drag.current) store.endGesture();
    drag.current = null;
  }, []);

  const latest = useRef({ px, begin, turn });
  latest.current = { px, begin, turn };
  useEffect(() => {
    nodes.set(id, { at: () => latest.current.px, grab: (e) => latest.current.begin(e) });
    return () => void nodes.delete(id);
  }, [nodes, id]);

  // La rueda, sin React: él la escucha en pasivo y no deja parar el desplazamiento.
  const attach = useCallback((g: SVGGElement | null) => {
    el.current = g;
    if (!g) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      latest.current.turn(e.deltaY < 0 ? 1 : -1, e.shiftKey);
    };
    g.addEventListener('wheel', onWheel, { passive: false });
    return () => g.removeEventListener('wheel', onWheel);
  }, []);

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const arrows: Record<string, () => void> = {
      ArrowLeft: () => x && change({ [x.key]: nudge(x, controls.get(x.key), -1, e.shiftKey) }),
      ArrowRight: () => x && change({ [x.key]: nudge(x, controls.get(x.key), 1, e.shiftKey) }),
      ArrowUp: () => y && change({ [y.key]: nudge(y, controls.get(y.key), 1, e.shiftKey) }),
      ArrowDown: () => y && change({ [y.key]: nudge(y, controls.get(y.key), -1, e.shiftKey) }),
      PageUp: () => turn(1, e.shiftKey),
      PageDown: () => turn(-1, e.shiftKey),
      Delete: factory,
    };
    const act = arrows[e.key];
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };

  const main = (y ?? x)!;
  const now = controls.get(main.key);
  return (
    <>
      <g
        ref={attach}
        className="plot-node"
        data-shape={shape}
        data-off={off || undefined}
        data-selected={selected || undefined}
        data-held={held || undefined}
        role="slider"
        tabIndex={0}
        aria-label={name}
        aria-valuemin={Math.min(main.spec.min, now)}
        aria-valuemax={Math.max(main.spec.max, now)}
        aria-valuenow={now}
        aria-valuetext={text}
        aria-orientation={y ? 'vertical' : 'horizontal'}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button === 0) begin(e);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.pointer) return;
          const next = moveNode(d.state, sides, size, { dx: e.clientX - d.x, dy: e.clientY - d.y, fine: e.shiftKey, alt: e.altKey });
          // Un clic que no se mueve no cambia nada.
          if (e.clientX === d.x && e.clientY === d.y) return;
          drag.current = { ...d, x: e.clientX, y: e.clientY, state: next.drag };
          change(next.values);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onPointerEnter={() => setOver(true)}
        onPointerLeave={() => setOver(false)}
        onFocus={() => onSelect?.()}
        onDoubleClick={factory}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {shape === 'line' && <line className="plot-node-line" x1={0} x2={size.w} y1={px.y} y2={px.y} />}
        {shape === 'line' && <rect className="plot-hit" x={0} y={px.y - 8} width={size.w} height={16} />}
        <g className="plot-node-dot" style={{ transform: `translate(${px.x}px, ${px.y}px)` }}>
          <circle className="plot-hit" r={14} />
          <circle className="plot-dot" r={badge ? 9 : 7} />
          {badge && <text className="plot-badge" y={3.5}>{badge}</text>}
        </g>
      </g>
      {(over || held) && <PlotTip size={size} x={px.x} y={px.y} text={`${name} · ${text}`} />}
      {menu && (
        <ParamMenu value={{ reset: factory }} targets={nodeTargets(controls, [x?.key, y?.key])} x={menu.x} y={menu.y} anchor={el.current} onClose={() => setMenu(null)} />
      )}
    </>
  );
}

/** Lo que mueve el nodo, cada cosa con su nombre: primero lo de lado a lado. */
export function nodeTargets(controls: Pick<SlotControls, 'spec' | 'ref'>, keys: readonly (string | undefined)[]): NamedTarget[] {
  return keys.flatMap((key) => {
    const spec = key === undefined ? undefined : controls.spec(key);
    const target = spec && controls.ref(spec.key);
    return target ? [{ name: paramLabel(spec.label), target }] : [];
  });
}

/** Su cifra, encima del nodo, o debajo si arriba no cabe. */
function PlotTip({ size, x, y, text }: { size: Size; x: number; y: number; text: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const [half, setHalf] = useState(0);
  useLayoutEffect(() => setHalf(el.current!.offsetWidth / 2), [text]);
  const center = Math.min(Math.max(x, half + 4), Math.max(half + 4, size.w - half - 4));
  return (
    <foreignObject className="plot-tip" x={0} y={y < 48 ? y + 16 : y - 44} width={size.w} height={26}>
      <span className="plot-tip-text" ref={el} style={{ left: center }}>{text}</span>
    </foreignObject>
  );
}

/** Un paso de la rueda: el 2 % de su recorrido, o la opción de al lado. */
function turned(spec: ParamSpec, value: number, by: number, fine: boolean): number {
  const curve = spec.curve ?? 'lin';
  const whole = spec.options ? 1 : paramStep(spec);
  const next = whole
    ? value + by * whole
    : fromPosition(toPosition(value, spec.min, spec.max, curve) + by * (fine ? 0.004 : 0.02), spec.min, spec.max, curve);
  return Math.min(spec.max, Math.max(spec.min, whole ? Math.round(next) : Number(next.toPrecision(3))));
}
