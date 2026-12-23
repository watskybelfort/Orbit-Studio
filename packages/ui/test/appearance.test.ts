/**
 * Apariencia: lo de fábrica, lo elegido, los atributos de <html> y el ida y vuelta
 * con settings.json. Sin DOM: `appearanceAttributes` es pura y el guardado se prueba
 * con un `window.orbit` de mentira, igual que el resto del repo.
 *
 * Lo que se protege:
 *  - que quien viene de la v3.24 vea la letra y el cristal nuevos sin perder nada de
 *    lo que eligió, y que «Clásico» se quede exactamente como estaba;
 *  - que un archivo o unos settings con valores inválidos caigan a lo de fábrica en
 *    vez de escribir un atributo vacío o un `undefined`;
 *  - que las ocho combinaciones de estilo × movimiento × cristal produzcan el mapa
 *    exacto que lee el CSS.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  appearanceAttributes,
  appearanceFromSettings,
  choiceFromSettings,
  chosen,
  DEFAULT_APPEARANCE,
  fontStack,
  normalizeAppearance,
  resolveAppearance,
  saveChoiceToSettings,
  UI_FONTS,
  type Appearance,
  type AppearanceChoice,
} from '../src/theme/appearance';
import { readSource } from './read-source';

afterEach(() => {
  vi.unstubAllGlobals();
});

const SOFT: Appearance = { scale: 1, font: 'inter', radius: 8, style: 'soft', motion: true, glassMenus: true };
const CLASSIC: Appearance = { ...SOFT, font: 'system', style: 'classic', glassMenus: false };

describe('lo de fábrica', () => {
  it('es suave, con Inter, animaciones y menús de cristal', () => {
    expect(DEFAULT_APPEARANCE).toEqual(SOFT);
  });

  it('«Clásico» conserva la letra de Windows y los menús opacos', () => {
    expect(resolveAppearance({ style: 'classic' })).toEqual(CLASSIC);
  });

  it('Inter se nombra igual que en su @font-face, y es la misma pila del CSS', () => {
    const css = readSource('theme/v4.css');
    expect(css).toContain("font-family: 'Inter Variable';");
    expect(css).toContain(`--font-ui: ${fontStack('inter')};`);
  });
});

describe('normalizeAppearance', () => {
  it('sin datos devuelve lo de fábrica', () => {
    expect(normalizeAppearance(undefined)).toEqual(SOFT);
    expect(normalizeAppearance(null)).toEqual(SOFT);
    expect(normalizeAppearance('no soy un objeto')).toEqual(SOFT);
  });

  it('la basura cae a lo de fábrica sin arrastrar el resto', () => {
    // Un booleano persistido como string NO se adivina.
    expect(normalizeAppearance({ style: 'neón', motion: 'true', glassMenus: 1 })).toEqual(SOFT);
    expect(normalizeAppearance({ motion: 0, glassMenus: 'sí', font: 'comic' })).toEqual(SOFT);
  });

  it('conserva los valores válidos y recorta escala y radio', () => {
    expect(
      normalizeAppearance({
        scale: 99,
        font: 'segoe',
        radius: 99,
        style: 'classic',
        motion: false,
        glassMenus: true,
      }),
    ).toEqual({
      scale: 1.5,
      font: 'segoe',
      radius: 16,
      style: 'classic',
      motion: false,
      glassMenus: true,
    });
  });
});

describe('lo elegido', () => {
  it('es lo que no viene de fábrica, y el tamaño', () => {
    expect(chosen(SOFT)).toEqual({ scale: 1 });
    expect(chosen(CLASSIC)).toEqual({ scale: 1, style: 'classic' });
    expect(chosen({ ...SOFT, font: 'system', glassMenus: false, radius: 12 })).toEqual({
      scale: 1,
      font: 'system',
      glassMenus: false,
      radius: 12,
    });
  });

  it('cambiar de acabado trae lo de fábrica del otro y respeta lo elegido', () => {
    const mine = chosen({ ...SOFT, radius: 12 });
    expect(resolveAppearance(chosen({ ...mine, style: 'classic' }))).toEqual({ ...CLASSIC, radius: 12 });
    // Y vuelta.
    const back = chosen({ ...chosen({ ...mine, style: 'classic' }), style: 'soft' });
    expect(resolveAppearance(back)).toEqual({ ...SOFT, radius: 12 });
  });
});

describe('appearanceAttributes', () => {
  it('traduce las ocho combinaciones de estilo × movimiento × vidrio', () => {
    const combinations: string[] = [];

    for (const style of ['soft', 'classic'] as const) {
      for (const motion of [true, false] as const) {
        for (const glassMenus of [true, false] as const) {
          const a: Appearance = { ...DEFAULT_APPEARANCE, style, motion, glassMenus };
          expect(appearanceAttributes(a)).toEqual({
            'data-style': style,
            'data-motion': motion ? 'on' : 'off',
            'data-glass-menus': glassMenus ? 'on' : 'off',
          });
          combinations.push(`${style}/${motion}/${glassMenus}`);
        }
      }
    }

    expect(combinations).toHaveLength(8);
    expect(new Set(combinations).size).toBe(8);
  });

  it('un valor inválido en runtime cae a suave y no apaga nada', () => {
    // Un tema custom guardado antes de esta versión puede llegar sin campos:
    // los tipos no existen en el JSON. Nunca debe escribirse un atributo vacío
    // ni tomar `undefined` como si fuera un "no".
    const crudo = {
      ...DEFAULT_APPEARANCE,
      style: 'neón',
      motion: undefined,
      glassMenus: undefined,
    } as unknown as Appearance;

    expect(appearanceAttributes(crudo)).toEqual({
      'data-style': 'soft',
      'data-motion': 'on',
      'data-glass-menus': 'on',
    });
    expect(appearanceAttributes({ ...crudo, style: 'classic' })['data-glass-menus']).toBe('off');
  });

  it('en CSS el radio grande por defecto ES el radio normal (clásico intacto)', () => {
    const css = readSource('theme/tokens.css');

    // Base: el popup mide exactamente lo mismo que en la v3.14.
    expect(css).toContain('--radius-lg: var(--radius);');
    // Solo el bloque suave lo agranda; el clásico no tiene override.
    expect(css).toContain("html[data-style='soft'] {");
    expect(css).toContain('--radius-lg: calc(var(--radius) * 1.75);');
  });
});

/** Lo que dejaba escrito la v3.24 al tocar cualquier ajuste de Apariencia: los seis. */
function v3Settings(change: Record<string, unknown> = {}): Record<string, unknown> {
  return { uiScale: 1, uiFont: 'system', uiRadius: 8, uiStyle: 'soft', uiMotion: true, uiGlassMenus: false, ...change };
}

