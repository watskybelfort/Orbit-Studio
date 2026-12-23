/** Lo que un lector de pantalla necesita del HTML, en cada página: títulos en orden, nombres para todo y referencias que existen. */

import { describe, expect, it } from 'vitest';
import { pintarPaginas } from '../src/paginas/pintar';

describe.each(pintarPaginas())('$ruta', ({ html }) => {
  const atributos = (nombre: string) => [...html.matchAll(new RegExp(`\\s${nombre}="([^"]+)"`, 'g'))].flatMap((m) => m[1]!.split(' '));

  it('un solo h1, y ningún nivel saltado', () => {
    const niveles = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    expect(niveles.filter((n) => n === 1)).toHaveLength(1);
    niveles.reduce((antes, n) => { expect(n).toBeLessThanOrEqual(antes + 1); return n; }, 0);
  });

  it('cada id es único, y lo que se nombra existe', () => {
    const ids = atributos('id');
    expect(ids).toHaveLength(new Set(ids).size);
    for (const a of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) for (const id of atributos(a)) expect(ids, `${a}=${id}`).toContain(id);
  });

  it('botones, enlaces e imágenes tienen nombre', () => {
    for (const [todo, , attrs, dentro] of html.matchAll(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
      expect(/aria-label(ledby)?="[^"]+"/.test(attrs!) || dentro!.replace(/<[^>]+>/g, '').trim() !== '', todo!.slice(0, 120)).toBe(true);
    }
    for (const [img] of html.matchAll(/<img\b[^>]*>/g)) expect(img).toMatch(/\salt=/);
  });
});
