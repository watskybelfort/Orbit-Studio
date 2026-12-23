/**
 * Ajustes → Acerca de: el interruptor del aviso de versión nueva y la carpeta
 * de registros del main (para mandar un fallo sin buscarla a mano).
 *
 * Esto solo mira si hay una versión más nueva y enseña la tarjeta (ver
 * `state/update-check.ts` y `update-install.ts`). Nada se baja ni se reinicia sin
 * pulsar. Apagado aquí, no vuelve a salir hasta que se encienda — un DAW que
 * interrumpe a mitad de una toma es peor que uno viejo.
 */

import { useEffect, useState } from 'react';
import { tr } from '@orbit/core';
import { setUpdateCheckEnabled, UPDATE_CHECK_ENABLED_KEY } from '../state/update-check';

export function UpdateSection() {
  const [enabled, setEnabled] = useState(true);
  const [inApp, setInApp] = useState(false);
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
    void window.orbit?.update.mode().then((mode) => setInApp(mode === 'app')).catch(() => undefined);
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
            ? inApp
              ? tr('Se mira una vez al día. No se baja nada hasta que pulses «Actualizar»', 'Checked once a day. Nothing downloads until you press “Update”')
              : tr('Se mira una vez al día. La versión nueva se baja de su página', 'Checked once a day. New versions are downloaded from their page')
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
