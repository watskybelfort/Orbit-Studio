/**
 * Las acciones de lo elegido, en una cápsula sobre el lienzo (DIS-34 en el Piano Roll y
 * DIS-20 en la Playlist). Va abajo; si ahí debajo hay algo elegido, sube.
 */

import type { ReactNode } from 'react';
import { tr } from '@orbit/core';
import './selection-bar.css';

/** Lo que ocupa con su aire. */
const REACH = 56;

/** Arriba solo si abajo taparía algo elegido y arriba no. `spans`: de arriba abajo, en px del lienzo. */
export function dockSide(spans: readonly { top: number; bottom: number }[], top: number, bottom: number): 'top' | 'bottom' {
  const covers = (from: number, to: number) => spans.some((s) => s.bottom > from && s.top < to);
  return covers(bottom - REACH, bottom) && !covers(top, top + REACH) ? 'top' : 'bottom';
}

export interface SelectionBarProps {
  /** «3 notas». */
  count: string;
  side: 'top' | 'bottom';
  /** Lo que hay encima o debajo en el lienzo y no se tapa: la regla, el carril de fuerza. */
  inset?: number;
  onClear: () => void;
  children: ReactNode;
}

export function SelectionBar({ count, side, inset = 0, onClear, children }: SelectionBarProps) {
  return (
    <div className="sel-bar popup" role="toolbar" aria-label={count} data-side={side} style={{ [side]: inset + 8 }}>
      <span className="sel-bar__count">{count}</span>
      {children}
      <button type="button" className="sel-bar__clear" onClick={onClear} aria-label={tr('Soltar la selección', 'Clear the selection')} title={tr('Soltar la selección (Esc)', 'Clear the selection (Esc)')}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7m0-7l-7 7" /></svg>
      </button>
    </div>
  );
}
