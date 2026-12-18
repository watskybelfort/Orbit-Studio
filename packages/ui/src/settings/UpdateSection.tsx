/**
 * Ajustes → Acerca de: el interruptor del aviso de versión nueva y la carpeta
 * de registros del main (para mandar un fallo sin buscarla a mano).
 *
 *
 * Orbit no tiene autoUpdater — se instala por NSIS y ahí se acaba. Esto solo
 * mira si hay una release más nueva publicada y, si la hay, enseña un cartel
 * discreto con el enlace (ver `state/update-check.ts`). Nada se descarga ni
 * se reinicia solo. Apagado aquí, el cartel no vuelve a salir hasta que se
 * encienda de nuevo — un DAW que interrumpe a mitad de una toma es peor que
 * uno viejo.
 */

import { useEffect, useState } from 'react';
import { tr } from '@orbit/core';
import { setUpdateCheckEnabled, UPDATE_CHECK_ENABLED_KEY } from '../state/update-check';

export function UpdateSection() {
  const [enabled, setEnabled] = useState(true);
  const [logsError, setLogsError] = useState<string | null>(null);
  const canOpenLogs = typeof window.orbit?.app.openLogs === 'function';

  const openLogs = () => {
    setLogsError(null);
    void window.orbit?.app
      .openLogs?.()
      .then((error) => setLogsError(error ? error : null))
      .catch((err: unknown) => setLogsError(err instanceof Error ? err.message : String(err)));
  };

  useEffect(() => {
    void (async () => {
      const settings = (await window.orbit?.settings.get().catch(() => undefined)) ?? {};
      setEnabled(settings[UPDATE_CHECK_ENABLED_KEY] !== false);
    })();
  }, []);

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    void setUpdateCheckEnabled(next);
  };

  return (
    <>
      <h3 className="set-heading">{tr('Actualizaciones', 'Updates')}</h3>
      <div className="set-row">
        <span className="set-label">{tr('Avisar de versión nueva', 'Notify about new versions')}</span>
        <button className={`set-toggle${enabled ? ' on' : ''}`} onClick={toggle}>
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {enabled
            ? tr('Se mira una vez al día; sin descargar ni reiniciar nada', 'Checked once a day; nothing is downloaded or restarted')
            : tr('No se comprueba nada', 'Nothing is checked')}
        </span>
      </div>
      <h3 className="set-heading">{tr('Registros', 'Logs')}</h3>
      <div className="set-row" data-keywords="registros logs carpeta folder diagnostico errores soporte">
        <span className="set-label">{tr('Registros de la app', 'App logs')}</span>
        <button className="tbtn" disabled={!canOpenLogs} onClick={openLogs}>
          {tr('Abrir carpeta de registros', 'Open logs folder')}
        </button>
        <span className="set-value" role={logsError ? 'alert' : undefined}>
          {logsError
            ? tr(`No se pudo abrir: ${logsError}`, `Couldn’t open it: ${logsError}`)
            : tr('Lo que anota Orbit al fallar algo: adjúntalo si reportas un error', 'What Orbit writes down when something fails: attach it when you report a bug')}
        </span>
      </div>
    </>
  );
}
