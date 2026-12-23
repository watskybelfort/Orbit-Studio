/**
 * Versiones del proyecto: la otra pestaña del Historial.
 *
 * El historial de cambios es lo de esta sesión (y se pierde al cerrar); esto es
 * el proyecto guardado entero, con su hora. Cada fila se despliega con el
 * **diff musical**: qué notas entraron en qué patrón y canal, qué se movió,
 * qué canal es nuevo, cuánto subió un fader. Y desde ahí se restaura — pero
 * antes de restaurar se guarda el estado de ahora, que volver atrás no puede
 * ser una puerta de un solo sentido.
 */

import { useEffect, useState } from 'react';
import { IconChevron, IconClose, IconHistory, IconSwap, IconTrash } from '../../icons';
import { Button, EmptyState } from '../../kit';
import { describeDiff, getLocale, tr } from '@orbit/core';
import { PopupButton } from '../../kit';
import {
  closeCompare,
  openVersionDiff,
  refreshVersions,
  removeVersion,
  restoreVersion,
  runCompare,
  saveVersion,
  setComparePick,
  summarize,
  swapCompare,
  useVersions,
} from '../../state/versions';
import { CURRENT_KEY, compareHint, compareTitle } from '../../state/version-compare';

export function VersionList() {
  const entries = useVersions((s) => s.entries);
  const openFile = useVersions((s) => s.openFile);
  const diff = useVersions((s) => s.diff);
  const busy = useVersions((s) => s.busy);
  const compareFrom = useVersions((s) => s.compareFrom);
  const compareTo = useVersions((s) => s.compareTo);
  const compare = useVersions((s) => s.compare);
  const [label, setLabel] = useState('');

  useEffect(() => {
    void refreshVersions();
  }, []);

  const save = () => {
    void saveVersion(label.trim());
    setLabel('');
  };

  return (
    <section className="ver">
      <div className="ver-head">
        <input
          className="ver-input"
          value={label}
          placeholder={tr('Nombre (p. ej. antes del drop)', 'Name (e.g. before the drop)')}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
        <button
          className="ver-btn"
          disabled={busy}
          onClick={save}
          title={tr('Guarda el proyecto tal y como está ahora', 'Saves the project exactly as it is now')}
        >
          {tr('Guardar', 'Save')}
        </button>
      </div>

      {entries.length > 0 && (
        <div className="ver-compare">
          <div className="ver-compare-pick">
            <span className="ver-compare-label">{tr('Comparar', 'Compare')}</span>
            <PopupButton
              label={tr('Comparar esta', 'Compare this one')}
              search={tr('Buscar versión', 'Search versions')}
              size="sm"
              wide
              classic="ver-select"
              value={compareFrom}
              options={sides(entries)}
              onChange={(id) => setComparePick('from', id)}
            />
            <button
              className="ver-btn small"
              title={tr('Dar la vuelta a la comparación', 'Swap the comparison')}
              onClick={swapCompare}
            >
              <IconSwap size={14} />
            </button>
            <PopupButton
              label={tr('Con esta', 'With this one')}
              search={tr('Buscar versión', 'Search versions')}
              size="sm"
              wide
              classic="ver-select"
              value={compareTo}
              options={sides(entries)}
              onChange={(id) => setComparePick('to', id)}
            />
            <button className="ver-btn" disabled={busy} onClick={() => void runCompare()}>
              {tr('Ver cambios', 'Show changes')}
            </button>
          </div>

          {compare && (
            <div className="ver-diff">
              <div className="ver-diff-sum">
                {compareTitle(compare.from, compare.to)} · {summarize(compare.diff)}
                <button className="ver-btn small" onClick={closeCompare} title={tr('Cerrar', 'Close')}>
                  <IconClose size={12} />
                </button>
              </div>
              {compareHint(compare.direction) && (
                <div className="ver-diff-hint">{compareHint(compare.direction)}</div>
              )}
              {describeDiff(compare.diff).map((line, i) => (
                <div key={i} className="ver-diff-line">
                  {line}
                </div>
              ))}
              {describeDiff(compare.diff).length === 0 && (
                <div className="ver-diff-line">
                  {tr('No hay ni una diferencia entre esas dos.', 'Those two are identical.')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {entries.length === 0 && (
        <EmptyState
          icon={<IconHistory size={32} />}
          title={tr('Aún no hay versiones', 'No versions yet')}
          actions={<Button look="fill" classic="au-create" disabled={busy} onClick={save}>{tr('Guardar una', 'Save one')}</Button>}
        >
          {tr(
            'Cada vez que guardas el proyecto (Ctrl+S) se apunta otra. Podrás ver qué cambió y volver.',
            'Every time you save the project (Ctrl+S) another one is added. You can see what changed and go back.',
          )}
        </EmptyState>
      )}

      {entries.map((entry) => {
        const open = openFile === entry.file;
        return (
          <div key={entry.file} className={`ver-row${open ? ' open' : ''}`}>
            <button
              className="ver-main"
              title={tr('Ver qué ha cambiado desde esta versión', 'See what changed since this version')}
              onClick={() => void openVersionDiff(entry.file)}
            >
              <span className={`ver-caret${open ? ' open' : ''}`}><IconChevron size={12} /></span>
              <span className="ver-label">{entry.label}</span>
              <span className="ver-when">{when(entry.at)}</span>
            </button>
            <button
              className="ver-btn small"
              title={tr(
                'Volver a esta versión (se guarda antes la de ahora)',
                'Go back to this version (the current one is saved first)',
              )}
              disabled={busy}
              onClick={() => void restoreVersion(entry.file)}
            >
              {tr('Restaurar', 'Restore')}
            </button>
            <button
              className="ver-btn small"
              title={tr('Borrar esta versión', 'Delete this version')}
              onClick={() => void removeVersion(entry.file)}
            >
              <IconTrash size={14} />
            </button>

            {open && diff && (
              <div className="ver-diff">
                <div className="ver-diff-sum">{summarize(diff)}</div>
                {describeDiff(diff).map((line, i) => (
                  <div key={i} className="ver-diff-line">
                    {line}
                  </div>
                ))}
                {describeDiff(diff).length === 0 && (
                  <div className="ver-diff-line">
                    {tr('Nada ha cambiado desde entonces.', 'Nothing has changed since then.')}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

/**
 * Las opciones de un lado del comparador: el proyecto de ahora primero (es lo
 * que uno compara casi siempre) y luego las versiones, de la más nueva a la más
 * vieja.
 */
function sides(entries: { file: string; label: string; at: number }[]) {
  return [
    { value: CURRENT_KEY, label: tr('El proyecto de ahora', 'The current project') },
    ...[...entries].sort((a, b) => b.at - a.at).map((entry) => ({ value: entry.file, label: `${entry.label} · ${when(entry.at)}` })),
  ];
}

/** Hoy → la hora; otro día → día y hora. */
function when(at: number): string {
  const date = new Date(at);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const locale = getLocale() === 'en' ? 'en-GB' : 'es-ES';
  return sameDay
    ? date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
    : date.toLocaleString(locale, {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
}
