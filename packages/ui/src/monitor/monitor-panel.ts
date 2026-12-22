/**
 * Abrir y cerrar el panel «Escucharme en vivo» desde cualquier parte (el
 * transporte, el menú Grabar, la paleta, el panel del Autotune). Un solo
 * panel en toda la app: abrirlo otra vez solo lo trae, no lo duplica.
 */

import { create } from 'zustand';
import type { SlotAddress } from '../editors/autotune/autotune-actions';
import { listenThroughTrack } from '../state/input-monitor';

interface MonitorPanelState {
  open: boolean;
  /** Dónde abrirlo si el usuario aún no lo movió (FloatingPanel lo recuerda). */
  x: number;
  y: number;
  /** El Autotune abierto entero desde aquí («Ajustes avanzados…»), o null. */
  tune: (TuneSlot & { x: number; y: number }) | null;
}

/** El Autotune de la voz: siempre en una pista del mixer. */
export type TuneSlot = Extract<SlotAddress, { trackIndex: number }>;

export const useMonitorPanel = create<MonitorPanelState>(() => ({ open: false, x: 120, y: 80, tune: null }));

/** Abre el panel; `near` = el botón que lo abre (cae al lado). */
export function openMonitorPanel(near?: Element | null): void {
  const r = near?.getBoundingClientRect();
  useMonitorPanel.setState({ open: true, ...(r ? { x: r.left, y: r.bottom + 6 } : null) });
}

/** Lo deja a la vista donde estuviera, sin moverlo. */
export function showMonitorPanel(): void {
  useMonitorPanel.setState({ open: true });
}

export function closeMonitorPanel(): void {
  useMonitorPanel.setState({ open: false });
}

/** Abre el panel entero de ese Autotune, al lado del botón. */
export function openTunePanel({ chain, trackIndex, slotIndex }: TuneSlot, near: Element): void {
  const r = near.getBoundingClientRect();
  useMonitorPanel.setState({ tune: { chain, trackIndex, slotIndex, x: r.right + 24, y: 80 } });
}

export function closeTunePanel(): void {
  useMonitorPanel.setState({ tune: null });
}

export function toggleMonitorPanel(near?: Element | null): void {
  if (useMonitorPanel.getState().open) closeMonitorPanel();
  else openMonitorPanel(near);
}

/**
 * «Escucharme con este Autotune»: te oyes por la pista del Autotune y el panel
 * se abre para que veas por dónde entras y sales.
 */
export async function listenWithTrack(trackIndex: number, near?: Element | null): Promise<void> {
  await listenThroughTrack(trackIndex);
  openMonitorPanel(near);
}
