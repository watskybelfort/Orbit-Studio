/**
 * Ajustes → General → Idioma. Cambiarlo recarga la interfaz (ver
 * `i18n/locale.ts`), pero el proyecto vivo cruza el recargo con su historial
 * (`i18n/locale-handoff.ts`), así que la fila solo dice que vuelve tal cual.
 */

import { LOCALES, getLocale, tr, type Locale } from '@orbit/core';
import { LOCALE_NAMES, changeLocale } from '../i18n/locale';
import { captureLocaleHandoff, confirmLocaleHistoryLoss } from '../i18n/locale-session';
import { confirmDiscard, discardRecoveryAndWait, isDirty } from '../state/autosave';
import { useProjectFile } from '../state/project-file';

export function LanguageRow() {
  const locale = getLocale();
  return (
    <>
      <h3 className="set-heading">{tr('Idioma', 'Language')}</h3>
      <div className="set-row" data-keywords="idioma language lengua ingles english espanol spanish traducir translate">
        <span className="set-label">{tr('Idioma', 'Language')}</span>
        <select
          className="set-select"
          aria-label={tr('Idioma de la interfaz', 'Interface language')}
          value={locale}
          onChange={(e) =>
            void changeLocale(e.target.value as Locale, {
              confirmDiscard,
              projectPath: () => useProjectFile.getState().path,
              reload: () => window.location.reload(),
              handoff: captureLocaleHandoff,
              confirmHistoryLoss: confirmLocaleHistoryLoss,
              isDirty,
              discardPending: discardRecoveryAndWait,
            })
          }
        >
          {LOCALES.map((id) => (
            <option key={id} value={id}>
              {LOCALE_NAMES[id]}
            </option>
          ))}
        </select>
        <span className="set-value">
          {tr(
            'Al cambiarlo, Orbit recarga la interfaz y tu proyecto vuelve tal cual, con su historial de deshacer (lo que quede por rehacer no viaja). Si estás grabando o en una sala compartida, antes te pide guardar',
            'Changing it reloads the interface and your project comes back as it was, undo history included (anything left to redo doesn’t carry over). While recording or in a shared room, it asks you to save first',
          )}
        </span>
      </div>
    </>
  );
}
