/**
 * Abrir y cerrar el panel «Escucharme en vivo» desde cualquier parte (el
 * transporte, el menú Grabar, la paleta, el panel del Autotune). Un solo
 * panel en toda la app: abrirlo otra vez solo lo trae, no lo duplica.
 */

import { create } from 'zustand';
import { listenThroughTrack } from '../state/input-monitor';

interface MonitorPanelState {
  open: boolean;
  /** Dónde abrirlo si el usuario aún no lo movió (FloatingPanel lo recuerda). */
  x: number;
  y: number;
}

export const useMonitorPanel = create<MonitorPanelState>(() => ({ open: false, x: 120, y: 80 }));

/** Abre el panel; `near` = el botón que lo abre (cae al lado). */
export function openMonitorPanel(near?: Element | null): void {
  const r = near?.getBoundingClientRect();
  useMonitorPanel.setState({ open: true, ...(r ? { x: r.left, y: r.bottom + 6 } : null) });
}

export function closeMonitorPanel(): void {
  useMonitorPanel.setState({ open: false });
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
