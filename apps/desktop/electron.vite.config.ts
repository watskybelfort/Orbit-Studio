import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { capaHoy } from '../../tools/vite/capa-hoy';

const r = (p: string) => resolve(__dirname, p);

// El alias de subruta va ANTES que el del paquete: el plugin de alias sustituye
// por prefijo y el orden de inserción decide.
const alias = {
  '@orbit/claude-bridge/node/ws-host': r('../../packages/claude-bridge/src/node/ws-host.ts'),
  '@orbit/claude-bridge/node/bridge-auth': r('../../packages/claude-bridge/src/node/bridge-auth.ts'),
  '@orbit/claude-bridge': r('../../packages/claude-bridge/src/index.ts'),
  '@orbit/core': r('../../packages/core/src/index.ts'),
  '@orbit/engine/analysis': r('../../packages/engine/src/analysis/index.ts'),
  '@orbit/engine': r('../../packages/engine/src/index.ts'),
  // La página de muestra de las piezas, `piezas.html`: solo se sirve en desarrollo.
  '@orbit/ui/kit/muestra': r('../../packages/ui/src/kit/muestra/index.tsx'),
  '@orbit/ui': r('../../packages/ui/src/index.ts'),
  '@orbit/collab': r('../../packages/collab/src/index.ts'),
  '@orbit/server': r('../../apps/server/src/index.ts'),
};

// Minificado (auditoría 05-H4): electron-vite deja `minify: false` por defecto
// también en el renderer, y el bundle entraba en el asar legible (4,3 MB el
// renderer, 0,8 MB el main). Con esbuild: la mitad de tamaño y ~70 ms menos de
// parseo en cada arranque. Ningún código depende del nombre de una función o
// clase (`constructor.name`, `fn.name`: 0 usos fuera de los tests), así que no
// hace falta `keepNames`. Que no cambia el sonido lo comprueba
// `tools/qa/minify-bitexact.test.ts`: el render del golden minificado con
// este mismo esbuild sale bit a bit igual que sin minificar.
const minify = 'esbuild' as const;

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      minify,
      outDir: 'out/main',
      emptyOutDir: true, // de `out` se empaqueta todo: que no quede nada de otra vez (tools/publicar.mjs)
      rollupOptions: {
        // El worker de IA es una entrada propia: corre en un worker_thread y
        // el main lo arranca por ruta (`out/main/ai-worker.js`).
        input: {
          index: r('src/main/index.ts'),
          'ai-worker': r('src/main/ai/ai-worker.ts'),
        },
        // Dependencias nativas opcionales de ws: no existen y no hacen falta.
        // La IA local NO se empaqueta en el bundle: onnxruntime-node trae
        // binarios nativos (.node + DLL) y transformers.js los carga por ruta,
        // así que viajan como `dependencies` de la app (electron-builder las
        // copia y desempaqueta del asar lo nativo).
        external: ['bufferutil', 'utf-8-validate', '@huggingface/transformers', 'onnxruntime-node', 'sharp'],
      },
    },
  },
  preload: {
    build: {
      outDir: 'out/preload',
      emptyOutDir: true,
      // CJS y no ESM (05-H11): un preload ESM no puede correr en sandbox, y
      // `sandbox: true` es lo que acota el daño de un renderer comprometido.
      // El preload solo usa `contextBridge` e `ipcRenderer`, que el preload
      // sandboxeado tiene. Como el paquete es "type": "module", la extensión
      // `.cjs` es la que hace que se cargue como CommonJS.
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    root: 'src/renderer',
    // Windows reserva rangos de puertos para Hyper-V y el 5173 de vite cayó
    // dentro (netsh interface ipv4 show excludedportrange protocol=tcp): con
    // el puerto por defecto, `npm run dev` moría con EACCES en ::1:5173. El
    // 5900 está fuera de todos los rangos reservados de esta máquina.
    server: { port: 5900 },
    plugins: [react()],
    css: { postcss: { plugins: [capaHoy()] } },
    resolve: { alias },
    build: {
      minify,
      outDir: 'out/renderer',
      emptyOutDir: true,
      rollupOptions: { input: r('src/renderer/index.html') },
    },
  },
});
