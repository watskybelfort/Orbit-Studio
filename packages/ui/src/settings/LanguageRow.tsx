/**
 * Ajustes → Escritorio → Idioma. Cambiarlo recarga la interfaz (ver
 * `i18n/locale.ts`), así que la fila lo dice antes de que nadie lo descubra.
 */

import { LOCALES, getLocale, tr, type Locale } from '@orbit/core';
import { LOCALE_NAMES, changeLocale } from '../i18n/locale';
import { confirmDiscard } from '../state/autosave';
import { useProjectFile } from '../state/project-file';

export function LanguageRow() {
  const locale = getLocale();
  return (
    <>
      <h3 className="set-heading">{tr('Idioma', 'Language')}</h3>
      <div className="set-row">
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
            'Al cambiarlo, Orbit recarga la interfaz y vuelve a abrir tu proyecto',
            'Changing it reloads the interface and reopens your project',
          )}
        </span>
      </div>
    </>
  );
}