describe('quien viene de la v3.24', () => {
  it('si solo tocó el tamaño, ve la letra y el cristal nuevos con su tamaño', () => {
    expect(appearanceFromSettings(v3Settings({ uiScale: 1.15 }))).toEqual({ ...SOFT, scale: 1.15 });
    // El 100 % también se eligió: no vuelve a ser automático.
    expect(choiceFromSettings(v3Settings())).toEqual({ scale: 1 });
  });

  it('si no tocó nada, lo mismo', () => {
    expect(appearanceFromSettings({}, null, null)).toEqual(SOFT);
  });

  it('conserva todo lo que sí eligió', () => {
    expect(appearanceFromSettings(v3Settings({ uiFont: 'georgia', uiRadius: 12, uiMotion: false }))).toEqual({
      ...SOFT,
      font: 'georgia',
      radius: 12,
      motion: false,
    });
    expect(appearanceFromSettings(v3Settings({ uiGlassMenus: true })).glassMenus).toBe(true);
  });

  it('en «Clásico» no cambia nada, haya elegido lo que haya elegido', () => {
    for (const { id: font } of UI_FONTS.filter((f) => f.id !== 'inter')) {
      for (const radius of [0, 8, 16]) {
        for (const motion of [true, false]) {
          for (const glassMenus of [true, false]) {
            const before: Appearance = { scale: 1.1, font, radius, style: 'classic', motion, glassMenus };
            expect(
              appearanceFromSettings(
                v3Settings({ uiScale: 1.1, uiFont: font, uiRadius: radius, uiStyle: 'classic', uiMotion: motion, uiGlassMenus: glassMenus }),
              ),
            ).toEqual(before);
          }
        }
      }
    }
  });
});

describe('settings.json (claves planas)', () => {
  async function save(choice: AppearanceChoice): Promise<Record<string, unknown>> {
    const set = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('window', { orbit: { settings: { set } } });
    await saveChoiceToSettings(choice);
    vi.unstubAllGlobals();
    return set.mock.calls[0]![0] as Record<string, unknown>;
  }

  it('guarda lo elegido, y lo demás a null con la marca de la v4', async () => {
    expect(await save({ glassMenus: false })).toEqual({
      uiScale: null,
      uiFont: null,
      uiRadius: null,
      uiStyle: null,
      uiMotion: null,
      uiGlassMenus: false,
      uiLook: 4,
    });
  });

  it('ida y vuelta: lo guardado se relee igual', async () => {
    const all: Appearance = { scale: 1.25, font: 'georgia', radius: 12, style: 'classic', motion: false, glassMenus: true };
    expect(appearanceFromSettings(await save(all))).toEqual(all);
    // La letra de Windows y los menús opacos, elegidos ya en la v4, se quedan.
    const plain: AppearanceChoice = { font: 'system', glassMenus: false };
    expect(choiceFromSettings(await save(plain))).toEqual(plain);
  });

  it('sin tamaño elegido, sigue siendo automático tras tocar otra cosa', async () => {
    const big = { width: 3440, height: 1440 };
    const saved = await save({ radius: 12 });
    expect(appearanceFromSettings(saved, big, big).scale).toBeGreaterThan(1);
  });

  it('si alguien vuelve a la v3, toca un ajuste y regresa, no se queda sin lo nuevo', async () => {
    const saved = { ...(await save({ radius: 12 })), ...v3Settings({ uiRadius: 12 }) };
    expect(appearanceFromSettings(saved)).toEqual({ ...SOFT, radius: 12 });
  });

  it('settings con basura caen a lo de fábrica', () => {
    expect(appearanceFromSettings({ uiStyle: 'brutal', uiMotion: 'no', uiGlassMenus: null }, null, null)).toEqual(SOFT);
  });
});
