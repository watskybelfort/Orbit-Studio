import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { messageAnswer, openAnswer, parseBridgePort, parseOffscreen, qaInstance, saveAnswer, silenceNativeUi } from '../src/main/qa-instance';

describe('instancias de QA sin ventana', () => {
  it('empaquetada ignora las variables: nadie esconde la ventana ni mueve el puente', () => {
    const env = { ORBIT_OFFSCREEN: '1920x1080', ORBIT_BRIDGE_PORT: '7861' };
    expect(qaInstance(env, true)).toEqual({ offscreen: null, gpu: false, bridgePort: null });
    expect(qaInstance(env, false)).toEqual({ offscreen: { width: 1920, height: 1080 }, gpu: false, bridgePort: 7861 });
  });

  it('sin variables es la instancia de siempre', () => {
    expect(qaInstance({}, false)).toEqual({ offscreen: null, gpu: false, bridgePort: null });
  });

  it('la ventana de verdad para medir la gráfica solo existe junto al modo de prueba', () => {
    expect(qaInstance({ ORBIT_QA_GRAFICA: '1' }, false).gpu).toBe(false);
    expect(qaInstance({ ORBIT_QA_GRAFICA: '1', ORBIT_OFFSCREEN: '1' }, true).gpu).toBe(false);
    expect(qaInstance({ ORBIT_QA_GRAFICA: '1', ORBIT_OFFSCREEN: '1' }, false).gpu).toBe(true);
  });

  it('lee el tamaño y respeta el mínimo de la ventana', () => {
    expect(parseOffscreen('1')).toEqual({ width: 1920, height: 1080 });
    expect(parseOffscreen('1280x720')).toEqual({ width: 1280, height: 720 });
    expect(parseOffscreen('400x300')).toEqual({ width: 960, height: 600 });
    for (const malo of ['', 'grande', '1280', '1280x', '-1x5', '99999x99999']) expect(parseOffscreen(malo)).toBeNull();
  });

  it('solo acepta puertos sin privilegios', () => {
    expect(parseBridgePort('7861')).toBe(7861);
    for (const malo of [undefined, '', '80', '70000', '7861a', '-7861']) expect(parseBridgePort(malo)).toBeNull();
  });
});

describe('sin ventana no asoma nada de Windows', () => {
  const dir = join('C:', 'qa', 'qa-archivos');

  it('guarda siempre dentro de la carpeta de la instancia', () => {
    expect(saveAnswer(dir, join('D:', 'música', 'beat.wav'))).toEqual({ canceled: false, filePath: join(dir, 'beat.wav') });
    for (const malo of [undefined, '', '.', '..', join('x', '..', '..')]) {
      expect(saveAnswer(dir, malo).filePath).toBe(join(dir, 'sin-nombre'));
    }
  });

  it('abre solo rutas absolutas de abrir.txt, y sin lista cancela', () => {
    const toma = join(tmpdir(), 'toma.wav');
    expect(openAnswer(`${toma}\r\n\nsuelta.wav\n`)).toEqual({ canceled: false, filePaths: [toma] });
    for (const vacio of [null, '', 'suelta.wav']) expect(openAnswer(vacio)).toEqual({ canceled: true, filePaths: [] });
  });

  it('en un aviso elige cancelar, nunca confirmar', () => {
    expect(messageAnswer({ buttons: ['Guardar', 'No guardar', 'Cancelar'], cancelId: 2 }).response).toBe(2);
    expect(messageAnswer({ buttons: ['Borrar', 'Cancelar'] }).response).toBe(1);
    expect(messageAnswer({}).response).toBe(0);
  });

  it('sustituye los objetos de Electron: ninguna llamada llega a la de verdad', async () => {
    const real = vi.fn();
    const dialog = { showSaveDialog: real, showOpenDialog: real, showMessageBox: real, showErrorBox: real };
    const shell = { openExternal: real, openPath: real, showItemInFolder: real, beep: real };
    const root = mkdtempSync(join(tmpdir(), 'orbit-qa-test-'));
    const lines: string[] = [];
    silenceNativeUi({ dialog, shell }, join(root, 'qa-archivos'), (line) => lines.push(line));
    const ventana = {};
    const guardado = (await dialog.showSaveDialog(ventana, { defaultPath: 'beat.wav' })) as { filePath: string };
    writeFileSync(guardado.filePath, 'x'); // la carpeta ya existe: el export puede escribir
    writeFileSync(join(root, 'qa-archivos', 'abrir.txt'), guardado.filePath);
    expect(await dialog.showOpenDialog(ventana, {})).toEqual({ canceled: false, filePaths: [guardado.filePath] });
    expect(await dialog.showMessageBox(ventana, { message: '¿Guardar?', buttons: ['Sí', 'No'] })).toMatchObject({ response: 1 });
    dialog.showErrorBox('a', 'b');
    await shell.openExternal('https://example.com');
    expect(await shell.openPath(root)).toBe('');
    shell.showItemInFolder(root);
    shell.beep();
    expect(real).not.toHaveBeenCalled();
    expect(lines.length).toBe(7);
  });

  it('todo lo nativo del main pasa por los objetos que se sustituyen', () => {
    const main = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/if \(qa\.offscreen\) \{\s+silenceNativeUi\(\{ dialog, shell \}/);
    // Un menú nativo o una notificación irían por otro camino: si algún día hacen falta, aquí también.
    expect(main).not.toMatch(/\.popup\(|new Notification\(|new Tray\(/);
    // Cada ventana que crea el main tiene en cuenta el modo sin ventana.
    const creadas = (main.match(/new BrowserWindow\(|overrideBrowserWindowOptions:/g) ?? []).length;
    expect((main.match(/qa\.offscreen(?: && !qa\.gpu)? \? \{ (offscreen: true|show: false)/g) ?? []).length).toBe(creadas);
  });
});
