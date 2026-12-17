/**
 * La ventana minimizada no deja al renderer sin CPU.
 *
 * Chromium baja el proceso renderer a prioridad Idle al ocultarse la página
 * (Windows 11, medido: base 8 → 4) y, con la máquina ocupada, la página pasaba
 * segundos sin ejecutar nada: CDP mudo y el puente de Claude «no respondió en
 * 60 s» (4 de 4 ciclos minimizada; 0 de 3 con el switch, y compose_beat en
 * 155-369 ms oculta). No se puede minimizar una ventana en Vitest, así que se
 * fija lo que lo evita leyendo el main: el switch está, a nivel de módulo
 * (los switches de Chromium solo valen antes de `app.whenReady`), y no
 * depende del modo depuración.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const main = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8');

describe('prioridad del renderer con la ventana oculta', () => {
  it('el main desactiva el backgrounding del renderer', () => {
    expect(main).toContain("app.commandLine.appendSwitch('disable-renderer-backgrounding');");
  });

  it('se pide antes de que la app esté lista y fuera de cualquier if', () => {
    const at = main.indexOf("app.commandLine.appendSwitch('disable-renderer-backgrounding')");
    const ready = main.search(/app\.whenReady\(\)|app\.on\('ready'/);
    expect(ready).toBeGreaterThan(-1);
    expect(at).toBeLessThan(ready);
    // En la columna 0: no va dentro del `if (debugPort)` ni de una función.
    const lineStart = main.lastIndexOf('\n', at) + 1;
    expect(at).toBe(lineStart);
  });
});
