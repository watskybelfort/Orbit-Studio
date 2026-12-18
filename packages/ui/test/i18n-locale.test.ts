import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCALE_STORAGE_KEY, getLocale, setLocale, tr, trCount } from '@orbit/core';
import { changeLocale } from '../src/i18n/locale';

afterEach(() => setLocale('es'));

function memoryStorage() {
  const data = new Map<string, string>();
  return { data, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe('tr()', () => {
  it('sin localStorage el idioma es español (lo que esperan los tests de siempre)', () => {
    expect(getLocale()).toBe('es');
    expect(tr('Guardar', 'Save')).toBe('Guardar');
  });

  it('en inglés devuelve la segunda frase, y el plural cuenta en los dos idiomas', () => {
    setLocale('en');
    expect(tr('Guardar', 'Save')).toBe('Save');
    expect(trCount(1, 'clip', 'clips', 'clip', 'clips')).toBe('1 clip');
    expect(trCount(3, 'nota', 'notas', 'note', 'notes')).toBe('3 notes');
  });
});

describe('changeLocale()', () => {
  it('guarda el idioma, deja el proyecto para reabrir y recarga', async () => {
    const storage = memoryStorage();
    const session = memoryStorage();
    const reload = vi.fn();
    const done = await changeLocale('en', {
      confirmDiscard: async () => true,
      projectPath: () => 'C:/beats/tema.orbit',
      reload,
      storage,
      session,
    });
    expect(done).toBe(true);
    expect(storage.data.get(LOCALE_STORAGE_KEY)).toBe('en');
    expect([...session.data.values()]).toEqual(['C:/beats/tema.orbit']);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('si el usuario cancela en «cambios sin guardar», no toca nada ni recarga', async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    const done = await changeLocale('en', {
      confirmDiscard: async () => false,
      projectPath: () => null,
      reload,
      storage,
      session: memoryStorage(),
    });
    expect(done).toBe(false);
    expect(storage.data.size).toBe(0);
    expect(reload).not.toHaveBeenCalled();
  });

  it('elegir el idioma que ya está no recarga', async () => {
    const reload = vi.fn();
    expect(await changeLocale('es', { confirmDiscard: async () => true, projectPath: () => null, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('changeLocale() con traspaso del proyecto vivo (C-14, 04-H12)', () => {
  const build = (extra: Partial<{ withHistory: boolean; hadHistory: boolean }> = {}) => ({
    payload: '{"v":1}',
    withHistory: true,
    hadHistory: true,
    ...extra,
  });

  it('con traspaso no pregunta «¿Guardar?»: deja la foto en la sesión y recarga', async () => {
    const storage = memoryStorage();
    const session = memoryStorage();
    const confirmDiscard = vi.fn(async () => true);
    const reload = vi.fn();
    const done = await changeLocale('en', {
      confirmDiscard,
      projectPath: () => 'C:/beats/tema.orbit',
      reload,
      handoff: () => build(),
      storage,
      session,
    });
    expect(done).toBe(true);
    expect(confirmDiscard).not.toHaveBeenCalled();
    expect(session.data.get('orbit.localeHandoff')).toBe('{"v":1}');
    expect(storage.data.get(LOCALE_STORAGE_KEY)).toBe('en');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('si el historial no puede viajar, lo avisa antes; cancelar no cambia nada', async () => {
    const storage = memoryStorage();
    const reload = vi.fn();
    const confirmHistoryLoss = vi.fn(async () => false);
    const done = await changeLocale('en', {
      confirmDiscard: async () => true,
      projectPath: () => null,
      reload,
      handoff: () => build({ withHistory: false }),
      confirmHistoryLoss,
      storage,
      session: memoryStorage(),
    });
    expect(done).toBe(false);
    expect(confirmHistoryLoss).toHaveBeenCalledOnce();
    expect(storage.data.size).toBe(0);
    expect(reload).not.toHaveBeenCalled();
  });

  it('sin sitio en la sesión, vuelve al camino de siempre (guardar o descartar y reabrir)', async () => {
    const storage = memoryStorage();
    const reopen = new Map<string, string>();
    let first = true;
    const session = {
      setItem: (k: string, v: string) => {
        if (first) {
          first = false;
          throw new Error('QuotaExceededError');
        }
        reopen.set(k, v);
      },
    };
    const confirmDiscard = vi.fn(async () => true);
    const reload = vi.fn();
    expect(
      await changeLocale('en', {
        confirmDiscard,
        projectPath: () => 'C:/beats/tema.orbit',
        reload,
        handoff: () => build(),
        storage,
        session,
      }),
    ).toBe(true);
    expect(confirmDiscard).toHaveBeenCalledOnce();
    expect([...reopen.values()]).toEqual(['C:/beats/tema.orbit']);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('«No guardar» en el camino de siempre borra el autoguardado ANTES de recargar (04-H12)', async () => {
    const order: string[] = [];
    await changeLocale('en', {
      confirmDiscard: async () => true,
      isDirty: () => true,
      discardPending: async () => void order.push('discard'),
      projectPath: () => null,
      reload: () => order.push('reload'),
      storage: memoryStorage(),
      session: memoryStorage(),
    });
    expect(order).toEqual(['discard', 'reload']);
  });

  it('«Guardar y continuar» (ya limpio) no toca el autoguardado', async () => {
    const discardPending = vi.fn(async () => undefined);
    await changeLocale('en', {
      confirmDiscard: async () => true,
      isDirty: () => false,
      discardPending,
      projectPath: () => null,
      reload: () => undefined,
      storage: memoryStorage(),
      session: memoryStorage(),
    });
    expect(discardPending).not.toHaveBeenCalled();
  });
});

describe('nombres de escala y de nota', () => {
  it('la clave se queda en español; solo se traduce lo que se pinta', async () => {
    const { scaleLabel, SCALES } = await import('@orbit/core');
    expect(Object.keys(SCALES)).toContain('Menor natural');
    expect(scaleLabel('Menor natural')).toBe('Menor natural');
    setLocale('en');
    expect(scaleLabel('Menor natural')).toBe('Natural minor');
    expect(scaleLabel('Dórico')).toBe('Dorian');
    expect(scaleLabel('Escala rara')).toBe('Escala rara');
  });
});
