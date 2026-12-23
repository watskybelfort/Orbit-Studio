/**
 * Las piezas se leen: en los tres temas, en reposo, con el puntero encima y pulsadas,
 * sobre una ventana y sobre una tarjeta. Texto a 4,5:1; marcas y mandos, a 3:1, menos el
 * pulgar del segmentado, que va a 2:1 y con su letra en seminegrita (92 §13).
 *
 * Se mira lo que queda pintado (`painted.ts`), no una regla suelta: si otra hoja ganara
 * a la de la pieza, aquí se vería.
 */
import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS } from '../src/theme/palette';
import { throughGlass } from './glass';
import { THEMES, colorOf, contrast, over, paint, styleOf, token, type Path, type Rgba, type Theme } from './painted';

const WINDOW: Path = ['.workspace', 'section.iw.popup'];
const CARD: Path = [...WINDOW, '.o-list'];
const PLACES: [string, Path][] = [['ventana', WINDOW], ['tarjeta', CARD]];

/** Un botón con su tinta puesta: va entre el relleno y la letra. */
function inked(theme: Theme, place: Path, look: string, state: string, accent?: string): { ink: Rgba; fill: Rgba } {
  const own = `button.o-btn[data-look=${look}]${state}`;
  const { ink, fill } = paint(theme, [...place, own], { accent });
  const veil: Path = [...place, own, `${own}::before`];
  const color = styleOf(theme, veil, 'background', { accent }) === 'currentColor' ? ink : colorOf(theme, veil, 'background', { accent });
  return { ink, fill: over([color[0], color[1], color[2], Number(styleOf(theme, veil, 'opacity'))], fill) };
}

const STATES = ['', ':hover', ':hover:active'];

