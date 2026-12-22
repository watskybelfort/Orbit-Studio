/**
 * Toda grabación pasa por el Autotune automático, no solo la del botón REC:
 * con el micro ya abierto para medir, grabar desde el menú o la paleta entra
 * directo en `startRecording`. Lo que se comprueba es el ORDEN en la fuente: el
 * Autotune se pone antes de resolver las rutas y de copiar la cadena de entrada.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../src/state/recorder.ts', import.meta.url), 'utf8');

describe('el grabador pone el Autotune antes de la toma', () => {
  it('tuneForTake() va con el micro abierto y justo antes de resolver las entradas armadas', () => {
    const opened = source.indexOf('const opened = await opening;');
    const tune = source.indexOf('    tuneForTake();');
    const armed = source.indexOf('const armed = armedInputRoutes(currentInputRoutes());');
    expect(opened).toBeGreaterThan(0);
    expect(tune).toBeGreaterThan(opened);
    expect(armed).toBeGreaterThan(tune);
  });
});
