// Abre la app COMPILADA (como la que se instala, no la de desarrollo) para tools/qa/fluidez.mjs.
//
//   npm run build -w @orbit/desktop
//   node tools/qa/fluidez-abre.mjs 11 [carpeta de apps/desktop] [3440x1440]
//   node tools/qa/fluidez.mjs 11
//   node tools/qa/orbit-qa.mjs stop 11
//
// Con ORBIT_QA_GRAFICA=1 es una ventana de verdad, fuera de todos los monitores: así se mide lo
// que le cuesta a la gráfica, con el acrílico de Windows y los hercios de la pantalla.
//
// Muda y con perfil vacío en acrílico. Deja su ficha donde orbit-qa.mjs, así que
// se conduce, se fotografía y se cierra igual que las demás.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, openSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [which = '11', app = join(root, 'apps', 'desktop'), size = '3440x1440'] = process.argv.slice(2);
const n = Number(which);
if (!(Number.isInteger(n) && n >= 0 && n < 20)) throw new Error('el número de instancia va de 0 a 19');
const base = join(tmpdir(), 'orbit-qa');
mkdirSync(base, { recursive: true });
const dir = mkdtempSync(join(base, `perfil-${n}-`));
writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'acrylic', uiStyle: 'soft' }));
const cdp = 9230 + n;
const info = join(dir, 'bridge.json');
const env = { ...process.env, ORBIT_OFFSCREEN: size, ORBIT_DEBUG_PORT: String(cdp), ORBIT_BRIDGE_PORT: String(7860 + n), ORBIT_BRIDGE_INFO: info };
delete env.ELECTRON_RENDERER_URL;
delete env.ELECTRON_RUN_AS_NODE;
const log = openSync(join(dir, 'log.txt'), 'a');
const child = spawn(createRequire(import.meta.url)('electron'), ['.', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--use-fake-device-for-media-stream', `--user-data-dir=${dir}`], { cwd: resolve(app), env, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
child.unref();
writeFileSync(join(base, `${n}.json`), JSON.stringify({ n, pid: child.pid, cdp, bridge: 7860 + n, info, dir, size, root, vite: false }));
for (let i = 0; i < 160; i++) {
  await new Promise((r) => setTimeout(r, 250));
  const pages = await fetch(`http://127.0.0.1:${cdp}/json`).then((r) => r.json()).catch(() => []);
  if (pages.some((t) => t.type === 'page' && t.url.startsWith('file:'))) {
    await new Promise((r) => setTimeout(r, 4000));
    console.log(`lista la ${n}: CDP ${cdp}, ${size}`);
    process.exit(0);
  }
}
throw new Error(`no abrió en 40 s; mira ${join(dir, 'log.txt')}`);
