import { describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { LOOKS, splitList, splitPseudo, withStates } from './css-volcado.mjs';

describe('css-volcado: los estados se prueban sin ratón', () => {
  it('cada estado vale también para su marca, con la misma especificidad', () => {
    expect(withStates('.a:hover { color: red }')).toBe(".a:is(:hover,[data-qa~='hover']) { color: red }");
    expect(withStates('.a:not(:active) .b:focus-visible {}')).toBe(".a:not(:is(:active,[data-qa~='active'])) .b:is(:focus-visible,[data-qa~='focus-visible']) {}");
  });

  it('detrás de un pseudoelemento se deja: ahí un :is() invalidaría la regla', () => {
    for (const css of ['.a::-webkit-scrollbar-thumb:hover {}', '::-webkit-slider-thumb:active {}', '.a:focus-ring {}']) expect(withStates(css)).toBe(css);
    expect(withStates('.a:hover::before {}')).toBe(".a:is(:hover,[data-qa~='hover'])::before {}");
  });
});

describe('css-volcado: a qué elemento se le pregunta', () => {
  it('parte la lista sin romper lo de dentro de un paréntesis', () => {
    expect(splitList('.a, .b:not(.c, .d:is(.e, .f)), .g')).toEqual(['.a', '.b:not(.c, .d:is(.e, .f))', '.g']);
  });

  it('separa el pseudoelemento; sin elemento delante, son todos', () => {
    expect(splitPseudo('.a .b')).toEqual({ host: '.a .b', pseudo: null });
    expect(splitPseudo('.a::before')).toEqual({ host: '.a', pseudo: '::before' });
    expect(splitPseudo(".x ::-webkit-scrollbar-thumb:hover")).toEqual({ host: '.x *', pseudo: '::-webkit-scrollbar-thumb' });
    expect(splitPseudo('::selection')).toEqual({ host: '*', pseudo: '::selection' });
  });
});

it('css-volcado mira los tres temas en los dos acabados', () => {
  const seen = Object.values(LOOKS as Record<string, Record<string, string>>).map((l) => `${l['data-theme']} ${l['data-style']}`);
  for (const theme of ['dark', 'light', 'acrylic']) for (const style of ['soft', 'classic']) expect(seen).toContain(`${theme} ${style}`);
});
