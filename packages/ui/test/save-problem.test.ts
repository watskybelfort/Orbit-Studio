/**
 * Guardar encima de un archivo de solo lectura enseñaba «Error invoking remote
 * method 'project:save': Error: EPERM: operation not permitted, rename …».
 */

import { afterEach, expect, it, vi } from 'vitest';
import { saveProblem } from '../src/state/save-problem';

vi.setConfig({ testTimeout: 60_000 });

const fromMain = (text: string) => new Error(`Error invoking remote method 'project:save': Error: ${text}`);

it('ningún fallo del disco sale en inglés ni con rutas internas, y todos nombran el archivo', () => {
  const codes = {
    EPERM: /solo lectura/, EACCES: /solo lectura/, EROFS: /solo lectura/, EBUSY: /otro programa/,
    ENOSPC: /no queda sitio/, ENOENT: /carpeta ya no está/, EIO: /otro nombre o en otra carpeta/,
  };
  for (const [code, why] of Object.entries(codes)) {
    const text = saveProblem(fromMain(`${code}: operation failed, rename 'C:\\x\\.orbit-1.tmp' -> 'C:\\x\\tema.orbit'`), 'tema.orbit');
    expect(text).toMatch(why);
    expect(text).toContain('«tema.orbit»');
    expect(text).not.toMatch(/invoking|operation|\.tmp|E[A-Z]{3,}/);
  }
});

it('lo que el main ya explica se deja como está, sin el envoltorio', () => {
  expect(saveProblem(fromMain('Ruta no permitida: X. Usa "Guardar como".'), 'tema.orbit')).toBe('Ruta no permitida: X. Usa "Guardar como".');
  expect(saveProblem(undefined, null)).toBe('No se pudo guardar el proyecto.');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('el aviso trae «Guardar como…»: pregunta dónde, guarda ahí y el proyecto queda limpio', async () => {
  const save = vi.fn(async (path: string | null) => {
    if (path) throw fromMain('EPERM: operation not permitted, rename');
    return 'D:\\beats\\otro.orbit';
  });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('window', {
    orbit: { project: { save, recent: async () => [] }, app: { setDirty: vi.fn() }, settings: { get: async () => ({}), set: async () => ({}) } },
  });
  const { store } = await import('../src/state/app');
  const file = await import('../src/state/project-file');
  const { isDirty } = await import('../src/state/autosave');
  const { useToasts, runToastAction } = await import('../src/state/toasts');
  file.useProjectFile.setState({ path: 'D:\\beats\\tema.orbit', recovered: false });
  store.dispatch({ type: 'setTempo', tempo: 91 });

  await file.saveProject();
  const [notice] = useToasts.getState().toasts;
  expect(notice).toMatchObject({ kind: 'error', text: expect.stringContaining('«tema.orbit»') });
  expect(isDirty()).toBe(true);

  runToastAction(notice!.id);
  await vi.waitFor(() => expect(file.useProjectFile.getState().path).toBe('D:\\beats\\otro.orbit'));
  expect(save.mock.calls.map(([path]) => path)).toEqual(['D:\\beats\\tema.orbit', null]);
  expect(isDirty()).toBe(false);
  expect(useToasts.getState().toasts.map((t) => t.kind)).toEqual(['success']);
});
