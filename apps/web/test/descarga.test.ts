/** La descarga dice la verdad, y ningún enlace de la web lleva a un sitio que no existe. */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deGitHub } from '../herramientas/release.mjs';
import { IDIOMAS } from '../src/datos/rutas';
import { conDescarga, DESCARGA, REPOSITORIO } from '../src/datos/sitio';
import { pintarPaginas } from '../src/paginas/pintar';

const paginas = pintarPaginas();
const enlaces = (html: string) => [...html.matchAll(/<a\b[^>]*?href="([^"]+)"/g)].map((m) => m[1]!.replaceAll('&amp;', '&'));

describe('los enlaces', () => {
  it.each(paginas)('$ruta: cada página y cada ancla existen', ({ ruta, html }) => {
    const rotos = enlaces(html).filter((href) => {
      if (/^https:/.test(href)) return false;
      const { pathname, hash } = new URL(href, `http://web.test${ruta}`);
      const destino = paginas.find((p) => p.ruta === pathname);
      if (!destino) return !existsSync(resolve(import.meta.dirname, '../public', `.${pathname}`));
      return hash !== '' && !destino.html.includes(` id="${hash.slice(1)}"`);
    });
    expect(rotos).toEqual([]);
  });

  it('nada sale sin cifrar ni con un esquema raro', () => {
    for (const { html } of paginas) expect(enlaces(html).filter((h) => !/^(https:\/\/|\/|#)/.test(h))).toEqual([]);
  });
});

describe('el instalador', () => {
  it('es el de la versión que se dice, y del repositorio de Orbit', () => {
    expect(DESCARGA.url.startsWith(`${REPOSITORIO}/releases/download/v${DESCARGA.version}/`)).toBe(true);
    expect(DESCARGA.url).toMatch(/\.exe$/);
    expect(DESCARGA.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(DESCARGA.bytes).toBeGreaterThan(50e6);
  });

  it('su peso, su versión y su huella salen pintados, y no queda ningún hueco', () => {
    for (const { ruta, html } of paginas) expect(html.replace(/<script[\s\S]*?<\/script>/g, ''), ruta).not.toMatch(/\{\w+\}|undefined/);
    const suyas = paginas.filter((p) => /descargar$|download$/.test(p.ruta));
    expect(suyas).toHaveLength(IDIOMAS.length);
    for (const { html } of suyas) for (const dato of [DESCARGA.version, DESCARGA.sha256, DESCARGA.url]) expect(html).toContain(dato);
    expect(conDescarga('{fecha}', 'es')).toMatch(/^\d+ de \w+ de \d{4}$/);
  });

  it('no se apunta una versión a medias', () => {
    const exe = { name: 'a.exe', size: 9, state: 'uploaded', digest: `sha256:${'a'.repeat(64)}`, url: 'https://github.com/x/y/releases/download/v1.2.3/a.exe' };
    const buena = { tagName: 'v1.2.3', publishedAt: '2026-01-02T03:04:05Z', isDraft: false, isPrerelease: false, assets: [exe] };
    expect(deGitHub(buena)).toEqual({ version: '1.2.3', fecha: '2026-01-02', bytes: 9, sha256: 'a'.repeat(64), url: exe.url });
    const malas = [{ isDraft: true }, { assets: [] }, { assets: [exe, exe] }, { tagName: 'v1.2' }, ...[{ digest: null }, { state: 'starter' }, { url: 'https://otro.test/a.exe' }].map((m) => ({ assets: [{ ...exe, ...m }] }))];
    for (const mala of malas) expect(() => deGitHub({ ...buena, ...mala }), JSON.stringify(mala)).toThrow();
  });
});
