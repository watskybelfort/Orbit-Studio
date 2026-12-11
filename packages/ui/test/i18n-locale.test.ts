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
