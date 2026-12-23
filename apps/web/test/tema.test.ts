/** `public/tema.js` se ejecuta suelto y antes que nada: aquí, contra un navegador de mentira. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const codigo = readFileSync(resolve(import.meta.dirname, '../public/tema.js'), 'utf8');

interface Visita {
  sistema?: 'dark' | 'light';
  guardado?: string | null;
  idiomas?: string[];
  pagina?: 'es' | 'en';
  dedo?: boolean;
  agente?: string;
}

/** Lo que queda puesto en `<html>` y en los dos `theme-color` al abrir la página. */
function abrir({ sistema = 'dark', guardado = null, idiomas = ['es-CO', 'es'], pagina = 'es', dedo = false, agente = 'Mozilla/5.0 (Windows NT 10.0)' }: Visita) {
  const raiz = { lang: pagina, dataset: {} as Record<string, string> };
  const colores = ['dark', 'light'].map((tema) => ({ media: `(prefers-color-scheme: ${tema})`, dataset: { tema } }));
  runInNewContext(codigo, {
    document: { documentElement: raiz, querySelectorAll: () => colores },
    localStorage: { getItem: () => { if (guardado === 'prohibido') throw new Error('sin permiso'); return guardado; } },
    matchMedia: (q: string) => ({ matches: q.includes('coarse') ? dedo : sistema === 'dark', addEventListener: () => undefined }),
    navigator: { languages: idiomas, userAgent: agente },
    addEventListener: () => undefined,
  });
  return { puesto: raiz.dataset, barra: colores.map((c) => c.media) };
}

describe('antes de pintar', () => {
  it('manda el tema elegido; si no hay, o no se puede leer, el del sistema', () => {
    const tema = (v: Visita) => abrir(v).puesto.theme;
    expect(tema({ sistema: 'dark' })).toBe('dark');
    expect(tema({ sistema: 'light' })).toBe('light');
    expect(tema({ sistema: 'dark', guardado: 'light' })).toBe('light');
    expect(tema({ sistema: 'light', guardado: 'cualquier cosa' })).toBe('light');
    expect(tema({ sistema: 'light', guardado: 'prohibido' })).toBe('light');
  });

  it('la barra del navegador va del color del tema que se ve, no del que tenga el sistema', () => {
    expect(abrir({ sistema: 'dark', guardado: 'light' }).barra).toEqual(['not all', 'all']);
    expect(abrir({ sistema: 'light' }).barra).toEqual(['not all', 'all']);
    expect(abrir({ sistema: 'dark' }).barra).toEqual(['all', 'not all']);
  });

  it('destaca el otro idioma solo si es el de quien visita', () => {
    const destaca = (idiomas: string[], pagina: 'es' | 'en') => 'otroIdioma' in abrir({ idiomas, pagina }).puesto;
    expect(destaca(['es-CO', 'en'], 'es')).toBe(false);
    expect(destaca(['en-US', 'es'], 'es')).toBe(true);
    expect(destaca(['es'], 'en')).toBe(true);
    expect(destaca(['pt-BR', 'es-AR'], 'es')).toBe(false);
    // Ni español ni inglés: la versión internacional.
    expect(destaca(['fr-FR'], 'es')).toBe(true);
    expect(destaca(['fr-FR'], 'en')).toBe(false);
  });

  it('en un móvil no se ofrece descargar un programa de Windows', () => {
    const lejos = (v: Visita) => 'lejos' in abrir(v).puesto;
    expect(lejos({ dedo: true, agente: 'Mozilla/5.0 (Linux; Android 15)' })).toBe(true);
    // Un portátil con pantalla táctil sí puede.
    expect(lejos({ dedo: true })).toBe(false);
    expect(lejos({})).toBe(false);
  });
});
