/**
 * Temas como archivo (`.orbittheme.json`): compatibilidad del bloque `appearance`.
 *
 * La regla es laxa a propósito: un tema viejo sin algún campo sigue siendo válido (toma
 * lo de fábrica) y uno con basura tampoco se rechaza — es una preferencia de
 * presentación, no un color. Uno de la v3, además, trae la letra y los menús nuevos si
 * los suyos eran los de fábrica de entonces. Lo que sí se sigue rechazando es lo
 * estructural (marca, versión futura, tema base, colores).
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_APPEARANCE, type Appearance } from '../src/theme/appearance';
import {
  buildThemeFile,
  parseThemeFile,
  serializeThemeFile,
  THEME_FILE_FORMAT,
} from '../src/theme/theme-file';

/** Un tema v1 de antes de que existieran estilo/animaciones/vidrio. */
const OLD_THEME = {
  format: THEME_FILE_FORMAT,
  version: 1,
  name: 'Noche vieja',
  theme: 'dark',
  overrides: { accent: '#5aa9e6' },
};

function parseOk(text: string) {
  const result = parseThemeFile(text);
  if (!result.ok) throw new Error(`El tema no debería rechazarse: ${result.error}`);
  return result.file;
}

describe('parseThemeFile y el bloque appearance', () => {
  it('un tema viejo sin bloque appearance se abre con los defaults', () => {
    const file = parseOk(JSON.stringify(OLD_THEME));

    expect(file.appearance).toEqual(DEFAULT_APPEARANCE);
    expect(file.name).toBe('Noche vieja');
  });

  it('un tema viejo con appearance sin los campos nuevos sigue siendo válido', () => {
    const file = parseOk(
      JSON.stringify({
        ...OLD_THEME,
        appearance: { scale: 1.1, font: 'segoe', radius: 10 },
      }),
    );

    expect(file.appearance).toEqual({
      scale: 1.1,
      font: 'segoe',
      radius: 10,
      style: 'soft',
      motion: true,
      glassMenus: true,
    });
  });

  it('valores inválidos en los campos nuevos caen al default sin rechazar el tema', () => {
    const file = parseOk(
      JSON.stringify({
        ...OLD_THEME,
        appearance: {
          scale: 1.25,
          font: 'georgia',
          radius: 99,
          style: 'neón',
          motion: 'sí',
          glassMenus: 1,
        },
      }),
    );

    expect(file.appearance).toEqual({
      scale: 1.25,
      font: 'georgia',
      radius: 16, // clamp de siempre
      style: 'soft',
      motion: true,
      glassMenus: true,
    });
  });

  it('valores válidos de los campos nuevos se conservan', () => {
    const file = parseOk(
      JSON.stringify({
        ...OLD_THEME,
        appearance: {
          scale: 1,
          font: 'system',
          radius: 8,
          style: 'classic',
          motion: false,
          glassMenus: true,
        },
      }),
    );

    expect(file.appearance).toMatchObject({
      style: 'classic',
      motion: false,
      glassMenus: true,
    });
  });

  it('uno de la v3 con lo de fábrica de entonces toma lo de fábrica de ahora', () => {
    const v3 = { scale: 1.1, font: 'system', radius: 8, style: 'soft', motion: true, glassMenus: false };
    expect(parseOk(JSON.stringify({ ...OLD_THEME, appearance: v3 })).appearance).toEqual({
      ...DEFAULT_APPEARANCE,
      scale: 1.1,
    });
    // En «Clásico», igual que estaba.
    const classic = { ...v3, style: 'classic' };
    expect(parseOk(JSON.stringify({ ...OLD_THEME, appearance: classic })).appearance).toEqual(classic);
  });

  it('lo estructural sigue rechazándose (la laxitud es solo de appearance)', () => {
    expect(parseThemeFile(JSON.stringify({ ...OLD_THEME, format: 'otra-app' }))).toEqual({
      ok: false,
      error: 'Esto no es un tema de Orbit: falta la marca «format: orbit-theme».',
    });
    expect(parseThemeFile(JSON.stringify({ ...OLD_THEME, theme: 'neón' }))).toMatchObject({
      ok: false,
    });
  });
});

describe('buildThemeFile y la exportación', () => {
  it('el archivo exportado lleva siempre los tres campos nuevos', () => {
    const appearance: Appearance = {
      ...DEFAULT_APPEARANCE,
      style: 'classic',
      motion: false,
      glassMenus: true,
    };

    const file = buildThemeFile('Mi tema', 'acrylic', {}, appearance);
    const text = serializeThemeFile(file);

    expect(file.appearance).toEqual(appearance);
    expect(text).toContain('"style": "classic"');
    expect(text).toContain('"motion": false');
    expect(text).toContain('"glassMenus": true');
  });

  it('exportar y volver a importar conserva estilo, movimiento y vidrio', () => {
    const appearance: Appearance = {
      ...DEFAULT_APPEARANCE,
      scale: 1.15,
      radius: 11,
      style: 'classic',
      motion: false,
      glassMenus: true,
    };
    const text = serializeThemeFile(buildThemeFile('Ida y vuelta', 'light', {}, appearance));

    expect(parseOk(text).appearance).toEqual(appearance);

    // La letra de Windows y los menús opacos, elegidos en la v4, no se confunden con
    // lo de fábrica de la v3.
    const plain: Appearance = { ...DEFAULT_APPEARANCE, font: 'system', glassMenus: false };
    expect(parseOk(serializeThemeFile(buildThemeFile('Liso', 'dark', {}, plain))).appearance).toEqual(plain);
  });

  it('un tema custom viejo (sin los campos) se exporta ya normalizado', () => {
    // Lo que devuelve el lector de "Mis temas" antes de esta versión: un objeto
    // que en runtime no tiene style/motion/glassMenus, aunque el tipo lo pida.
    const legacy = { scale: 1.1, font: 'segoe', radius: 10 } as unknown as Appearance;

    expect(buildThemeFile('Viejo', 'dark', {}, legacy).appearance).toEqual({
      scale: 1.1,
      font: 'segoe',
      radius: 10,
      style: 'soft',
      motion: true,
      glassMenus: true,
    });
  });
});
