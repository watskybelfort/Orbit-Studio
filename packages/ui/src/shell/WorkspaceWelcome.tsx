import { tr } from '@orbit/core';
import { useRef, useState } from 'react';
import { Button } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import { Emblema } from '../marca';
import { LAYOUT_PRESETS, applyPreset } from '../state/layouts';
import { useDetachedStore } from '../state/detached';
import { useUiStore, type WindowId } from '../state/ui';
import { DESK, deskPreview } from './desk-preview';
import { StudioGuide } from './StudioGuide';
import { openStartScreen } from './start-flow';
import './studio-guide.css';

/** Cerrar todos los editores deja un punto de partida, no un escritorio muerto. */
export function WorkspaceWelcome() {
  const visible = useUiStore((s) => (Object.keys(s.windows) as WindowId[]).filter((id) => s.windows[id].open).join(','));
  const detached = useDetachedStore((s) => s.detached);
  const soft = useUiStyle() === 'soft';
  const [guideOpen, setGuideOpen] = useState(false);
  const guideTrigger = useRef<HTMLButtonElement>(null);
  const hasInternalWindow = visible.split(',').some((id) => id && !detached[id as WindowId]);
  if (hasInternalWindow) return null;
  return (
    <section className="workspace-welcome" aria-label={tr('Inicio del espacio de trabajo', 'Workspace start')}>
      {soft ? <Emblema size={48} /> : <span className="studio-guide__eyebrow">Orbit Studio</span>}
      <h1>{tr('Tu espacio para crear', 'Your space to create')}</h1>
      <p>{tr('Abre una herramienta desde la barra o elige una distribución para el siguiente paso de tu proyecto.', 'Open a tool from the bar or pick a layout for the next step of your project.')}</p>
      <div className={soft ? 'desk-grid' : 'workspace-welcome__layouts'}>
        {LAYOUT_PRESETS.filter((preset) => !preset.variant).map((preset) =>
          soft ? (
            <button key={preset.id} type="button" className="o-card" title={preset.hint} onClick={() => applyPreset(preset.id)}>
              <svg viewBox={`0 0 ${DESK.w} ${DESK.h}`} aria-hidden="true">
                {deskPreview(preset).map((r, i) => <rect key={i} {...r} rx={2} />)}
              </svg>
              <span className="o-card__name">{preset.name}</span>
            </button>
          ) : (
            <button key={preset.id} onClick={() => applyPreset(preset.id)}><strong>{preset.name}</strong><span>{preset.hint}</span></button>
          ),
        )}
      </div>
      <div className="workspace-welcome__actions">
        <Button look="fill" size="lg" classic="tbtn" onClick={openStartScreen}>{tr('Empezar un proyecto…', 'Start a project…')}</Button>
        <Button ref={guideTrigger} size="lg" classic="tbtn" onClick={() => setGuideOpen(true)}>{tr('Ver la guía del estudio', 'View the studio guide')}</Button>
      </div>
      <p className="workspace-welcome__hint">{tr('Ctrl+K busca cualquier acción · F1 abre los atajos', 'Ctrl+K finds any action · F1 opens the shortcuts')}</p>
      {guideOpen && <StudioGuide onClose={() => setGuideOpen(false)} returnFocusTo={guideTrigger.current} />}
    </section>
  );
}
