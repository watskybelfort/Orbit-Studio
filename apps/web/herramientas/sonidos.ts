/** Plugin de Vite: deja en `/sonidos/` las baterías que pide el compositor, sacadas de la fábrica de la app. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runnerImport, type Plugin, type ResolvedConfig } from 'vite';
import type * as Horno from '../src/compositor/hornear';

const HORNO = 'src/compositor/hornear.ts';

export function sonidos(raiz: string): Plugin {
  let config: ResolvedConfig;
  const leer = (archivo: string) => readFileSync(resolve(raiz, '../../packages/sound-library/factory', archivo));

  return {
    name: 'orbit-web:sonidos',
    configResolved: (c) => void (config = c),

    async generateBundle() {
      const { module } = await runnerImport<typeof Horno>(resolve(raiz, HORNO), {
        root: raiz,
        configFile: false,
        logLevel: 'error',
        resolve: { alias: config.resolve.alias },
      });
      for (const { ruta, bytes } of module.hornear(leer)) this.emitFile({ type: 'asset', fileName: ruta.slice(1), source: bytes });
    },

    configureServer(server) {
      let hechos: Map<string, Uint8Array> | null = null;
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/sonidos/')) return next();
        void (async () => {
          hechos ??= new Map(((await server.ssrLoadModule(`/${HORNO}`)) as typeof Horno).hornear(leer).map((h) => [h.ruta, h.bytes]));
          const bytes = hechos.get(req.url!);
          if (!bytes) return next();
          res.setHeader('Content-Type', 'audio/flac');
          res.end(bytes);
        })().catch(next);
      });
    },
  };
}
