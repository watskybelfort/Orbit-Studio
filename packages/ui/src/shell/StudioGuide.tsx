/**
 * Guía del estudio: del ritmo (o del beat de otro) a la canción con tu voz.
 *
 * Los pasos viven en start-flow.ts (`GUIDE_STEPS`, puros y probados); aquí
 * solo se dibujan. Cada paso abre su ventana, que se nombra con el catálogo
 * (`windowName`), y los de voz traen su botón directo: preparar la grabación
 * y afinar la toma contra el tema.
 */

import { tr } from '@orbit/core';
import { useEffect } from 'react';
import { Button, Sheet } from '../kit';
import { useUiStore } from '../state/ui';
import { useRecorderStore } from '../state/recorder';
import { RECORD_MODE_LABELS, RECORD_MODES } from '../state/record-plan';
import { importAudioToPlaylist } from '../palette/import-audio';
import { prepareVoiceDesktop, tuneLatestTake } from '../palette/default-commands';
import { openSettingsSection } from '../settings/settings-nav';
import { GUIDE_STEPS, type GuideAction } from './start-flow';
import { windowName } from './window-catalog';
import { IconClose } from '../icons';
import './studio-guide.css';

const ACTIONS: Record<GuideAction, () => void> = {
  'importar-beat': () => void importAudioToPlaylist(),
  'grabar-voz': prepareVoiceDesktop,
  'afinar-al-tema': tuneLatestTake,
};

export function StudioGuide({ onClose, returnFocusTo }: { onClose: () => void; returnFocusTo: HTMLButtonElement | null }) {
  const recordMode = useRecorderStore((s) => s.mode);
  // La que se abre desde la paleta o un menú que ya no está vuelve a su botón de la barra.
  useEffect(() => () => {
    if (returnFocusTo?.isConnected && document.activeElement === document.body) returnFocusTo.focus({ preventScroll: true });
  }, [returnFocusTo]);
  const title = tr('Del beat a la canción con tu voz', 'From beat to song with your voice');

  return (
    <Sheet
      open
      onClose={onClose}
      closable
      width={560}
      title={title}
      detail={tr('Empieza donde estés. Cada paso abre su herramienta sin cambiar tu música.', 'Start wherever you are. Each step opens its tool without changing your music.')}
      classic={{ dialog: 'studio-guide popup', head: (id) => (<>
      <header className="studio-guide__header">
        <div><span className="studio-guide__eyebrow">{tr('Guía del estudio', 'Studio guide')}</span><h2 id={id}>{title}</h2></div>
        <button className="studio-guide__close" onClick={onClose} aria-label={tr('Cerrar guía', 'Close guide')}><IconClose className="glyph" size={16} /></button>
      </header>
      <p className="studio-guide__intro">{tr('Empieza donde estés. Cada paso abre su herramienta sin cambiar tu música.', 'Start wherever you are. Each step opens its tool without changing your music.')}</p>
      </>) }}
    >
      <ol className="studio-guide__steps">
        {GUIDE_STEPS.map((step, index) => (
          <li key={step.name}>
            <button data-autofocus={index === 0 ? 'quiet' : undefined} onClick={() => { useUiStore.getState().openWindow(step.window); onClose(); }}>
              <span className="studio-guide__number">0{index + 1}</span>
              <span className="studio-guide__copy"><strong>{step.name}</strong><span>{step.text}</span></span>
              <span className="studio-guide__destination">{windowName(step.window)} →</span>
            </button>
            {step.action?.id === 'grabar-voz' && (
              <ul className="studio-guide__modes" aria-label={tr('Modos de grabación', 'Recording modes')}>
                {RECORD_MODES.map((mode) => (
                  <li key={mode}>
                    <strong>{RECORD_MODE_LABELS[mode].label}{mode === recordMode ? tr(' (el tuyo ahora)', ' (yours now)') : ''}</strong>: {RECORD_MODE_LABELS[mode].hint}
                  </li>
                ))}
                <li>
                  <Button size="sm" classic="tbtn" onClick={() => { onClose(); openSettingsSection('recording'); }}>{tr('Cambiar el modo en Ajustes → Grabación', 'Change the mode in Settings → Recording')}</Button>
                </li>
              </ul>
            )}
            {step.action && (
              <div className="studio-guide__action">
                <Button size="sm" look="tint" classic="tbtn" onClick={() => { onClose(); ACTIONS[step.action!.id](); }}>{step.action.label}</Button>
              </div>
            )}
          </li>
        ))}
      </ol>
      <footer className="studio-guide__footer">
        <p><strong>{tr('Patrón', 'Pattern')}</strong>{tr(' escucha la idea actual. ', ' plays the current idea. ')}<strong>{tr('Canción', 'Song')}</strong>{tr(' reproduce el arreglo. ', ' plays the arrangement. ')}<kbd>{tr('Espacio', 'Space')}</kbd>{tr(' arranca o para el modo elegido.', ' starts or stops the chosen mode.')}</p>
        <p>{tr('El botón ', 'The ')}<strong>?</strong>{tr(' de cada editor explica sus primeros pasos. ', ' button on each editor explains its first steps. ')}<strong>{tr('Organizar', 'Layouts')}</strong>{tr(' distribuye las ventanas según lo que estés haciendo.', ' lays out the windows for what you are doing.')}</p>
        <Button classic="tbtn" onClick={() => {
          onClose();
          useUiStore.setState({ shortcutsOpen: true });
        }}>{tr('Consultar todos los atajos · F1', 'See all shortcuts · F1')}</Button>
      </footer>
    </Sheet>
  );
}
