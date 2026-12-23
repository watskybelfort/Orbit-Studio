/** El error copiado se pega en sitios públicos: ni rutas de esta máquina ni nombres de archivos de la persona. */

import { describe, expect, it } from 'vitest';
import { crashReport, scrubPaths } from '../src/shell/crash-report';

describe('scrubPaths', () => {
  it('de una pila se queda con el archivo y su línea', () => {
    expect(scrubPaths('at FxTab (http://localhost:5900/@fs/D:/repo/packages/ui/src/editors/channel/FxTab.tsx?t=12:398:11)')).toBe(
      'at FxTab (FxTab.tsx:398:11)',
    );
    expect(scrubPaths('at x (file:///C:/Users/Alguien%20M/AppData/Local/Programs/orbit/resources/app.asar/out/renderer/assets/index-CexVbyr5.js:12:34567)')).toBe(
      'at x (index-CexVbyr5.js:12:34567)',
    );
    expect(scrubPaths('at y (C:\\Program Files\\Orbit Studio\\resources\\app.asar\\out\\main\\index.js:1:2)')).toBe('at y (index.js:1:2)');
  });

  it('de un archivo de la persona, solo la extensión: el nombre de una canción también es suyo', () => {
    expect(scrubPaths("ENOENT: no such file, open 'C:\\Users\\Ana P\\Music\\mi tema final.wav'")).toBe("ENOENT: no such file, open '….wav'");
    expect(scrubPaths('No se pudo leer C:\\Users\\ana.p\\Music\\mi tema final.wav: está en uso')).toBe('No se pudo leer ….wav: está en uso');
    expect(scrubPaths('open "\\\\servidor\\musica\\beat 3.mp3"')).toBe('open "….mp3"');
    expect(scrubPaths('leyendo /home/ana/beats/uno.wav y nada más')).toBe('leyendo ….wav y nada más');
    expect(scrubPaths('carpeta C:\\Users\\Ana P\\Music')).toBe('carpeta …');
  });

  it('no toca lo que no es una ruta', () => {
    const text = "TypeError: Cannot read properties of undefined (reading 'length') · 3/4 · notes[0].key · 12:30";
    expect(scrubPaths(text)).toBe(text);
  });
});

describe('crashReport', () => {
  it('dice dónde, cuándo y con qué versión, y separa la pila de los componentes', () => {
    const error = new TypeError('x is undefined');
    error.stack = 'TypeError: x is undefined\n    at Mixer (file:///C:/Users/ana/app/assets/index-abc.js:1:2)';
    const text = crashReport({ where: 'Mixer', error, at: Date.UTC(2026, 11, 23, 10, 40), version: '4.0.0', componentStack: '\n    at Mixer\n    at div' });
    expect(text.split('\n')).toEqual([
      'Orbit Studio 4.0.0 · Mixer · 2026-12-23 10:40 UTC',
      'TypeError: x is undefined',
      'at Mixer (index-abc.js:1:2)',
      '',
      'Dentro de:',
      'at Mixer',
      'at div',
    ]);
  });

  it('también con algo que no es un Error, y sin pila', () => {
    expect(crashReport({ where: 'LFO', error: undefined, at: 0 })).toBe('Orbit Studio · LFO · 1970-01-01 00:00 UTC\nundefined');
  });
});
