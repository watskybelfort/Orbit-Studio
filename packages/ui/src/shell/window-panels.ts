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
 * 3. antes de restaurar una ventana suelta (`state/detached.ts`), que nace sin
 *    estilos y los de un panel viajan con su código.
 *
 * Se importa el archivo del componente, no el `index.ts` de su carpeta: un
 * barril que otro módulo importe de forma estática arrastraría el panel de
 * vuelta al trozo inicial. Si algo más lo importa estático (Vite avisa), el
 * panel sigue funcionando igual, solo que sin partir.
 */

import { useRecorderStore } from '../state/recorder';
import { useUiStore, type WindowId } from '../state/ui';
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
