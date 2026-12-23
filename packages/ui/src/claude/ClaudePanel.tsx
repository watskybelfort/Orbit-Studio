/**
 * Panel de Claude: estado de conexión del puente MCP y actividad en vivo
 * (cada tool call con su resultado). Claude trabaja por el bus de comandos con
 * origin 'claude', así que todo lo que aparece aquí es deshacible desde su
 * propia pila de undo (tool `undo`) sin tocar los cambios del usuario.
 */

import { useEffect, useRef, useState } from 'react';
import { getLocale, tr } from '@orbit/core';
import { setClaudeRequest, useClaudeStore } from '../state/claude';
import { IconCheck, IconClose } from '../icons';
import './claude.css';

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString(getLocale(), { hour12: false });
}

export function ClaudePanel() {
  const available = useClaudeStore((s) => s.available);
  const connected = useClaudeStore((s) => s.connected);
  const entries = useClaudeStore((s) => s.entries);
  const pendingRequest = useClaudeStore((s) => s.pendingRequest);
  const [draft, setDraft] = useState('');
  const feedRef = useRef<HTMLDivElement>(null);

  const submit = () => {
    if (draft.trim() === '') return;
    setClaudeRequest(draft);
    setDraft('');
  };

  // Auto-scroll al fondo cuando entra actividad nueva.
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries]);

  return (
    <div className="claude">
      <div className="claude-status">
        <span className={`claude-dot${connected ? ' on' : ''}`} />
        <span className="claude-status-text">
          {!available
            ? tr('Puente no disponible (fuera de Electron)', 'Bridge unavailable (outside Electron)')
            : connected
              ? tr('Claude Code conectado', 'Claude Code connected')
              : tr('Esperando conexión…', 'Waiting for connection…')}
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="claude-hint">
          {getLocale() === 'en' ? (
            <p>
              Open <strong>Claude Code</strong> in the project folder: the Orbit
              Studio MCP server is already declared in <code>.mcp.json</code>.
            </p>
          ) : (
            <p>
              Abre <strong>Claude Code</strong> en la carpeta del proyecto: el
              servidor MCP de Orbit Studio ya está declarado en{' '}
              <code>.mcp.json</code>.
            </p>
          )}
          <p>
            {tr(
              'Pídele un beat, una mezcla o correcciones — cada acción aparecerá aquí y en el proyecto en tiempo real, y siempre podrás deshacerla.',
              'Ask it for a beat, a mix or fixes — every action shows up here and in the project in real time, and you can always undo it.',
            )}
          </p>
        </div>
      ) : (
        <div className="claude-feed" ref={feedRef}>
          {entries.map((e) => (
            <div key={e.id} className={`claude-entry${e.ok ? '' : ' error'}`}>
              <span className="claude-entry-icon">
                {e.running ? <span className="claude-spinner" /> : e.ok ? <IconCheck className="glyph" size={12} /> : <IconClose className="glyph" size={12} />}
              </span>
              <div className="claude-entry-body">
                <div className="claude-entry-head">
                  <span className="claude-entry-tool">{e.tool}</span>
                  <span className="claude-entry-time">{formatTime(e.at)}</span>
                </div>
                {e.summary && <div className="claude-entry-summary">{e.summary}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="claude-ask">
        {pendingRequest && (
          <div className="claude-pending" title={pendingRequest}>
            {tr('Petición pendiente:', 'Pending request:')} {pendingRequest}
            <button
              className="claude-pending-clear"
              title={tr('Quitar la petición pendiente', 'Remove the pending request')}
              aria-label={tr('Quitar la petición pendiente', 'Remove the pending request')}
              onClick={() => setClaudeRequest(null)}
            >
              <IconClose className="glyph" size={12} />
            </button>
          </div>
        )}
        <div className="claude-ask-row">
          <input
            className="claude-ask-input"
            placeholder={tr(
              'Pídele algo a Claude (p. ej. súbeme la voz en el drop)',
              'Ask Claude something (e.g. turn the vocal up in the drop)',
            )}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Durante una composición (IME, acentos muertos) Enter confirma
              // el carácter, no la petición (04-H16).
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
            }}
          />
          <button className="claude-ask-send" disabled={draft.trim() === ''} onClick={submit}>
            {tr('Dejar', 'Leave')}
          </button>
        </div>
        <p className="claude-ask-note">
          {tr(
            'La petición viaja con el proyecto la próxima vez que Claude lo lea.',
            'The request travels with the project the next time Claude reads it.',
          )}
        </p>
      </div>
    </div>
  );
}
