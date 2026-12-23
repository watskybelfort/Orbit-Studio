/**
 * La tinta de los estados se lee en los tres temas.
 *
 * El verde, el ámbar y el rojo de los medidores son colores de BARRA: sobre
 * blanco, el verde queda en 2,2:1 y el amarillo en 1,6:1, así que una etiqueta
 * con ese color se lee como decoración. Cuando el estado es texto se usa su token
 * `*-ink`, y aquí se mide cada uno sobre todo lo que puede tener debajo: el fondo,
 * la barra, una ventana y una celda, y los rellenos de «bajo el puntero», «en
 * reposo» y «elegido» sobre las dos últimas.
 *
 * Los colores salen de la cascada entera (`painted.ts`), no de leer un archivo:
 * los tokens viven repartidos entre `v4.css`, `compat.css` y `tokens.css`.
 */
import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS } from '../src/theme/palette';
import { readSuave } from './read-source';
import { THEMES, contrast, over, styleOf, token, type Rgba, type Theme } from './painted';

const native = readSuave();

const INKS = [
  '--text', '--text-dim', '--accent-ink', '--on-ink', '--rec-ink', '--danger-ink', '--warn-ink',
  '--meter-ink', '--meter-hot-ink', '--meter-clip-ink',
];

/** Lo que puede haber debajo de una letra en un tema, ya compuesto. */
function surfaces(theme: Theme, accent?: string): Record<string, Rgba> {
  const window = token(theme, '--window');
  const cell = token(theme, '--cell');
  const out: Record<string, Rgba> = { ventana: window, celda: cell };
  // En acrílico el fondo y la barra dejan ver el escritorio: eso lo mide acrylic-contrast.
  if (theme !== 'acrylic') Object.assign(out, { fondo: token(theme, '--bg'), barra: token(theme, '--chrome') });
  for (const fill of ['--fill-2', '--fill-3', '--accent-soft']) {
    out[`ventana + ${fill}`] = over(token(theme, fill, { accent }), window);
    out[`celda + ${fill}`] = over(token(theme, fill, { accent }), cell);
  }
  return out;
}

describe.each(THEMES)('tema %s: toda letra pasa 4,5:1', (theme) => {
  it.each(INKS)('%s', (ink) => {
    for (const [where, bg] of Object.entries(surfaces(theme))) {
      expect(contrast(token(theme, ink), bg), `${ink} sobre ${where}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(ACCENT_PRESETS)('con el acento %s: su tinta como letra, y letra blanca en su relleno', (accent) => {
    const ink = token(theme, '--accent-ink', { accent });
    for (const [where, bg] of Object.entries(surfaces(theme, accent))) {
      expect(contrast(ink, bg), where).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(token(theme, '--on-accent'), token(theme, '--accent-fill', { accent }))).toBeGreaterThanOrEqual(4.5);
  });

  // El arco de una perilla, el relleno de un deslizador, el borde de lo elegido: 3:1.
  it.each(ACCENT_PRESETS)('con el acento %s: lo que marca sin ser letra pasa 3:1', (accent) => {
    for (const name of ['--window', '--cell']) {
      expect(contrast(token(theme, '--accent-mark', { accent }), token(theme, name)), name).toBeGreaterThanOrEqual(3);
    }
  });

  it('letra blanca sobre el rojo de grabar', () => {
    expect(contrast([255, 255, 255, 1], token(theme, '--rec-fill'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Clásico no se entera de los nombres nuevos', () => {
  it.each(THEMES)('tema %s: valen lo que ya había', (theme) => {
    const classic = (name: string) => styleOf(theme, [], name, { style: 'classic' });
    for (const name of ['--accent-fill', '--accent-mark', '--accent-ink']) expect(classic(name)).toBe(classic('--accent'));
    expect(classic('--on')).toBe(classic('--meter'));
    expect(classic('--on-ink')).toBe(classic('--meter-ink'));
    expect(classic('--rec')).toBe(classic('--danger'));
    expect(classic('--rec-ink')).toBe(classic('--danger-ink'));
  });

  it('en oscuro su tinta sigue siendo el color del medidor', () => {
    const classic = (name: string) => styleOf('dark', [], name, { style: 'classic' });
    for (const name of ['--meter', '--meter-hot', '--meter-clip', '--danger', '--warn']) expect(classic(`${name}-ink`)).toBe(classic(name));
  });
});

describe('La capa suave usa tinta, no el color de la barra, cuando el estado es texto', () => {
  it('ninguna regla suave pinta texto con un color de medidor crudo', () => {
    expect(native).not.toMatch(
      /color:\s*var\(--(?:meter|meter-hot|meter-clip|danger|warn)\);/,
    );
  });

  const marker = native.indexOf('19. Tinta de los estados');
  // El marcador cae DENTRO del comentario de la sección: hay que saltar hasta
  // su cierre; si no, el texto del comentario se toma como selector.
  const section = native
    .slice(native.indexOf('*/', marker) + 2)
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...section.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1]!.split(',').map((s) => s.trim()).filter(Boolean),
    body: m[2]!,
  }));

  const expected: [string, string][] = [
    ['.scope-lufs-val', '--meter-ink'],
    ['.strip-lufs-val', '--meter-ink'],
    ['.hist-who.remote', '--meter-ink'],
    ['.scope-lufs-val.hot', '--meter-hot-ink'],
    ['.exp-warn', '--meter-hot-ink'],
    ['.exp-error', '--meter-clip-ink'],
    ['.collab-error', '--meter-clip-ink'],
    ['.pl-color-warn', '--danger-ink'],
    ['.ver-diff-hint', '--warn-ink'],
  ];

  it.each(expected)('%s se pinta con %s', (selector, name) => {
    const full = `html[data-style='soft'] ${selector}`;
    const rule = rules.find((r) => r.selectors.includes(full));
    expect(rule, `no hay regla para ${full}`).toBeTruthy();
    expect(rule!.body).toMatch(new RegExp(`color:\\s*var\\(${name}\\)`));
  });
});
