import { tr } from '@orbit/core';
import { useRef, useState } from 'react';
import { LAYOUT_PRESETS, applyPreset } from '../state/layouts';
import { useDetachedStore } from '../state/detached';
import { useUiStore, type WindowId } from '../state/ui';
import { StudioGuide } from './StudioGuide';
import { openStartScreen } from './start-flow';
import './studio-guide.css';

/** Cerrar todos los editores deja un punto de partida, no un escritorio muerto. */
export function WorkspaceWelcome() {
  const visible = useUiStore((s) => (Object.keys(s.windows) as WindowId[]).filter((id) => s.windows[id].open).join(','));
  const detached = useDetachedStore((s) => s.detached);
  const [guideOpen, setGuideOpen] = useState(false);
  const guideTrigger = useRef<HTMLButtonElement>(null);
  const hasInternalWindow = visible.split(',').some((id) => id && !detached[id as WindowId]);
  if (hasInternalWindow) return null;
  return (
    <section className="workspace-welcome" aria-label={tr('Inicio del espacio de trabajo', 'Workspace start')}>
      <span className="studio-guide__eyebrow">Orbit Studio</span>
      <h1>{tr('Tu espacio para crear', 'Your space to create')}</h1>
      <p>{tr('Abre una herramienta desde la barra o elige una distribución para el siguiente paso de tu proyecto.', 'Open a tool from the bar or pick a layout for the next step of your project.')}</p>
      <div className="workspace-welcome__layouts">
        {LAYOUT_PRESETS.map((preset) => (
          <button key={preset.id} onClick={() => applyPreset(preset.id)}><strong>{preset.name}</strong><span>{preset.hint}</span></button>
        ))}
      </div>
      <div className="workspace-welcome__actions">
        <button className="tbtn" onClick={openStartScreen}>{tr('Empezar un proyecto…', 'Start a project…')}</button>
        <button ref={guideTrigger} className="tbtn" onClick={() => setGuideOpen(true)}>{tr('Ver la guía del estudio', 'View the studio guide')}</button>
      </div>
      <p className="workspace-welcome__hint">{tr('Ctrl+K busca cualquier acción · F1 abre los atajos', 'Ctrl+K finds any action · F1 opens the shortcuts')}</p>
      {guideOpen && <StudioGuide onClose={() => setGuideOpen(false)} returnFocusTo={guideTrigger.current} />}
    </section>
  );
}
