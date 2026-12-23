/**
 * Lee `public/_headers` como lo hace Cloudflare y lo aplica en `vite preview`.
 *
 * Una política de seguridad que solo existe en producción se rompe en
 * producción. Con esto, el motor suena en local bajo la misma.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

interface Regla {
  ruta: RegExp;
  poner: [string, string][];
  quitar: string[];
}

export function leerCabeceras(texto: string): Regla[] {
  const reglas: Regla[] = [];
  for (const linea of texto.split(/\r?\n/)) {
    if (!linea.trim() || linea.startsWith('#')) continue;
    if (/^\S/.test(linea)) {
      const patron = linea.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      reglas.push({ ruta: new RegExp(`^${patron}$`), poner: [], quitar: [] });
      continue;
    }
    const regla = reglas.at(-1);
    if (!regla) throw new Error(`_headers: «${linea.trim()}» no cuelga de ninguna ruta`);
    const quitar = /^!\s*(\S+)$/.exec(linea.trim());
    const poner = /^([\w-]+):\s*(.+)$/.exec(linea.trim());
    if (quitar) regla.quitar.push(quitar[1]!.toLowerCase());
    else if (poner) regla.poner.push([poner[1]!.toLowerCase(), poner[2]!]);
    else throw new Error(`_headers: no entiendo «${linea.trim()}»`);
  }
  return reglas;
}

/** Todas las reglas que casan, en orden: lo repetido se suma con una coma, y `! Nombre` quita lo anterior. */
export function cabecerasDe(reglas: readonly Regla[], ruta: string): Record<string, string> {
  const cabeceras: Record<string, string> = {};
  for (const regla of reglas) {
    if (!regla.ruta.test(ruta)) continue;
    for (const nombre of regla.quitar) delete cabeceras[nombre];
    for (const [nombre, valor] of regla.poner) {
      cabeceras[nombre] = nombre in cabeceras ? `${cabeceras[nombre]}, ${valor}` : valor;
    }
  }
  return cabeceras;
}

export function cabeceras(raiz: string): Plugin {
  return {
    name: 'orbit-web:cabeceras',
    configurePreviewServer(server) {
      const dist = resolve(raiz, server.config.build.outDir);
      const reglas = leerCabeceras(readFileSync(resolve(dist, '_headers'), 'utf8'));
      server.middlewares.use((req, res, next) => {
        const ruta = new URL(req.url ?? '/', 'http://localhost').pathname;
        for (const [nombre, valor] of Object.entries(cabecerasDe(reglas, ruta))) res.setHeader(nombre, valor);
        next();
      });
      // Después de los archivos: lo que llega hasta aquí sin ser una página es un 404, con la suya.
      return () => {
        server.middlewares.use((req, res, next) => {
          const ruta = new URL(req.originalUrl ?? '/', 'http://localhost').pathname;
          const pedido = resolve(dist, `.${ruta.endsWith('/') ? `${ruta}index.html` : ruta}`);
          if (existsSync(pedido) || existsSync(`${pedido}.html`)) return next();
          const pagina = [ruta.startsWith('/en/') ? 'en/404.html' : '', '404.html']
            .filter(Boolean).map((p) => resolve(dist, p)).find((p) => existsSync(p));
          if (!pagina) return next();
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(readFileSync(pagina));
        });
      };
    },
  };
}
