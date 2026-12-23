// Instancias de Orbit para QA, sin ventana en pantalla y varias a la vez.
//
//   node tools/qa/orbit-qa.mjs start 0 [1920x1080]   la primera: levanta Vite y compila el main
//   node tools/qa/orbit-qa.mjs start 1 [1280x720]    las demás reutilizan ese Vite y ese main
//   node tools/qa/orbit-qa.mjs list                  cuáles están vivas, con sus puertos
//   node tools/qa/orbit-qa.mjs stop 1 | stop all     cierra SOLO esas, por su PID
//
// La instancia N usa CDP en 923N, puente de Claude en 786N y un perfil vacío
// propio en la carpeta temporal: nunca abre un proyecto ni toca los ajustes de
// quien trabaja. Se conduce con tools/qa/orbit-drive.mjs. El modo sin ventana
// lo pone el main (apps/desktop/src/main/qa-instance.ts), solo en desarrollo.
//
// Siempre MUDAS (`--mute-audio` de Chromium): el motor suena igual por dentro
// —medidores, render y análisis no cambian— pero no sale por los altavoces de
// quien está trabajando. Y con micrófono SIMULADO: nunca abren el de verdad.
// Da un pitido por segundo; ORBIT_QA_VOZ=ruta-absoluta.wav lo cambia por una voz.
//
// Nunca se cierra por nombre de proceso: `taskkill /IM electron.exe` mataría
// también el Orbit abierto y a los demás agentes.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const desktop = join(root, 'apps', 'desktop');
const base = join(tmpdir(), 'orbit-qa');
const require = createRequire(import.meta.url);
const [cmd = 'list', which = '0', size = '1920x1080'] = process.argv.slice(2);
const voice = process.env.ORBIT_QA_VOZ;
const flags = ['--mute-audio', '--use-fake-device-for-media-stream', ...(voice ? [`--use-file-for-fake-audio-capture=${voice}`] : [])];
const stateFile = (n) => join(base, `${n}.json`);
const read = (n) => (existsSync(stateFile(n)) ? JSON.parse(readFileSync(stateFile(n), 'utf8')) : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(cdp) {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${cdp}/json`, { signal: globalThis.AbortSignal.timeout(1500) })).json();
    return targets.find((t) => t.type === 'page' && /^http:\/\/(localhost|127\.0\.0\.1):/.test(t.url)) ?? null;
  } catch {
    return null;
  }
}

async function start(n) {
  const cdp = 9230 + n;
  const bridge = 7860 + n;
  if (await page(cdp)) return console.log(`la ${n} ya está viva: CDP ${cdp}, puente ${bridge}`);
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, `perfil-${n}-`));
  const info = join(dir, 'bridge.json');
  const env = { ...process.env, ORBIT_OFFSCREEN: size, ORBIT_DEBUG_PORT: String(cdp), ORBIT_BRIDGE_PORT: String(bridge), ORBIT_BRIDGE_INFO: info };
  const log = openSync(join(dir, 'log.txt'), 'a');
  const options = { cwd: desktop, env, detached: true, stdio: ['ignore', log, log], windowsHide: true };
  let child;
  if (n === 0) {
    require('electron'); // baja el ejecutable si falta: npm ya no lo hace y electron-vite tampoco
    const cli = join(dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js');
    child = spawn(process.execPath, [cli, 'dev', '--', ...flags, `--user-data-dir=${dir}`], options);
  } else {
    const first = await page(9230);
    if (!first) throw new Error('arranca antes la 0: es la que levanta Vite y compila el main');
    options.env.ELECTRON_RENDERER_URL = new URL(first.url).origin;
    options.env.NODE_ENV = 'development';
    child = spawn(require('electron'), ['.', ...flags, `--user-data-dir=${dir}`], options);
  }
  child.unref();
  writeFileSync(stateFile(n), JSON.stringify({ n, pid: child.pid, cdp, bridge, info, dir, size }));
  for (let i = 0; i < 180; i++) {
    if (await page(cdp)) return console.log(`lista la ${n}: CDP ${cdp}, puente ${bridge}, ${size}`);
    await sleep(250);
  }
  throw new Error(`la ${n} no respondió en 45 s; mira ${join(dir, 'log.txt')}`);
}

function stop(n) {
  const s = read(n);
  if (!s) return;
  // Solo si ese PID sigue siendo NUESTRO (Windows recicla los números).
  let ours = false;
  try {
    const line = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(s.pid)}").CommandLine`], { encoding: 'utf8' });
    ours = line.includes(s.dir);
  } catch { /* ya no existe */ }
  if (ours) {
    try { execFileSync('taskkill', ['/PID', String(s.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ya se cerró */ }
  }
  writeFileSync(stateFile(n), JSON.stringify({ ...s, pid: 0 }));
  console.log(ours ? `cerrada la ${n}` : `la ${n} ya no estaba`);
}

const known = () => (existsSync(base) ? readdirSync(base).filter((f) => /^\d\.json$/.test(f)).map((f) => Number(f[0])) : []);

if (cmd === 'start') await start(Number(which));
else if (cmd === 'stop') (which === 'all' ? known().sort((a, b) => b - a) : [Number(which)]).forEach(stop);
else for (const n of known()) { const s = read(n); if (await page(s.cdp)) console.log(`${n}: CDP ${s.cdp}, puente ${s.bridge}, ${s.size}`); }
