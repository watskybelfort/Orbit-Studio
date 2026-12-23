/**
 * Pantalla de inicio: por dónde empezar, en una sola vista.
 *
 * Sale al arrancar con un proyecto vacío (nunca si se reabre el último ni
 * encima del cartel de Recuperar: lo decide `shouldShowStart`, en
 * start-flow.ts) y desde Ayuda → Pantalla de inicio o la paleta. Mientras se
 * elige, el escritorio de detrás queda con una sola ventana principal.
 *
 * Las acciones son las mismas funciones que la paleta y la Guía
 * (palette/default-commands.ts): aquí solo se dibujan y se cierran.
 */

import { tr } from '@orbit/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { IconChevron, IconClose, IconLayout, IconMic, IconOpen, IconPattern, IconPlaylist } from '../icons';
import { Button, ListButton, ListGroup, Sheet } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import { Emblema } from '../marca';
import { store } from '../state/app';
import { openProject, openRecentProject, useRecentProjects } from '../state/project-file';
import { allTemplates, useTemplates } from '../state/project-templates';
import { FACES_KEY, faceLabel, parseFaces, type Face } from '../state/recent-faces';
import { startFromTemplate, startNewBeat, startVoiceOverBeat } from '../palette/default-commands';
import {
  START_CHOICES,
  START_SCREEN_KEY,
  closeStartScreen,
  isProjectEmpty,
  parseStartScreenSetting,
  startRecents,
  startScreenStore,
  type StartChoiceId,
} from './start-flow';
import './studio-guide.css';

export function StartDialogHost() {
  const open = useStore(startScreenStore, (s) => s.open);
  return open ? <StartDialog onClose={closeStartScreen} /> : null;
}

const ICONS: Record<StartChoiceId, ReactNode> = {
  'grabar-voz': <IconMic size={18} />,
  'nuevo-beat': <IconPattern size={18} />,
  plantilla: <IconLayout size={18} />,
  abrir: <IconOpen size={18} />,
};

/** El arreglo en pequeño, con los colores de sus clips. Si no se sabe cómo es, un icono. */
function Cover({ face }: { face: Face | undefined }) {
  if (!face || face.bars.length === 0) return <span className="start-cover"><IconPlaylist size={18} /></span>;
  const rows = Math.max(...face.bars.map((b) => b[0])) + 1;
  return (
    <span className="start-cover">
      <svg viewBox={`0 0 100 ${rows}`} preserveAspectRatio="none" aria-hidden="true">
        {face.bars.map(([row, x, width, color], i) => (
          <rect key={i} x={x} y={row + 0.12} width={Math.max(1.5, width - 0.8)} height={0.76} style={color ? { fill: color } : undefined} />
        ))}
      </svg>
    </span>
  );
}

