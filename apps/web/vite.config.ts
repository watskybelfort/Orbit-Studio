import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { cabeceras } from './herramientas/cabeceras';
import { grabacion } from './herramientas/grabacion';
import { paginas } from './herramientas/paginas';
import { sonidos } from './herramientas/sonidos';

const raiz = import.meta.dirname;

/**
 * Cargar un módulo de `core` no hace nada por sí solo: el que nadie usa no viaja. Sin decírselo, el motor se llevaba
 * los presets de Prisma, los de efectos y las plantillas, que son de quien compone el proyecto y no de quien lo toca.
 */
const treeshake = { moduleSideEffects: (id: string) => !/\/packages\/core\/src\//.test(id) };

export default defineConfig({
  root: raiz,
  // Una dirección que no existe es un 404, no la portada.
  appType: 'mpa',
  // La web compila los paquetes del repo, no una copia: si el motor cambia, la demo cambia.
  resolve: { alias: [{ find: /^@orbit\/([a-z-]+)$/, replacement: `${resolve(raiz, '../../packages')}/$1/src/index.ts` }] },
  // Solo en este equipo. La app usa el 5900 (ver electron.vite.config.ts por los rangos reservados de Windows).
  server: { host: '127.0.0.1', port: 5190, strictPort: true },
  preview: { host: '127.0.0.1', port: 5191, strictPort: true },
  plugins: [paginas(raiz), grabacion(raiz), sonidos(raiz), cabeceras(raiz)],
  worker: { rollupOptions: { treeshake } },
  build: {
    // El mismo minificado que la app, el que `tools/qa/minify-bitexact.test.ts` prueba que no cambia el sonido.
    minify: 'esbuild',
    modulePreload: { polyfill: false },
    // Nada incrustado en el HTML ni en el CSS: la política de seguridad no deja pasar más que archivos propios.
    assetsInlineLimit: 0,
    rollupOptions: { treeshake },
  },
});
