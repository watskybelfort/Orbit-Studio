/**
 * El cartel de recuperación del autosave, por los dos lados que nadie cubría:
 *
 * - **«Recuperar» es un reemplazo total del proyecto**, igual que abrir un
 *   `.orbit` o cargar una plantilla, y esos caminos preguntan por los cambios
 *   sin guardar (`confirmDiscard`, ver `project-file.ts`). El botón no lo hacía:
 *   pulsarlo con trabajo sucio encima lo enterraba sin decir nada.
 * - **Mientras el cartel sigue sin resolver, se autoguarda igual.** El main
 *   aparta lo ofrecido en otro archivo (`apps/desktop/test/autosave-store.test.ts`).
 *   Antes el bucle se paraba, en silencio, hasta que se contestara.
 */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { answerConfirms } from './confirm-answer';

// Mismo motivo que en `input-monitor-hot-unplug.test.ts`: reimportar el grafo
// de state/app en cada test paga la transformación en frío, y con la máquina
// bajo carga (varios agentes a la vez) el primer import supera los 5 s de fábrica.
vi.setConfig({ testTimeout: 60_000 });

interface FakeAutosaveApi {
  check: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  clear: ReturnType<typeof vi.fn>;
  adopt: ReturnType<typeof vi.fn>;
  discard: ReturnType<typeof vi.fn>;
}

interface Rig {
  core: typeof import('@orbit/core');
  store: typeof import('../src/state/app')['store'];
  mod: typeof import('../src/state/autosave');
  confirm: ReturnType<typeof vi.fn>;
  autosave: FakeAutosaveApi;
}

/**
 * Un `autosave` recién nacido por test: los contadores de versión y el flag de
 * recuperación pendiente viven en variables de módulo, así que sin
 * `vi.resetModules()` un test heredaría el estado del anterior.
 */
async function rig(): Promise<Rig> {
  vi.resetModules();
  const confirm = vi.fn(() => false);
  const autosave: FakeAutosaveApi = {
    check: vi.fn(async () => []),
    write: vi.fn(async (_json: string) => undefined),
    clear: vi.fn(async () => undefined),
    adopt: vi.fn(async () => undefined),
    discard: vi.fn(async () => undefined),
  };
  vi.stubGlobal('window', {
    confirm,
    orbit: {
      autosave,
      app: { setDirty: vi.fn() },
      settings: { get: async () => ({}), set: async (p: Record<string, unknown>) => p },
    },
  });
  const core = await import('@orbit/core');
  const { store } = await import('../src/state/app');
  const mod = await import('../src/state/autosave');
  return { core, store, mod, confirm, autosave };
}

// La primera carga de la app, en frío, cuesta segundos: fuera del cronómetro de la primera prueba.
beforeAll(async () => {
  await import('../src/state/app');
  vi.resetModules();
});

describe('autosave: «Recuperar» no pisa el proyecto sin preguntar', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('con cambios sin guardar y el usuario cancela: no reemplaza y devuelve false', async () => {
    const { core, store, mod } = await rig();
    const answer = await answerConfirms('cancel');
    store.dispatch({ type: 'setTempo', tempo: 99 }, { label: 'tempo' });
    expect(mod.isDirty()).toBe(true);

    const json = core.serializeProject(core.createEmptyProject('otro'));
    const ok = await mod.applyRecovery({ id: 'A', json, mtimeMs: 1, fresh: true });

    // Preguntó con el diálogo propio (Guardar / No guardar / Cancelar).
    expect(answer.asked).toBe(1);
    expect(ok).toBe(false);
    // Ni el proyecto ni su historial se tocaron.
    expect(store.project.tempo).toBe(99);
    expect(store.project.meta.title).toBe('Nuevo proyecto');
    expect(store.history.length).toBe(1);
  });

  it('con el usuario de acuerdo: reemplaza y el autosave vuelve a escribir', async () => {
    vi.useFakeTimers();
    const { core, store, mod, confirm, autosave } = await rig();
    confirm.mockReturnValue(true);
    mod.initAutosave();

    const json = core.serializeProject(core.createEmptyProject('recuperado'));
    expect(mod.applyRecovery({ id: 'A', json, mtimeMs: 1, fresh: true })).toBe(true);
    expect(store.project.meta.title).toBe('recuperado');

    store.dispatch({ type: 'setTempo', tempo: 88 }, { label: 'tempo' });
    await vi.advanceTimersByTimeAsync(60_000);
    // Lo recuperado es la red hasta entonces, y nunca se borra al recuperarlo.
    expect(autosave.adopt).toHaveBeenCalledWith('A');
    expect(autosave.discard).not.toHaveBeenCalled();
    expect(autosave.write).toHaveBeenCalledTimes(1);
  });
});

describe('autosave: con el cartel sin contestar se sigue guardando', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function offered() {
    vi.useFakeTimers();
    const r = await rig();
    const json = r.core.serializeProject(r.core.createEmptyProject('de la sesión anterior'));
    r.autosave.check.mockResolvedValue([{ id: 'A', json, mtimeMs: 1, fresh: true }]);
    const [offer] = await r.mod.checkRecovery();
    r.mod.initAutosave();
    return { ...r, offer: offer! };
  }

  it('escribe cada minuto, y Descartar solo quita lo ofrecido', async () => {
    const { store, mod, autosave, offer } = await offered();
    store.dispatch({ type: 'setTempo', tempo: 90 }, { label: 'tempo' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(autosave.write).toHaveBeenCalledTimes(1);

    mod.discardRecovery(offer);
    await vi.advanceTimersByTimeAsync(0);
    expect(autosave.discard).toHaveBeenCalledWith('A');
    expect(autosave.clear).not.toHaveBeenCalled();
  });

  it('guardar borra lo de esta sesión, no lo ofrecido', async () => {
    const { store, mod, autosave } = await offered();
    store.dispatch({ type: 'setTempo', tempo: 90 }, { label: 'tempo' });
    mod.markClean();
    await vi.advanceTimersByTimeAsync(0);
    expect(autosave.clear).toHaveBeenCalledTimes(1);
    expect(autosave.discard).not.toHaveBeenCalled();
  });

  it('tras cambiar de idioma, lo propio vuelve a ser la red si hay cambios y sobra si no', async () => {
    const { store, mod, autosave, offer } = await offered();
    mod.settleRecoveryOffer(offer);
    await vi.advanceTimersByTimeAsync(0);
    expect(autosave.discard).toHaveBeenCalledWith('A');
    store.dispatch({ type: 'setTempo', tempo: 90 }, { label: 'tempo' });
    mod.settleRecoveryOffer(offer);
    await vi.advanceTimersByTimeAsync(0);
    expect(autosave.adopt).toHaveBeenCalledWith('A');
  });

  it('dos preguntas a la vez en el arranque son una sola', async () => {
    const { mod, autosave } = await rig();
    await Promise.all([mod.checkRecovery(), mod.checkRecovery()]);
    expect(autosave.check).toHaveBeenCalledTimes(1);
  });
});