function StartDialog({ onClose }: { onClose: () => void }) {
  const soft = useUiStyle() === 'soft';
  const recents = startRecents(useRecentProjects((s) => s.list));
  // Las del usuario se leen de disco al abrir Archivo; aquí basta lo cargado.
  useTemplates((s) => s.userTemplates);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showAtStart, setShowAtStart] = useState(true);
  const [faces, setFaces] = useState<Record<string, Face>>({});

  useEffect(() => {
    void window.orbit?.settings
      .get()
      .then((settings) => {
        setShowAtStart(parseStartScreenSetting(settings[START_SCREEN_KEY]));
        setFaces(parseFaces(settings[FACES_KEY]));
      })
      .catch(() => undefined);
  }, []);

  // Preguntar qué vas a hacer sobra en cuanto hay algo hecho: lo compuso Claude
  // desde fuera o entró por una sala. Abierta con un proyecto a medias (Ayuda),
  // se queda.
  useEffect(() => {
    if (!isProjectEmpty(store.project)) return;
    return store.subscribe(() => {
      if (!isProjectEmpty(store.project)) onClose();
    });
  }, [onClose]);

  /** Cierra ANTES de la acción: los diálogos que abra (archivo, descartar) no pueden quedar debajo. */
  const run = (action: () => unknown) => {
    onClose();
    void action();
  };

  const choose = (id: StartChoiceId) => {
    if (id === 'plantilla') {
      setShowTemplates((v) => !v);
      return;
    }
    if (id === 'grabar-voz') run(startVoiceOverBeat);
    else if (id === 'nuevo-beat') run(startNewBeat);
    else run(openProject);
  };

  const toggleShowAtStart = () => {
    const next = !showAtStart;
    setShowAtStart(next);
    void window.orbit?.settings.set({ [START_SCREEN_KEY]: next });
  };

  const title = tr('¿Qué vas a hacer hoy?', 'What are you making today?');
  const again = (
    <label className="start-screen__again">
      <input type="checkbox" checked={showAtStart} onChange={toggleShowAtStart} />
      {tr('Mostrar al abrir Orbit con un proyecto vacío', 'Show when Orbit opens with an empty project')}
    </label>
  );
  const empty = (
    <Button look="plain" size="lg" classic="tbtn" onClick={onClose}>
      {tr('Empezar con el proyecto vacío', 'Start with the empty project')}
    </Button>
  );

  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      lead={<Emblema size={40} />}
      width={560}
      dismiss="explicit"
      closable
      start={again}
      actions={empty}
      classic={{
        dialog: 'studio-guide start-screen popup',
        head: (id) => (
          <header className="studio-guide__header">
            <div><span className="studio-guide__eyebrow">Orbit Studio</span><h2 id={id}>{title}</h2></div>
            <button className="studio-guide__close" onClick={onClose} aria-label={tr('Cerrar la pantalla de inicio', 'Close the start screen')}><IconClose className="glyph" size={16} /></button>
          </header>
        ),
      }}
    >
      {soft ? (
        <>
          <ListGroup>
            {START_CHOICES.map((choice, i) => [
              <ListButton
                key={choice.id}
                tile={<span className="start-icon">{ICONS[choice.id]}</span>}
                label={choice.title}
                detail={choice.text}
                data-autofocus={i === 0 ? 'quiet' : undefined}
                aria-expanded={choice.id === 'plantilla' ? showTemplates : undefined}
                value={choice.id === 'plantilla' && <span className="start-caret" data-open={showTemplates || undefined}><IconChevron size={14} /></span>}
                onClick={() => choose(choice.id)}
              />,
              choice.id === 'plantilla' && showTemplates && (
                <div key="plantillas" className="start-templates" role="group" aria-label={tr('Plantillas', 'Templates')}>
                  {allTemplates().map((template) => (
                    <ListButton
                      key={template.id}
                      label={template.name}
                      detail={template.description}
                      value={`${template.tempo} BPM`}
                      onClick={() => run(() => startFromTemplate(template.id))}
                    />
                  ))}
                </div>
              ),
            ])}
          </ListGroup>
          {recents.length > 0 && (
            <ListGroup title={tr('Recientes', 'Recent')}>
              {recents.map((recent) => (
                <ListButton
                  key={recent.path}
                  tile={<Cover face={faces[recent.path]} />}
                  label={recent.name.replace(/\.orbit$/i, '')}
                  detail={faces[recent.path] && faceLabel(faces[recent.path]!)}
                  title={recent.path}
                  onClick={() => run(() => openRecentProject(recent.path))}
                />
              ))}
            </ListGroup>
          )}
        </>
      ) : (
        <>
          <ul className="start-screen__choices">
            {START_CHOICES.map((choice, i) => (
              <li key={choice.id}>
                <button
                  data-autofocus={i === 0 ? 'quiet' : undefined}
                  aria-expanded={choice.id === 'plantilla' ? showTemplates : undefined}
                  onClick={() => choose(choice.id)}
                >
                  <strong>{choice.title}</strong>
                  <span>{choice.text}</span>
                </button>
                {choice.id === 'plantilla' && showTemplates && (
                  <ul className="start-screen__sub" aria-label={tr('Plantillas', 'Templates')}>
                    {allTemplates().map((template) => (
                      <li key={template.id}>
                        <button onClick={() => run(() => startFromTemplate(template.id))}>
                          <strong>{template.name}</strong>
                          <span>{template.description}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {recents.length > 0 && (
            <section className="start-screen__recents" aria-label={tr('Recientes', 'Recent')}>
              <h3>{tr('Recientes', 'Recent')}</h3>
              <ul>
                {recents.map((recent) => (
                  <li key={recent.path}>
                    <button title={recent.path} onClick={() => run(() => openRecentProject(recent.path))}>{recent.name}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <footer className="studio-guide__footer start-screen__footer">
            {again}
            {empty}
          </footer>
        </>
      )}
    </Sheet>
  );
}
