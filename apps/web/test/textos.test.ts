/** Las reglas de cómo escribe la web: docs/AUDIT/2026-12-23/09-web.md, §4.4 y §17. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IDIOMAS } from '../src/datos/rutas';
import { TEXTOS } from '../src/textos';

/** Todas las frases, con su camino: `beat.titular1`. */
function frases(o: object, camino = ''): [string, string][] {
  return Object.entries(o).flatMap(([k, v]: [string, unknown]) => (typeof v === 'string' ? [[camino + k, v] as [string, string]] : frases(v as object, `${camino}${k}.`)));
}
const palabras = (t: string) => t.split(/\s+/).length;

describe.each(IDIOMAS)('los textos en %s', (idioma) => {
  const todas = frases(TEXTOS[idioma]);

  it('ni rayas largas, ni puntos suspensivos sueltos, ni frases vacías', () => {
    expect(todas.filter(([, t]) => !t.trim() || /[—–]|\.\.\./.test(t))).toEqual([]);
  });

  it('no prometen lo que no se puede señalar en el código', () => {
    const vetadas = /profesional|revolucion|sin límites|potente|la ia que|el único|alternativa a fl|compatible con tus plugins|professional|powerful|unlimited|seamless|unleash|elevate|next-gen|the only|fl studio alternative/i;
    expect(todas.filter(([, t]) => vetadas.test(t))).toEqual([]);
  });

  it('titulares de ocho palabras como mucho, y párrafos de veinticinco', () => {
    expect(todas.filter(([k, t]) => /titular/.test(k) && palabras(t) > 8)).toEqual([]);
    expect(todas.filter(([k, t]) => /\.texto$/.test(k) && palabras(t) > 25)).toEqual([]);
    expect(palabras(TEXTOS[idioma].beat.texto)).toBeLessThanOrEqual(20);
  });

  it('caben en un buscador: título de 60 caracteres y descripción de 160', () => {
    expect(TEXTOS[idioma].inicio.titulo.length).toBeLessThanOrEqual(60);
    expect(TEXTOS[idioma].inicio.descripcion.length).toBeLessThanOrEqual(160);
  });

  it('las letras recortadas tienen todos los caracteres', () => {
    const extra = readFileSync(resolve(import.meta.dirname, '../src/estilo/letra-caracteres.txt'), 'utf8');
    const faltan = new Set(todas.flatMap(([, t]) => [...t]).filter((c) => !/[ -~]/.test(c) && !extra.includes(c)));
    // Si falta uno: añádelo a letra-caracteres.txt y vuelve a pasar herramientas/letra.py.
    expect([...faltan]).toEqual([]);
  });
});
