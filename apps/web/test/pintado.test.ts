/**
 * La web lee el código de los paquetes (proyecto, motor, iconos). Aquí se
 * comprueba que, con lo que haya hoy en ellos, las páginas se siguen pintando.
 */

import { describe, expect, it } from 'vitest';
import { archivoDe, IDIOMAS } from '../src/datos/rutas';
import { pintarPaginas } from '../src/paginas/pintar';
import { TEXTOS } from '../src/textos';

const paginas = pintarPaginas();

describe('las páginas salen pintadas', () => {
  it('cada ruta, a su archivo', () => {
    expect(archivoDe('/')).toBe('index.html');
    expect(archivoDe('/en/')).toBe('en/index.html');
    expect(archivoDe('/privacidad')).toBe('privacidad.html');
    expect(new Set(paginas.map((p) => p.archivo)).size).toBe(paginas.length);
  });

  it.each(IDIOMAS)('en %s: idioma declarado, un solo h1 y todo el texto en el HTML', (idioma) => {
    const { html } = paginas.find((p) => p.ruta === (idioma === 'es' ? '/' : '/en/'))!;
    expect(html).toMatch(new RegExp(`^<!doctype html>\\n<html lang="${idioma}">`));
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain(TEXTOS[idioma].beat.texto);
    expect(html).toContain(`<title>${TEXTOS[idioma].inicio.titulo}</title>`);
  });
});
