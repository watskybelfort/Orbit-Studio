/**
 * Plugin de Vite: las páginas son TSX y salen ya pintadas.
 *
 * Al construir, `pintar.tsx` se ejecuta una vez y cada página entra en Rollup
 * como un HTML más, así que Vite le resuelve estilos, letras, imágenes y
 * módulos igual que a un `index.html` escrito a mano. En desarrollo se pinta en
 * cada petición: guardar un `.tsx` recarga la página.
 */

import { resolve } from 'node:path';
import { normalizePath, runnerImport, type Plugin } from 'vite';
import type * as Pintor from '../src/paginas/pintar';

const PINTOR = 'src/paginas/pintar.tsx';

export function paginas(raiz: string): Plugin {
  const html = new Map<string, string>();
  let mapa: ReturnType<typeof Pintor.pintarMapa> = [];

  return {
    name: 'orbit-web:paginas',
    enforce: 'pre',

    async config(config, { command }) {
      if (command !== 'build') return undefined;
      const { module } = await runnerImport<typeof Pintor>(resolve(raiz, PINTOR), {
        root: raiz,
        configFile: false,
        logLevel: 'error',
        resolve: config.resolve,
      });
      for (const p of module.pintarPaginas()) html.set(normalizePath(resolve(raiz, p.archivo)), p.html);
      mapa = module.pintarMapa();
      return { build: { rollupOptions: { input: [...html.keys()] } } };
    },

    resolveId: (id) => (html.has(id) ? id : undefined),
    load: (id) => html.get(id),
    generateBundle() {
      for (const { archivo, texto } of mapa) this.emitFile({ type: 'asset', fileName: archivo, source: texto });
    },

    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const ruta = new URL(req.url ?? '/', 'http://localhost').pathname;
        void (async () => {
          const { pintarPaginas } = (await server.ssrLoadModule(`/${PINTOR}`)) as typeof Pintor;
          const pagina = pintarPaginas().find((p) => p.ruta === ruta);
          if (!pagina) return next();
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(await server.transformIndexHtml(ruta, pagina.html));
        })().catch(next);
      });
    },

    hotUpdate({ file, server }) {
      // Lo que solo se usa al pintar no está en el grafo del navegador: sin esto no se recargaría.
      if (/\/src\/(paginas|textos|datos)\//.test(file)) server.ws.send({ type: 'full-reload' });
    },
  };
}
