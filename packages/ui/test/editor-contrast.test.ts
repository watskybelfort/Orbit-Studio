/**
 * Lo que se edita se ve (V24-10 y DIS-06), en los tres temas del acabado suave.
 *
 * La auditoría midió letras a 1:1 con su fondo: el nombre del carril de batería
 * sobre tecla blanca, la «M» de silenciar en verde sobre verde, el Do del
 * teclado de Prisma. En todas la causa era la misma: el tema repinta el fondo en
 * una hoja y la letra se queda con el color de otra. Por eso se mide lo pintado
 * (`painted.ts`) y no una regla suelta.
 *
 * Los umbrales son la puerta de la v4.0 (92 §13): letra a 4,5:1, controles a 3:1.
 * Los caminos son los del DOM con la app abierta.
 */

import { describe, expect, it } from 'vitest';
import { ACCENT_PRESETS } from '../src/theme/palette';
import { THEMES, contrast, inkContrast, paint, shapeContrast, styleOf } from './painted';

const WINDOW = ['.workspace', 'section.iw.popup', '.iw-body'];
const ROLL = [...WINDOW, '.pianoroll', '.pr-main', '.pr-keyboard'];
const PRISMA = [...WINDOW, '.prisma', 'footer.prisma-keys', '.prisma-piano'];
const HEADERS = [...WINDOW, '.playlist', '.pl-main', '.pl-headers', '.pl-headers-scroll', '.pl-headers-inner'];
const RACK = [...WINDOW, '.rack'];
// Sin `.graph-view`: lleva una trama de puntos y la caja del nodo la tapa entera.
const NODE = [...WINDOW, '.graph', '.graph-canvas', '.graph-node.track'];

const key = (path: string[], state: string) => [...path.slice(0, -1), path.at(-1)! + state];

