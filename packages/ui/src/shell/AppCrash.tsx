/**
 * Lo que se ve si falla la raíz: la última red, por debajo de las barreras de
 * cada ventana (`ErrorBoundary`).
 *
 * Aquí ya no hay menús, ni transporte, ni Mixer: solo lo que hace falta para no
 * perder nada. El proyecto sigue en memoria, así que lo primero es guardar una
 * copia; el sonido sigue en su hilo, así que tiene que poder pararse. El arranque
 * y los atajos viven por encima (`AppRuntime`): Ctrl+S y «Guardar y salir» siguen
 * contestando, y volver a abrir no arranca la app otra vez.
 */

import { tr } from '@orbit/core';
import { useEffect, useState } from 'react';
import { stopPlayback } from '../state/app';
import { saveProjectCopy } from '../state/project-file';
import { useUiStore } from '../state/ui';
import { dismissBootLogo } from './boot-logo';
import { CopyErrorButton, ErrorBoundary, type CrashView } from './ErrorBoundary';
import { TitleBar } from './TitleBar';

const APP = 'Orbit Studio';

export function AppCrash({ crash, again, reopen }: CrashView) {
  const trafficLights = useUiStore((s) => s.trafficLights);
  const playing = useUiStore((s) => s.playing);
  const [note, setNote] = useState<string | null>(null);

  // Si lo que falla es el arranque, el logo sigue puesto y taparía este aviso.
  useEffect(dismissBootLogo, []);

  const saveCopy = async () => {
    try {
      const file = await saveProjectCopy();
      if (file !== null) setNote(tr(`Copia guardada: ${file}`, `Copy saved: ${file}`));
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      setNote(tr(`No se ha podido guardar la copia: ${why}`, `Couldn’t save the copy: ${why}`));
    }
  };

  return (
    <div className="app-shell">
      {/* La ventana no tiene marco: sin esta barra no se podría mover ni cerrar. */}
      <ErrorBoundary name={tr('Barra de título', 'Title bar')} place="bar">
        <TitleBar trafficLights={trafficLights} title={APP} />
      </ErrorBoundary>
      <main className="crash crash--app" role="alert">
        <h1 className="crash-title">{tr('Orbit ha fallado', 'Orbit has failed')}</h1>
        <p className="crash-text">
          {again
            ? tr(
                'Ha vuelto a fallar. Guarda una copia, cierra Orbit y ábrelo de nuevo: tu proyecto sigue entero.',
                'It failed again. Save a copy, close Orbit and start it again: your project is still whole.',
              )
            : tr(
                'Tu proyecto sigue entero y lo que suena no se corta. Guarda una copia y vuelve a abrir.',
                'Your project is still whole and playback goes on. Save a copy and open again.',
              )}
        </p>
        <div className="crash-actions">
          <button className="recovery-btn primary" onClick={() => void saveCopy()}>
            {tr('Guardar una copia', 'Save a copy')}
          </button>
          <button className="recovery-btn" onClick={reopen}>
            {tr('Volver a abrir', 'Open again')}
          </button>
          <CopyErrorButton where={APP} crash={crash} />
          {playing && (
            <button className="recovery-btn" onClick={stopPlayback}>
              {tr('Parar lo que suena', 'Stop playback')}
            </button>
          )}
        </div>
        {note && (
          <p className="crash-text" role="status">
            {note}
          </p>
        )}
      </main>
    </div>
  );
}
