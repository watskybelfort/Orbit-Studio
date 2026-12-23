/**
 * «Guardar una copia», en la pantalla de la raíz: saca el trabajo a un archivo y
 * no decide nada más. Si marcara el proyecto como guardado o cambiara su ruta,
 * el siguiente Ctrl+S iría a la copia y cerrar no avisaría de nada.
 */

import { afterEach, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function rig(save: (path: string | null, json: string, name: string) => Promise<string | null>) {
  vi.resetModules();
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('window', { orbit: { project: { save }, app: { setDirty: vi.fn() } } });
  const core = await import('@orbit/core');
  const { store } = await import('../src/state/app');
  const file = await import('../src/state/project-file');
  const { isDirty, markClean } = await import('../src/state/autosave');
  store.replaceProject(core.createEmptyProject('Mi tema'));
  file.useProjectFile.setState({ path: 'D:\\beats\\otro nombre.orbit', recovered: false });
  markClean();
  store.dispatch({ type: 'setTempo', tempo: 91 });
  return { core, store, file, isDirty };
}

it('escribe lo que hay en memoria y deja la ruta y lo pendiente como estaban', async () => {
  const save = vi.fn(async (_path: string | null, _json: string, name: string) => `D:\\beats\\${name}`);
  const { core, file, isDirty } = await rig(save);

  expect(await file.saveProjectCopy()).toBe('otro nombre (copia).orbit');

  const [path, json] = save.mock.calls[0]!;
  expect(path, 'pregunta dónde: nunca encima del original').toBeNull();
  expect(core.parseProject(json).tempo).toBe(91);
  expect(file.useProjectFile.getState().path).toBe('D:\\beats\\otro nombre.orbit');
  expect(isDirty()).toBe(true);
});

it('cancelar es null, y un disco que falla se cuenta', async () => {
  const cancelled = await rig(async () => null);
  expect(await cancelled.file.saveProjectCopy()).toBeNull();
  const broken = await rig(async () => {
    throw new Error('disco lleno');
  });
  await expect(broken.file.saveProjectCopy()).rejects.toThrow('disco lleno');
});
