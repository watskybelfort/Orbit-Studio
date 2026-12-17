/**
 * Una sola escucha del puente de Claude por documento.
 *
 * `initClaudeBridge` se protege con un `started` de módulo, pero esa guarda
 * muere si el módulo se vuelve a ejecutar (recarga en caliente en desarrollo):
 * el módulo nuevo arranca con `started = false` y registra otra escucha
 * mientras la del viejo sigue viva, así que cada llamada de Claude se
 * ejecutaría dos veces. La salida es dejar en `window` cómo soltar las
 * escuchas y soltar las anteriores al arrancar.
 *
 * El ORDEN importa: soltar la escucha de herramientas manda `claude:unready`
 * al main, que es un booleano (`claude-dispatch.ts`). Si se soltara la vieja
 * DESPUÉS de registrar la nueva (que manda `claude:ready`), el main se
 * quedaría creyendo que nadie escucha y encolaría todo hasta su tope.
 *
 * Vive en el cuerpo de `initClaudeBridge`, así que se afirma sobre la fuente
 * (convención de CLAUDE.md: sin jsdom).
 */
import { describe, expect, it } from 'vitest';
import { readSource } from './read-source';

const src = readSource('state/claude.ts');
const body = src.slice(src.indexOf('export function initClaudeBridge'));

describe('escucha del puente de Claude', () => {
  it('suelta las escuchas de una ejecución anterior antes de registrar las suyas', () => {
    const stale = body.indexOf('stale?.()');
    const status = body.indexOf('api.claude.onBridgeStatus(');
    const tool = body.indexOf('api.claude.onToolCall(');
    expect(stale).toBeGreaterThan(0);
    expect(status).toBeGreaterThan(stale);
    expect(tool).toBeGreaterThan(stale);
  });

  it('guarda cómo soltar las dos escuchas nuevas', () => {
    expect(body).toContain('const offStatus = api.claude.onBridgeStatus(');
    expect(body).toContain('const offTool = api.claude.onToolCall(');
    const holder = body.slice(body.indexOf('bridgeHolder()[BRIDGE_OFF_KEY] = () => {'));
    expect(holder).toContain('offStatus();');
    expect(holder).toContain('offTool();');
  });
});
