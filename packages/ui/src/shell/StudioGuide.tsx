/**
 * Guía del estudio: del ritmo (o del beat de otro) a la canción con tu voz.
 *
 * Los pasos viven en start-flow.ts (`GUIDE_STEPS`, puros y probados); aquí
 * solo se dibujan. Cada paso abre su ventana, que se nombra con el catálogo
 * (`windowName`), y los de voz traen su botón directo: preparar la grabación
 * y afinar la toma contra el tema.
 */

import { useEffect, useId, useRef } from 'react';
import { useUiStore } from '../state/ui';
import { useRecorderStore } from '../state/recorder';
import { RECORD_MODE_LABELS, RECORD_MODES } from '../state/record-plan';
import { importAudioToPlaylist } from '../palette/import-audio';
import { prepareVoiceDesktop, tuneLatestTake } from '../palette/default-commands';
import { openSettingsSection } from '../settings/settings-nav';
import { GUIDE_STEPS, type GuideAction } from './start-flow';
import { windowName } from './window-catalog';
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
        <div><span className="studio-guide__eyebrow">Guía del estudio</span><h2 id={titleId}>Del beat a la canción con tu voz</h2></div>
        <button className="studio-guide__close" onClick={onClose} aria-label="Cerrar guía">×</button>
      </header>
      <p className="studio-guide__intro">Empieza donde estés. Cada paso abre su herramienta sin cambiar tu música.</p>
      <ol className="studio-guide__steps">
        {GUIDE_STEPS.map((step, index) => (
          <li key={step.name}>
            <button onClick={() => { useUiStore.getState().openWindow(step.window); onClose(); }}>
              <span className="studio-guide__number">0{index + 1}</span>
              <span className="studio-guide__copy"><strong>{step.name}</strong><span>{step.text}</span></span>
              <span className="studio-guide__destination">{windowName(step.window)} →</span>
            </button>
            {step.action?.id === 'grabar-voz' && (
              <ul className="studio-guide__modes" aria-label="Modos de grabación">
                {RECORD_MODES.map((mode) => (
                  <li key={mode}>
                    <strong>{RECORD_MODE_LABELS[mode].label}{mode === recordMode ? ' (el tuyo ahora)' : ''}</strong>: {RECORD_MODE_LABELS[mode].hint}
                  </li>
                ))}
                <li>
                  <button className="tbtn" onClick={() => { onClose(); openSettingsSection('recording'); }}>Cambiar el modo en Ajustes → Grabación</button>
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
        <p><strong>Patrón</strong> escucha la idea actual. <strong>Canción</strong> reproduce el arreglo. <kbd>Espacio</kbd> arranca o para el modo elegido.</p>
        <p>El botón <strong>?</strong> de cada editor explica sus primeros pasos. <strong>Organizar</strong> distribuye las ventanas según lo que estés haciendo.</p>
        <button className="tbtn" onClick={() => {
          // Retira la modalidad ANTES de montar el siguiente diálogo: su
          // autofocus no puede ejecutarse mientras siga siendo fondo inerte.
          transferringFocus.current = true;
          ref.current?.close();
          onClose();
          useUiStore.setState({ shortcutsOpen: true });
        }}>Consultar todos los atajos · F1</button>
      </footer>
    </dialog>
  );
}
