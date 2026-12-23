/**
 * Guía del estudio: del ritmo (o del beat de otro) a la canción con tu voz.
 *
 * Los pasos viven en start-flow.ts (`GUIDE_STEPS`, puros y probados); aquí
 * solo se dibujan. Cada paso abre su ventana, que se nombra con el catálogo
 * (`windowName`), y los de voz traen su botón directo: preparar la grabación
 * y afinar la toma contra el tema.
 */

import { tr } from '@orbit/core';
import { useEffect, useId, useRef } from 'react';
import { useUiStore } from '../state/ui';
import { useRecorderStore } from '../state/recorder';
import { RECORD_MODE_LABELS, RECORD_MODES } from '../state/record-plan';
import { importAudioToPlaylist } from '../palette/import-audio';
import { prepareVoiceDesktop, tuneLatestTake } from '../palette/default-commands';
import { openSettingsSection } from '../settings/settings-nav';
import { GUIDE_STEPS, type GuideAction } from './start-flow';
import { windowName } from './window-catalog';
import { quietFocus } from '../kit/quiet-focus';
import { IconClose } from '../icons';
import './studio-guide.css';

const ACTIONS: Record<GuideAction, () => void> = {
  'importar-beat': () => void importAudioToPlaylist(),
  'grabar-voz': prepareVoiceDesktop,
  'afinar-al-tema': tuneLatestTake,
};

export function StudioGuide({ onClose, returnFocusTo }: { onClose: () => void; returnFocusTo: HTMLButtonElement | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const transferringFocus = useRef(false);
  const titleId = useId();
  const recordMode = useRecorderStore((s) => s.mode);
  useEffect(() => {
    const dialog = ref.current;
    const previousFocus = returnFocusTo ?? dialog?.ownerDocument.activeElement;
    dialog?.showModal();
    quietFocus(dialog?.querySelector<HTMLElement>('.studio-guide__steps button'));
    return () => {
      dialog?.close();
      if (!transferringFocus.current && previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [returnFocusTo]);

  return (
    <dialog
      ref={ref}
      className="studio-guide popup"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header className="studio-guide__header">
        <div><span className="studio-guide__eyebrow">{tr('Guía del estudio', 'Studio guide')}</span><h2 id={titleId}>{tr('Del beat a la canción con tu voz', 'From beat to song with your voice')}</h2></div>
        <button className="studio-guide__close" onClick={onClose} aria-label={tr('Cerrar guía', 'Close guide')}><IconClose className="glyph" size={16} /></button>
      </header>
      <p className="studio-guide__intro">{tr('Empieza donde estés. Cada paso abre su herramienta sin cambiar tu música.', 'Start wherever you are. Each step opens its tool without changing your music.')}</p>
      <ol className="studio-guide__steps">
        {GUIDE_STEPS.map((step, index) => (
          <li key={step.name}>
            <button onClick={() => { useUiStore.getState().openWindow(step.window); onClose(); }}>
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
                  <button className="tbtn" onClick={() => { onClose(); openSettingsSection('recording'); }}>{tr('Cambiar el modo en Ajustes → Grabación', 'Change the mode in Settings → Recording')}</button>
                </li>
              </ul>
            )}
            {step.action && (
              <div className="studio-guide__action">
                <button className="tbtn" onClick={() => { onClose(); ACTIONS[step.action!.id](); }}>{step.action.label}</button>
              </div>
            )}
          </li>
        ))}
      </ol>
      <footer className="studio-guide__footer">
        <p><strong>{tr('Patrón', 'Pattern')}</strong>{tr(' escucha la idea actual. ', ' plays the current idea. ')}<strong>{tr('Canción', 'Song')}</strong>{tr(' reproduce el arreglo. ', ' plays the arrangement. ')}<kbd>{tr('Espacio', 'Space')}</kbd>{tr(' arranca o para el modo elegido.', ' starts or stops the chosen mode.')}</p>
        <p>{tr('El botón ', 'The ')}<strong>?</strong>{tr(' de cada editor explica sus primeros pasos. ', ' button on each editor explains its first steps. ')}<strong>{tr('Organizar', 'Layouts')}</strong>{tr(' distribuye las ventanas según lo que estés haciendo.', ' lays out the windows for what you are doing.')}</p>
        <button className="tbtn" onClick={() => {
          // Retira la modalidad ANTES de montar el siguiente diálogo: su
          // autofocus no puede ejecutarse mientras siga siendo fondo inerte.
          transferringFocus.current = true;
          ref.current?.close();
          onClose();
          useUiStore.setState({ shortcutsOpen: true });
        }}>{tr('Consultar todos los atajos · F1', 'See all shortcuts · F1')}</button>
      </footer>
    </dialog>
  );
}
