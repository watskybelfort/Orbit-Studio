/**
 * Las esquinas del acabado suave (DIS-15, IOS-06): todas siguen al radio que elige cada
 * uno en Ajustes, y la curva continua va solo en lo opaco.
 *
 * La auditoría contó 19 radios distintos escritos a mano: mover el ajuste cambiaba las
 * ventanas y dejaba igual los botones de dentro.
 */
import { describe, expect, it } from 'vitest';
import { whoSets } from './css-rules';
import { styleOf, type Path } from './painted';

const radius = (path: Path, px?: string) => styleOf('dark', path, 'border-radius', px === undefined ? {} : { user: { '--radius': px } });

/** Dibujos: pistas, pomos, barras y notas en miniatura. */
const DRAWN = /fader|scroll__thumb|meter|slider|swatch|color|preview|progress|gcell|\.tp-|pr-key|\.pl-led|::|\.knob-/;
/** Los avisos son cápsulas siempre (IOS-17), y los diálogos llevan el de las hojas por ser `<dialog>`. */
const OTHER = /\.toast$|\.app-notice$|^\.o-notice$|^\.(?:about|sc|name-dialog)$/;
/** El Mixer y los efectos, los menús: los rehace su propia pieza. */
const PENDING = /\.strip|\.vocal-chain-btn|\.track-rec-btn|\.send-|\.fx|\.param-menu/;
/** Los de antes: solo se pintan en «Clásico», que no sigue al ajuste. */
const CLASSIC = /-select$|select:not\(\.o-sel\)$|^\.(?:chan-(?:btn|tabbtn|tab-count|tabs)|about-|name-dialog__|start-screen|studio-guide__close|studio-guide \.tbtn|sc-(?:search|close)|settings-search$|gal-source$)|^\.(?:cmp|exp)-(?:input|seg|btn|export|repeat|cancel)/;

describe('esquinas', () => {
  it('siguen al radio de cada uno', () => {
    const byHand = (v: string | null) => /(?:^|\s)(?:[4-9]|[12]\d)px/.test(v ?? '');
    const fixed = whoSets('border-radius', byHand).filter(({ path }) => byHand(radius(path)) && radius(path) === radius(path, '14px'));
    expect(fixed.map((r) => r.selector).filter((s) => ![DRAWN, OTHER, PENDING, CLASSIC].some((r) => r.test(s)))).toEqual([]);
  });

  it('la curva continua no va nunca con desenfoque', () => {
    const curved = whoSets('corner-shape', (v) => v !== 'round');
    expect(curved.length).toBeGreaterThan(5);
    for (const { selector, path } of curved) {
      expect(['none', null], selector).toContain(styleOf('dark', path, 'backdrop-filter'));
    }
  });
});
