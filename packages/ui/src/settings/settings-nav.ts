/**
 * Abrir Ajustes ya en una sección concreta desde otra parte de la app (la
 * ventana de stems manda a «IA local» cuando falta el modelo).
 *
 * Es un pedido de un solo uso: `SettingsPanel` lo lee, cambia de sección y lo
 * consume. Si se quedara puesto, abrir Ajustes más tarde desde el menú
 * volvería a caer en la misma sección sin que nadie lo pidiera.
 */

import { create } from 'zustand';
import { useUiStore } from '../state/ui';
import type { SettingsSectionId } from './settings-catalog';

interface SettingsNavState {
  /** Sección pedida y aún no atendida por el panel. */
  requested: SettingsSectionId | null;
}

export const useSettingsNav = create<SettingsNavState>(() => ({ requested: null }));

/** Abre (o trae al frente) la ventana de Ajustes en la sección `id`. */
export function openSettingsSection(id: SettingsSectionId): void {
  useSettingsNav.setState({ requested: id });
  useUiStore.getState().openWindow('settings');
}

/** El panel ya cambió de sección: el pedido no vuelve a aplicarse. */
export function consumeSettingsRequest(): void {
  useSettingsNav.setState({ requested: null });
}
