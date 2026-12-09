/**
 * Área de trabajo: aloja las ventanas internas de los editores.
 *
 * El título de cada ventana sale del catálogo (`windowName`): el mismo nombre
 * que el menú Ver, la barra de editores, la paleta y la guía.
 */

import { InternalWindow } from './InternalWindow';
import { WorkspaceArea } from './WorkspaceArea';
import { WorkspaceWelcome } from './WorkspaceWelcome';
import { PRESET_EDITOR_MINIMUMS as MINIMUMS } from './window-bounds';
import { windowName } from './window-catalog';
import { CollabPanel } from '../collab';
import { AudioEditor } from '../editors/audio';
import { AutomationEditor } from '../editors/automation';
import { ChannelRack } from '../editors/rack';
import { ChannelEditor } from '../editors/channel';
import { NovaPanel } from '../editors/nova';
import { PrismaPanel } from '../editors/prisma';
import { HistoryPanel } from '../editors/history';
import { LfoPanel } from '../editors/lfo';
import { ProjectInfo } from '../editors/project-info';
import { ComposerPanel } from '../composer/ComposerPanel';
import { Prompter } from '../editors/prompter';
import { StemsPanel } from '../editors/stems';
import { LiveView } from '../editors/live';
import { PianoRoll } from '../editors/pianoroll';
import { Mixer } from '../editors/mixer';
import { Playlist } from '../editors/playlist';
import { GraphEditor } from '../editors/graph';
import { ExportPanel } from '../export';
import { ScopePanel } from '../scope';
import { SettingsPanel } from '../settings/SettingsPanel';
import './shell.css';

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
