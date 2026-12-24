/**
 * El aviso de versiones sale por la cola de avisos (`state/toasts.ts`).
 *
 * Antes solo se veía dentro del Historial: guardar una versión con Ctrl+S o
 * fallar al leer la carpeta con el panel cerrado no decía nada. El campo
 * `notice` sigue siendo la fuente de verdad (lo cuidan las carreras de
 * `versions-race.test.ts`); aquí se prueba el puente: cada aviso nuevo es un
 * toast con su clave, uno nuevo sustituye al anterior, y limpiar lo retira.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 60_000 });

async function rig() {
  vi.resetModules();
  vi.stubGlobal('window', {
    orbit: {
      versions: { list: async () => [], read: async () => '', save: async () => 'v.orbit', remove: async () => undefined },
      app: { setDirty: () => undefined },
      autosave: { clear: async () => undefined },
      project: { open: async () => null, recent: async () => [], save: async () => 'saved.orbit' },
      settings: { get: async () => ({}), set: async (p: Record<string, unknown>) => p },
    },
  });
  const app = await import('../src/state/app');
  vi.spyOn(app.engine, 'init').mockResolvedValue(undefined);
  const versions = await import('../src/state/versions');
  const toasts = await import('../src/state/toasts');
  const byKey = () => toasts.useToasts.getState().toasts.filter((t) => t.dedupeKey === versions.VERSIONS_TOAST_KEY);
  return { versions, byKey };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('aviso de versiones → toast', () => {
  it('publica, sustituye y retira con el campo notice', async () => {
    const { versions, byKey } = await rig();
    versions.useVersions.setState({ notice: 'Versión guardada: Antes del drop' });
    expect(byKey().map((t) => [t.text, t.kind])).toEqual([['Versión guardada: Antes del drop', 'success']]);
    versions.useVersions.setState({ notice: 'No se pudo guardar la versión' });
    expect(byKey().map((t) => [t.text, t.kind])).toEqual([['No se pudo guardar la versión', 'warning']]);
    versions.useVersions.setState({ notice: null });
    expect(byKey()).toEqual([]);
  });

  it('un estado que no cambia el aviso no vuelve a publicarlo', async () => {
    const { versions, byKey } = await rig();
    versions.useVersions.setState({ notice: 'Restaurada: Antes del drop' });
    const first = byKey()[0]!;
    versions.useVersions.setState({ busy: true });
    expect(byKey()[0]!.seq).toBe(first.seq);
  });

  it('gravedad por el texto', async () => {
    const { versions } = await rig();
    expect(versions.versionsNoticeKind('Versión guardada: x')).toBe('success');
    expect(versions.versionsNoticeKind('Esa versión es igual que el proyecto de ahora')).toBe('info');
    expect(versions.versionsNoticeKind('No hay ni una diferencia entre esas dos')).toBe('info');
    expect(versions.versionsNoticeKind('EACCES')).toBe('warning');
  });
});
