/**
 * Área de trabajo: aloja las ventanas internas de los editores.
 *
 * El título de cada ventana sale del catálogo (`windowName`): el mismo nombre
 * que el menú Ver, la barra de editores, la paleta y la guía.
 */

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { InternalWindow } from './InternalWindow';
import { WorkspaceArea } from './WorkspaceArea';
import { WorkspaceWelcome } from './WorkspaceWelcome';
import { PRESET_EDITOR_MINIMUMS as MINIMUMS } from './window-bounds';
import { windowName } from './window-catalog';
import { ChannelRack } from '../editors/rack';
import { PianoRoll } from '../editors/pianoroll';
import { Mixer } from '../editors/mixer';
import { Playlist } from '../editors/playlist';
import './shell.css';

/**
 * Carga perezosa de un panel (H4 de la auditoría 2026-12-17): el renderer era
 * UN chunk y se evaluaban al arrancar Ajustes, Exportar, la Sala, el
 * Compositor, Prisma… aunque `InternalWindow` no los pinte mientras están
 * cerrados. Con `lazy`, su código se pide la primera vez que se abre la
 * ventana (`InternalWindow` pone el `Suspense`). Los cuatro editores del
 * flujo (rack, Playlist, Piano Roll, Mixer) siguen en el chunk inicial: abren
 * en el escritorio de fábrica o con un atajo, y no deben parpadear.
 *
 * Se importa el archivo del componente, no el `index.ts` de su carpeta: un
 * barril que otro módulo importa de forma estática arrastraría el panel de
 * vuelta al chunk inicial. Si algo más lo importa estático (Vite avisa), el
 * panel sigue funcionando igual, solo que sin partir.
 */
function lazyPanel<K extends string>(
  load: () => Promise<Record<K, ComponentType>>,
  name: K,
): LazyExoticComponent<ComponentType> {
  return lazy(async () => {
    const module = await load();
    const panel: ComponentType = module[name];
    return { default: panel };
  });
}

const SettingsPanel = lazyPanel(() => import('../settings/SettingsPanel'), 'SettingsPanel');
const ExportPanel = lazyPanel(() => import('../export/ExportPanel'), 'ExportPanel');
const CollabPanel = lazyPanel(() => import('../collab/CollabPanel'), 'CollabPanel');
const ComposerPanel = lazyPanel(() => import('../composer/ComposerPanel'), 'ComposerPanel');
const GraphEditor = lazyPanel(() => import('../editors/graph/GraphEditor'), 'GraphEditor');
const StemsPanel = lazyPanel(() => import('../editors/stems/StemsPanel'), 'StemsPanel');
const Prompter = lazyPanel(() => import('../editors/prompter/Prompter'), 'Prompter');
const NovaPanel = lazyPanel(() => import('../editors/nova/NovaPanel'), 'NovaPanel');
const PrismaPanel = lazyPanel(() => import('../editors/prisma/PrismaPanel'), 'PrismaPanel');
const LiveView = lazyPanel(() => import('../editors/live/LiveView'), 'LiveView');
const LfoPanel = lazyPanel(() => import('../editors/lfo/LfoPanel'), 'LfoPanel');
const ProjectInfo = lazyPanel(() => import('../editors/project-info/ProjectInfo'), 'ProjectInfo');
const HistoryPanel = lazyPanel(() => import('../editors/history/HistoryPanel'), 'HistoryPanel');
const ScopePanel = lazyPanel(() => import('../scope/ScopePanel'), 'ScopePanel');
const AutomationEditor = lazyPanel(() => import('../editors/automation/AutomationEditor'), 'AutomationEditor');
const AudioEditor = lazyPanel(() => import('../editors/audio/AudioEditor'), 'AudioEditor');
const ChannelEditor = lazyPanel(() => import('../editors/channel/ChannelEditor'), 'ChannelEditor');

export function Workspace() {
  return (
    <WorkspaceArea>
      <WorkspaceWelcome />
      <InternalWindow id="channelRack" title={windowName('channelRack')} minW={MINIMUMS.channelRack.w} minH={MINIMUMS.channelRack.h}>
        <ChannelRack />
      </InternalWindow>
      <InternalWindow id="playlist" title={windowName('playlist')} minW={MINIMUMS.playlist.w} minH={MINIMUMS.playlist.h}>
        <Playlist />
      </InternalWindow>
      <InternalWindow id="pianoRoll" title={windowName('pianoRoll')} minW={MINIMUMS.pianoRoll.w} minH={MINIMUMS.pianoRoll.h}>
        <PianoRoll />
      </InternalWindow>
      <InternalWindow id="mixer" title={windowName('mixer')} minW={MINIMUMS.mixer.w} minH={MINIMUMS.mixer.h}>
        <Mixer />
      </InternalWindow>
      <InternalWindow id="settings" title={windowName('settings')}>
        <SettingsPanel />
      </InternalWindow>
      <InternalWindow id="export" title={windowName('export')} minW={380}>
        <ExportPanel />
      </InternalWindow>
      <InternalWindow id="collab" title={windowName('collab')} minW={380}>
        <CollabPanel />
      </InternalWindow>
      <InternalWindow id="automation" title={windowName('automation')} minW={520}>
        <AutomationEditor />
      </InternalWindow>
      <InternalWindow id="lfo" title={windowName('lfo')} minW={520} minH={200}>
        <LfoPanel />
      </InternalWindow>
      <InternalWindow id="nova" title={windowName('nova')} minW={560} minH={340}>
        <NovaPanel />
      </InternalWindow>
      <InternalWindow id="prisma" title={windowName('prisma')} minW={720} minH={460}>
        <PrismaPanel />
      </InternalWindow>
      <InternalWindow id="channelEditor" title={windowName('channelEditor')} minW={560} minH={360}>
        <ChannelEditor />
      </InternalWindow>
      <InternalWindow id="history" title={windowName('history')} minW={360} minH={260}>
        <HistoryPanel />
      </InternalWindow>
      <InternalWindow id="composer" title={windowName('composer')} minW={460} minH={420}>
        <ComposerPanel />
      </InternalWindow>
      <InternalWindow id="prompter" title={windowName('prompter')} minW={360} minH={280}>
        <Prompter />
      </InternalWindow>
      <InternalWindow id="stems" title={windowName('stems')} minW={380} minH={360}>
        <StemsPanel />
      </InternalWindow>
      <InternalWindow id="projectInfo" title={windowName('projectInfo')} minW={380} minH={300}>
        <ProjectInfo />
      </InternalWindow>
      <InternalWindow id="scope" title={windowName('scope')} minW={360} minH={240}>
        <ScopePanel />
      </InternalWindow>
      <InternalWindow id="audioEditor" title={windowName('audioEditor')} minW={480} minH={240}>
        <AudioEditor />
      </InternalWindow>
      <InternalWindow id="liveView" title={windowName('liveView')} minW={360} minH={260}>
        <LiveView />
      </InternalWindow>
      <InternalWindow id="graph" title={windowName('graph')} minW={520} minH={320}>
        <GraphEditor />
      </InternalWindow>
    </WorkspaceArea>
  );
}
