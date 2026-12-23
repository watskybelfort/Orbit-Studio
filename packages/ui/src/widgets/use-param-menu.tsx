/**
 * El menú del clic derecho para lo que se ELIGE (una lista, un segmentado): volver al de fábrica y, si se automatiza, su
 * clip, su LFO y su mando MIDI, como en las perillas (DSP-33).
 *
 * Una perilla no usa esto: `useValueControl` lleva el suyo, con escribir, copiar y pegar.
 */

import { useState, type MouseEvent, type ReactNode } from 'react';
import { isAutomatableParamRef, type ParamRef } from '@orbit/core';
import { store } from '../state/app';
import { ParamMenu } from './ParamMenu';

export function useParamMenu(target: ParamRef | undefined, reset: () => void): { onContextMenu: (e: MouseEvent) => void; menu: ReactNode } {
  const [at, setAt] = useState<{ x: number; y: number; anchor: Element } | null>(null);
  return {
    onContextMenu: (e) => {
      e.preventDefault();
      e.stopPropagation();
      setAt({ x: e.clientX, y: e.clientY, anchor: e.currentTarget });
    },
    menu: at && (
      <ParamMenu
        value={{ reset }}
        // Lo que solo se lee al empezar la nota (los grupos de corte, el modo de voces) no lleva curva.
        target={target && isAutomatableParamRef(target, store.project) ? target : undefined}
        x={at.x}
        y={at.y}
        anchor={at.anchor}
        onClose={() => setAt(null)}
      />
    ),
  };
}
