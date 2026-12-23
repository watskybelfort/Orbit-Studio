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
import { useEffect, useId, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { quietFocus } from '../kit/quiet-focus';
import { store } from '../state/app';
import { openProject, openRecentProject, useRecentProjects } from '../state/project-file';
import { allTemplates, useTemplates } from '../state/project-templates';
import { startFromTemplate, startNewBeat, startVoiceOverBeat } from '../palette/default-commands';
import { IconClose } from '../icons';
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

function StartDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const recents = startRecents(useRecentProjects((s) => s.list));
  // Las del usuario se leen de disco al abrir Archivo; aquí basta lo cargado.
  useTemplates((s) => s.userTemplates);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showAtStart, setShowAtStart] = useState(true);

  useEffect(() => {
    const dialog = ref.current;
    const previous = dialog?.ownerDocument.activeElement;
    dialog?.showModal();
    // `showModal()` lo deja en lo primero que encuentra, que era la «×».
    quietFocus(dialog?.querySelector<HTMLElement>('.start-screen__choices button'));
    void window.orbit?.settings
      .get()
      .then((settings) => setShowAtStart(parseStartScreenSetting(settings[START_SCREEN_KEY])))
      .catch(() => undefined);
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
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

  return (
    <dialog
      ref={ref}
      className="studio-guide start-screen popup"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header className="studio-guide__header">
        <div><span className="studio-guide__eyebrow">Orbit Studio</span><h2 id={titleId}>{tr('¿Qué vas a hacer hoy?', 'What are you making today?')}</h2></div>
        <button className="studio-guide__close" onClick={onClose} aria-label={tr('Cerrar la pantalla de inicio', 'Close the start screen')}><IconClose className="glyph" size={16} /></button>
      </header>
      <ul className="start-screen__choices">
        {START_CHOICES.map((choice) => (
          <li key={choice.id}>
            <button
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
        <label className="start-screen__again">
          <input type="checkbox" checked={showAtStart} onChange={toggleShowAtStart} />
          {tr('Mostrar al abrir Orbit con un proyecto vacío', 'Show when Orbit opens with an empty project')}
        </label>
        <button className="tbtn" onClick={onClose}>{tr('Empezar con el proyecto vacío', 'Start with the empty project')}</button>
      </footer>
    </dialog>
  );
}
