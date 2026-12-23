/**
 * Los paneles que se cargan aparte, y cuándo se precargan (`preloadable.tsx`).
 *
 * Los cuatro editores del flujo (Channel Rack, Playlist, Piano Roll y Mixer) van
 * en el trozo inicial: abren con el escritorio de fábrica o con un atajo. El
 * resto se pide:
 *
 * 1. cuando el equipo queda libre tras arrancar (`preloadPanels`), en el orden de
 *    abajo: lo que antes se abre al hacer un beat y grabar encima, primero;
 * 2. al señalar su botón o su entrada de menú (`preloadWindow`);
 * 3. al arrancar, lo primero, el de las que van a volver a salir (`preloadReturning`).
 *
 * Se importa el archivo del componente, no el `index.ts` de su carpeta: un
 * barril que otro módulo importe de forma estática arrastraría el panel de
 * vuelta al trozo inicial. Si algo más lo importa estático (Vite avisa), el
 * panel sigue funcionando igual, solo que sin partir.
 */

import { savedDetached } from '../state/detached';
import { useRecorderStore } from '../state/recorder';
import { useUiStore, type WindowId } from '../state/ui';
import { reopenedWindows } from '../state/workspace-memory';
import { preloadInIdle } from './preload-queue';
import { preloadable, type PreloadablePanel } from './preloadable';

export const SettingsPanel = preloadable(() => import('../settings/SettingsPanel'), 'SettingsPanel');
export const ExportPanel = preloadable(() => import('../export/ExportPanel'), 'ExportPanel');
export const CollabPanel = preloadable(() => import('../collab/CollabPanel'), 'CollabPanel');
export const ComposerPanel = preloadable(() => import('../composer/ComposerPanel'), 'ComposerPanel');
export const GraphEditor = preloadable(() => import('../editors/graph/GraphEditor'), 'GraphEditor');
export const StemsPanel = preloadable(() => import('../editors/stems/StemsPanel'), 'StemsPanel');
export const Prompter = preloadable(() => import('../editors/prompter/Prompter'), 'Prompter');
export const NovaPanel = preloadable(() => import('../editors/nova/NovaPanel'), 'NovaPanel');
export const PrismaPanel = preloadable(() => import('../editors/prisma/PrismaPanel'), 'PrismaPanel');
export const LiveView = preloadable(() => import('../editors/live/LiveView'), 'LiveView');
export const LfoPanel = preloadable(() => import('../editors/lfo/LfoPanel'), 'LfoPanel');
export const ProjectInfo = preloadable(() => import('../editors/project-info/ProjectInfo'), 'ProjectInfo');
export const HistoryPanel = preloadable(() => import('../editors/history/HistoryPanel'), 'HistoryPanel');
export const ScopePanel = preloadable(() => import('../scope/ScopePanel'), 'ScopePanel');
export const AutomationEditor = preloadable(() => import('../editors/automation/AutomationEditor'), 'AutomationEditor');
export const AudioEditor = preloadable(() => import('../editors/audio/AudioEditor'), 'AudioEditor');
export const ChannelEditor = preloadable(() => import('../editors/channel/ChannelEditor'), 'ChannelEditor');

/** Los de carga aparte, por ventana y en orden de precarga. */
const PANELS: Partial<Record<WindowId, PreloadablePanel>> = {
  channelEditor: ChannelEditor,
  audioEditor: AudioEditor,
  settings: SettingsPanel,
  export: ExportPanel,
  composer: ComposerPanel,
  automation: AutomationEditor,
  prompter: Prompter,
  nova: NovaPanel,
  prisma: PrismaPanel,
  graph: GraphEditor,
  lfo: LfoPanel,
  stems: StemsPanel,
  scope: ScopePanel,
  history: HistoryPanel,
  projectInfo: ProjectInfo,
  collab: CollabPanel,
  liveView: LiveView,
};

/** Pide ya el código de una ventana. No falla: si no llega, lo dirá ella al abrirse. */
export async function preloadWindow(id: WindowId): Promise<void> {
  await PANELS[id]?.preload().catch(() => undefined);
}

/** El escritorio no se queda esperando a un archivo que no llega: ya lo dirá su ventana. */
const MAX_WAIT_MS = 1000;

/**
 * Pide el de las ventanas que van a volver a salir, dentro o fuera, y avisa cuando
 * está. Va a la vez que la ventana nativa toma su tamaño, así que apenas retrasa.
 */
export async function preloadReturning(preload: (id: WindowId) => Promise<void> = preloadWindow): Promise<void> {
  const settings = await window.orbit?.settings.get().catch(() => undefined);
  if (!settings) return;
  const ids = new Set([...reopenedWindows(settings), ...savedDetached(settings)]);
  const limit = new Promise((done) => setTimeout(done, MAX_WAIT_MS));
  await Promise.race([Promise.all([...ids].map(preload)), limit]);
}

/** Pide el de todas, sin estorbar. Se llama una vez, con el escritorio ya puesto. */
export function preloadPanels(): void {
  preloadInIdle(
    Object.values(PANELS).map((panel) => panel.preload),
    {
      busy: () => useUiStore.getState().playing || useRecorderStore.getState().phase !== 'idle',
      idle: (run) => void requestIdleCallback(run),
      later: (run) => void setTimeout(run, 2000),
    },
  );
}