describe.each(THEMES)('tema %s', (theme) => {
  describe.each(PLACES)('sobre una %s', (_, place) => {
    it.each(['fill', 'tint', 'gray', 'plain', 'danger'])('botón %s, en los tres estados', (look) => {
      for (const state of STATES) {
        const { ink, fill } = inked(theme, place, look, state);
        expect(contrast(ink, fill), state || 'reposo').toBeGreaterThanOrEqual(4.5);
      }
    });

    it.each(ACCENT_PRESETS)('botón lleno, teñido y sin fondo con el acento %s', (accent) => {
      for (const look of ['fill', 'tint', 'plain']) {
        for (const state of STATES) {
          const { ink, fill } = inked(theme, place, look, state, accent);
          expect(contrast(ink, fill), `${look} ${state || 'reposo'}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it('botón de icono, apagado y encendido', () => {
      for (const on of ['', '[aria-pressed=true]']) {
        for (const state of STATES) {
          const { ink, fill } = paint(theme, [...place, `button.o-ib${on}${state}`]);
          expect(contrast(ink, fill), `${on} ${state}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it('segmentado: la letra de las dos, y el pulgar sobre su pista', () => {
      const track = paint(theme, [...place, '.o-seg']).fill;
      const thumb = paint(theme, [...place, '.o-seg', '.o-seg::before']).fill;
      for (const state of STATES) {
        const other = paint(theme, [...place, '.o-seg', `button${state}`]);
        expect(contrast(other.ink, other.fill), state).toBeGreaterThanOrEqual(4.5);
        expect(contrast(paint(theme, [...place, '.o-seg', `button[aria-checked=true]${state}`]).ink, thumb), state).toBeGreaterThanOrEqual(4.5);
      }
      // En claro el pulgar es blanco sobre gris claro: lo dibujan su sombra y la seminegrita.
      if (theme !== 'light') expect(contrast(thumb, track)).toBeGreaterThanOrEqual(2);
      expect(styleOf(theme, [...place, '.o-seg', 'button[aria-checked=true]'], 'font-weight')).toBe('600');
    });

    it('selector y campo, con lo escrito y con el texto gris', () => {
      for (const state of ['', ':hover', ':open']) {
        const { ink, fill } = paint(theme, [...place, `select.o-sel${state}`]);
        expect(contrast(ink, fill), `selector ${state}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const state of ['', ':hover']) {
        const field = [...place, `label.o-fld${state}`];
        const { ink, fill } = paint(theme, [...field, 'input']);
        expect(contrast(ink, fill), `campo ${state}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(token(theme, '--text-dim'), fill), `texto gris ${state}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('las notas y los errores', () => {
      for (const piece of ['p.o-grp__note', 'p.o-grp__note[data-kind=error]', 'span.o-field__error', 'span.o-sl__value', '.o-empty']) {
        const { ink, fill } = paint(theme, [...place, piece]);
        expect(contrast(ink, fill), piece).toBeGreaterThanOrEqual(4.5);
      }
    });

    // El pomo y su pista: lo que dice dónde está el valor.
    it.each(ACCENT_PRESETS)('interruptor y deslizador se ven con el acento %s', (accent) => {
      const back = paint(theme, [...place, 'span']).fill;
      const track = [...place, 'span.o-sl'];
      expect(contrast(paint(theme, [...track, 'span.o-sl__fill'], { accent }).fill, back)).toBeGreaterThanOrEqual(3);
      const thumb = paint(theme, [...track, 'span.o-sl::after']).fill;
      const edge = over(token(theme, '--thumb-edge'), back);
      expect(Math.max(contrast(thumb, back), contrast(edge, back))).toBeGreaterThanOrEqual(3);
      const on = paint(theme, [...place, 'button.o-sw[aria-checked=true]']).fill;
      expect(contrast(on, back)).toBeGreaterThanOrEqual(3);
    });
  });

  it('una fila de la lista: nombre, segunda línea y valor, también señalada, pulsada y elegida', () => {
    for (const state of ['', ':hover', ':hover:active', '[aria-current=true]']) {
      for (const inside of ['span.o-cell__text', 'span.o-cell__detail', 'span.o-cell__value', 'span.o-cell__chevron']) {
        const { ink, fill } = paint(theme, [...CARD, `button.o-cell${state}`, inside]);
        expect(contrast(ink, fill), `${inside} ${state}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('las fichas de color: el icono blanco sobre cada una', () => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const { ink, fill } = paint(theme, [...CARD, 'button.o-cell', `span.o-tile[data-tile=${n}]`]);
      expect(contrast(ink, fill), `ficha ${n}`).toBeGreaterThanOrEqual(3);
    }
  });

  // El cristal deja pasar lo que tenga debajo.
  it('un aviso se lee sobre cualquier clip: la frase, la acción con cada acento y el icono', () => {
    const notice: Path = ['.o-notice'];
    const words = [
      token(theme, '--text'),
      ...ACCENT_PRESETS.map((accent) => colorOf(theme, [...notice, 'button.o-btn[data-look=plain]'], 'color', { accent })),
    ];
    const icons = ['success', 'warning', 'error'].map((kind) => colorOf(theme, [`.o-notice[data-kind=${kind}]`, 'svg'], 'color'));
    for (const [name, fill] of throughGlass(theme, notice)) {
      expect(Math.min(...words.map((ink) => contrast(ink, fill))), name).toBeGreaterThanOrEqual(4.5);
      expect(Math.min(...icons.map((ink) => contrast(ink, fill))), name).toBeGreaterThanOrEqual(3);
    }
  });

  it('la lista de un selector, también: las opciones, la que no se puede elegir y la marca', () => {
    const rows = ['option', 'option:hover', 'option:disabled'].map((option): [Rgba, Rgba] => {
      const path: Path = ['select.o-sel', option];
      return [colorOf(theme, path, 'color'), colorOf(theme, path, 'background')];
    });
    const marks = ACCENT_PRESETS.map((accent) => colorOf(theme, ['select.o-sel', 'option:checked', 'option:checked::checkmark'], 'background', { accent }));
    for (const [name, fill] of throughGlass(theme, ['select.o-sel', 'select.o-sel::picker(select)'])) {
      expect(Math.min(...rows.map(([ink, row]) => contrast(ink, over(row, fill)))), name).toBeGreaterThanOrEqual(4.5);
      expect(Math.min(...marks.map((mark) => contrast(mark, fill))), name).toBeGreaterThanOrEqual(3);
    }
  });
});
