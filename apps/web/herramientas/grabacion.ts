/**
 * Plugin de Vite: deja `/beat.ogg`, el beat de la portada grabado con el motor
 * del repo. Se hace al construir, así que nunca suena distinto del que se toca.
 */

import { resolve } from 'node:path';
import { runnerImport, type Plugin, type ResolvedConfig } from 'vite';
import type * as Grabador from '../src/estudio/grabar';

const GRABADOR = 'src/estudio/grabar.ts';
export const GRABACION = 'beat.ogg';

export function grabacion(raiz: string): Plugin {
  let config: ResolvedConfig;
  let hecha: Uint8Array | null = null;

  return {
    name: 'orbit-web:grabacion',
    configResolved: (c) => void (config = c),

    async generateBundle() {
      const { module } = await runnerImport<typeof Grabador>(resolve(raiz, GRABADOR), {
        root: raiz,
        configFile: false,
        logLevel: 'error',
        resolve: { alias: config.resolve.alias },
      });
      this.emitFile({ type: 'asset', fileName: GRABACION, source: module.grabarBeat() });
    },

    configureServer(server) {
      server.middlewares.use(`/${GRABACION}`, (_req, res, next) => {
        void (async () => {
          hecha ??= ((await server.ssrLoadModule(`/${GRABADOR}`)) as typeof Grabador).grabarBeat();
          res.setHeader('Content-Type', 'audio/ogg');
          res.end(hecha);
        })().catch(next);
      });
    },
  };
}