describe.each(THEMES)('tema %s', (theme) => {
  it.each([
    ['en reposo', ''],
    ['con el ratón encima', ':hover'],
    ['sonando', '.active'],
  ])('el nombre del carril de batería se lee %s', (_, state) => {
    expect(inkContrast(theme, [...ROLL, `.pr-key.pr-lane${state}`, 'span.pr-lane-label'])).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['Piano Roll', [...ROLL, '.pr-key'], 'span.pr-key-label'],
    ['Prisma', [...PRISMA, '.prisma-key'], 'span.prisma-key-label'],
  ])('las notas del teclado de %s se leen: 7:1 en reposo y 4,5:1 encendidas', (_, white, label) => {
    expect(inkContrast(theme, [...white, label])).toBeGreaterThanOrEqual(7);
    expect(inkContrast(theme, [...key(white, ':hover'), label])).toBeGreaterThanOrEqual(4.5);
    expect(inkContrast(theme, [...key(white, '.active'), label])).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['blanca del Piano Roll', [...ROLL, '.pr-key']],
    ['negra del Piano Roll', [...ROLL, '.pr-key.black']],
    ['blanca de Prisma', [...PRISMA, '.prisma-key']],
    ['negra de Prisma', [...PRISMA, '.prisma-key.black']],
  ])('la tecla %s se enciende cuando suena', (_, at) => {
    for (const last of ['theme', 'panel'] as const) {
      expect(contrast(paint(theme, key(at, '.active'), { last }).fill, paint(theme, at, { last }).fill)).toBeGreaterThan(1.3);
    }
  });

  it('la «M» de la pista se lee sonando y silenciada', () => {
    expect(inkContrast(theme, [...HEADERS, '.pl-track', 'button.pl-led.on'])).toBeGreaterThanOrEqual(4.5);
    expect(inkContrast(theme, [...HEADERS, '.pl-track.muted', 'button.pl-led'])).toBeGreaterThanOrEqual(4.5);
  });

  it('el nombre y el destino de una pista silenciada se siguen leyendo', () => {
    expect(inkContrast(theme, [...HEADERS, '.pl-track.muted', 'button.pl-track-name'])).toBeGreaterThanOrEqual(4.5);
    expect(inkContrast(theme, [...HEADERS, '.pl-track.muted', 'button.pl-route'])).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['de la pista', [...HEADERS, '.pl-track.muted', 'button.pl-led']],
    // El piloto se dibuja a 9 px dentro de un botón de 24.
    ['del canal', [...RACK, '.rack-rows', '.rack-loose', '.rack-row', 'button.rack-led', 'button.rack-led::before']],
    ['del canal elegido', [...RACK, '.rack-rows', '.rack-loose', '.rack-row.sel', 'button.rack-led', 'button.rack-led::before']],
  ])('el LED %s, apagado, sigue siendo un botón que se ve', (_, led) => {
    expect(shapeContrast(theme, led)).toBeGreaterThanOrEqual(3);
  });

  it.each(['.graph-port.out', '.graph-port.send'])('el puerto %s del Enrutado se ve, y su flecha', (port) => {
    expect(shapeContrast(theme, [...NODE, `span${port}`])).toBeGreaterThanOrEqual(3);
    expect(inkContrast(theme, [...NODE, `span${port}`])).toBeGreaterThanOrEqual(4.5);
  });

  // El puerto va a caballo del borde. Si el nodo recorta, se ve medio y la mitad
  // de fuera no se puede agarrar.
  it('el nodo del Enrutado no recorta sus puertos', () => {
    expect(styleOf(theme, NODE, 'overflow')).toBe('visible');
  });

  it.each([
    ['Exportar', [...WINDOW, '.o-form', '.o-form__body', '.o-grp', 'h3.o-grp__title']],
    ['Colaboración', [...WINDOW, '.collab', 'h3.collab-heading']],
    ['Editor de canal', [...WINDOW, '.chan', '.chan-body', '.chan-tab', 'section.chan-group', 'h4.chan-group-title']],
    ['los atajos', ['.popup', '.sc-body', '.sc-group-title']],
    ['la paleta', ['.popup', '.o-find', '.o-find__list', '.o-find__group', '.o-find__title']],
    ['la barra del Piano Roll', [...WINDOW, '.pianoroll', '.pr-toolbar-host', '.pr-toolbar', '.pr-group', 'span.pr-group-label']],
  ])('la cabecera de %s se lee', (_, path) => {
    expect(inkContrast(theme, path)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['Prisma', [...WINDOW, '.prisma', '.prisma-main', 'aside.prisma-rail', '.prisma-cats', 'button.prisma-cat', 'span.prisma-count']],
    ['Nova', [...WINDOW, '.nova', '.nova-cats', 'button.nova-cat', 'span.nova-count']],
  ])('la cuenta de una categoría de %s se lee', (_, path) => {
    expect(inkContrast(theme, path)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['con canales', 'button.rack-filter'],
    ['sin canales', 'button.rack-filter.empty'],
  ])('un filtro del rack %s se lee, y su cuenta', (_, filter) => {
    const path = [...RACK, '.rack-filters', filter];
    expect(inkContrast(theme, path)).toBeGreaterThanOrEqual(4.5);
    expect(inkContrast(theme, [...path, 'span.rack-filter-count'])).toBeGreaterThanOrEqual(4.5);
  });
});

/** Estos rellenos salen del acento, y el acento lo elige quien usa la app. */
describe.each(ACCENT_PRESETS)('con el acento %s', (accent) => {
  it.each([
    ['la nota de la tecla que suena', [...ROLL, '.pr-key.active', 'span.pr-key-label']],
    ['el carril que suena', [...ROLL, '.pr-key.pr-lane.active', 'span.pr-lane-label']],
    ['la nota de la tecla de Prisma', [...PRISMA, '.prisma-key.active', 'span.prisma-key-label']],
    ['la flecha del puerto', [...NODE, 'span.graph-port.out']],
  ])('se lee %s', (_, path) => {
    for (const theme of THEMES) expect(inkContrast(theme, path, { accent })).toBeGreaterThanOrEqual(4.5);
  });
});
