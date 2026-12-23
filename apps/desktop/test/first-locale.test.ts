import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LOCALE_STORAGE_KEY } from '@orbit/core';
import { firstLocale, localeArgs, localeFromInstall, localeFromSystem } from '../src/main/first-locale';

const src = (p: string) => readFileSync(fileURLToPath(new URL(`../src/${p}`, import.meta.url)), 'utf8');

describe('INS-12: el idioma del primer arranque', () => {
  it('a quien ya tenía ajustes no se le cambia', () => {
    expect(firstLocale(true, '[orbit]\r\nidioma=en\r\n', ['en-US'])).toBeNull();
    expect(localeArgs(null)).toEqual([]);
  });

  it('manda lo elegido en el instalador, y si no, Windows', () => {
    expect(firstLocale(false, '[orbit]\r\nidioma=en\r\n', ['es-CO'])).toBe('en');
    expect(firstLocale(false, null, ['es-CO'])).toBe('es');
    expect(firstLocale(false, 'idioma=fr', ['en-US'])).toBe('en');
    expect(localeFromInstall('[orbit]\nidioma=es')).toBe('es');
    expect(localeArgs('en')).toEqual(['--orbit-locale=en']);
  });

  it('español si está entre los idiomas de Windows, aunque no sea el primero', () => {
    expect(localeFromSystem(['en-US', 'es-419'])).toBe('es');
    expect(localeFromSystem(['de-DE', 'en-GB'])).toBe('en');
    expect(localeFromSystem(['est-EE'])).toBe('en');
    expect(firstLocale(false, null, [])).toBe('es'); // sin dato, como siempre
  });

  it('el preload escribe en la clave que lee la interfaz, y solo si está vacía', () => {
    const preload = src('preload/index.ts');
    expect(preload).toContain(`localStorage.getItem('${LOCALE_STORAGE_KEY}') === null`);
    expect(preload.indexOf('--orbit-locale=')).toBeLessThan(preload.indexOf("exposeInMainWorld('orbit'"));
    expect(src('main/index.ts')).toContain('additionalArguments: localeArgs(locale)');
  });
});
