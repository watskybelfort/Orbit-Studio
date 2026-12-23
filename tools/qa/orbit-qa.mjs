// Instancias de Orbit para QA, sin ventana en pantalla y varias a la vez.
//
//   node tools/qa/orbit-qa.mjs start 0 [1920x1080]   la primera de este árbol levanta Vite y compila el main
//   node tools/qa/orbit-qa.mjs start 1 [1280x720]    las demás del mismo árbol reutilizan ese Vite y ese main
//   node tools/qa/orbit-qa.mjs list                  cuáles están vivas, con sus puertos y su árbol
//   node tools/qa/orbit-qa.mjs stop 1 | stop all     cierra SOLO esas, por su PID; «all», las de este árbol
//
// Cada carril (tools/qa/carril.mjs) enseña SU código: usa un número distinto.
//
// La instancia N (de 0 a 19) usa CDP en 9230+N, puente de Claude en 7860+N y un perfil vacío
// propio en la carpeta temporal: nunca abre un proyecto ni toca los ajustes de
// quien trabaja. Se conduce con tools/qa/orbit-drive.mjs. El modo sin ventana
// lo pone el main (apps/desktop/src/main/qa-instance.ts), solo en desarrollo.
//
// Siempre MUDAS (`--mute-audio` de Chromium): el motor suena igual por dentro
// —medidores, render y análisis no cambian— pero no sale por los altavoces de
// quien está trabajando. Y con micrófono SIMULADO: nunca abren el de verdad.
// Da un pitido por segundo; ORBIT_QA_VOZ=ruta-absoluta.wav lo cambia por una voz.
// Salen en español; ORBIT_QA_IDIOMA=en, en inglés.
//
// Nunca se cierra por nombre de proceso: `taskkill /IM electron.exe` mataría
// también el Orbit abierto y a los demás agentes.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { connect } from 'node:net';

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

/** ¿Ya se pintó la app? La página existe mucho antes: en un carril nuevo, Vite compila todo la primera vez. */
const mounted = (target) => new Promise((done) => {
  const ws = new globalThis.WebSocket(target.webSocketDebuggerUrl);
  const end = (value) => { clearTimeout(timer); ws.close(); done(value); };
  const timer = setTimeout(() => end(false), 5000);
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "document.querySelectorAll('#root button').length > 5" } }));
  ws.onmessage = (e) => end(JSON.parse(e.data).result?.result?.value === true);
  ws.onerror = () => end(false);
});

const busy = (port) => new Promise((done) => {
  const s = connect({ port, host: '127.0.0.1' }, () => { s.destroy(); done(true); });
  s.on('error', () => done(false));
});

const known = () => (existsSync(base) ? readdirSync(base).filter((f) => /^\d+\.json$/.test(f)).map((f) => parseInt(f, 10)) : []);

/** El Vite que ya tenga levantado ESTE árbol. El de otro carril enseñaría su código, no el nuestro. */
async function viteOrigin() {
  for (const n of known()) {
    const s = read(n);
    const live = s.vite && s.root === root ? await page(s.cdp) : null;
    if (live) return new URL(live.url).origin;
  }
  return null;
}

async function start(n) {
  if (!(Number.isInteger(n) && n >= 0 && n < 20)) throw new Error('el número de instancia va de 0 a 19');
  const cdp = 9230 + n;
  const bridge = 7860 + n;
  if (await page(cdp)) return console.log(`la ${n} ya está viva: CDP ${cdp}, puente ${bridge}`);
  // Cada una ocupa unos 700 MB: con el PC justo se espera, en vez de tumbar lo que esté haciendo su dueño.
  // Si falta sitio se cierran primero las olvidadas: diez minutos sin que nadie las conduzca.
  const enough = () => freemem() > 1.5 * 2 ** 30;
  const idle = known().filter((k) => read(k).pid && Date.now() - statSync(stateFile(k)).mtimeMs > 600_000);
  while (!enough() && idle.length) await stop(idle.pop());
  for (let i = 0; i < 30 && !enough(); i++) await sleep(2000);
  if (!enough()) throw new Error('quedan menos de 1,5 GB de memoria: cierra las que no uses (list, stop) y prueba en un rato');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, `perfil-${n}-`));
  const info = join(dir, 'bridge.json');
  const env = { ...process.env, ORBIT_OFFSCREEN: size, ORBIT_DEBUG_PORT: String(cdp), ORBIT_BRIDGE_PORT: String(bridge), ORBIT_BRIDGE_INFO: info };
  const log = openSync(join(dir, 'log.txt'), 'a');
  const options = { cwd: desktop, env, detached: true, stdio: ['ignore', log, log], windowsHide: true };
  const origin = await viteOrigin();
  let child;
  if (!origin) {
    require('electron'); // baja el ejecutable si falta: npm ya no lo hace y electron-vite tampoco
    const cli = join(dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js');
    child = spawn(process.execPath, [cli, 'dev', '--', ...flags, `--user-data-dir=${dir}`], options);
  } else {
    options.env.ELECTRON_RENDERER_URL = origin;
    options.env.NODE_ENV = 'development';
    child = spawn(require('electron'), ['.', ...flags, `--user-data-dir=${dir}`], options);
  }
  child.unref();
  writeFileSync(stateFile(n), JSON.stringify({ n, pid: child.pid, cdp, bridge, info, dir, size, root, vite: !origin }));
  for (let i = 0; i < 360; i++) {
    const target = await page(cdp);
    if (target && (await mounted(target))) return console.log(`lista la ${n}: CDP ${cdp}, puente ${bridge}, ${size}`);
    await sleep(250);
  }
  throw new Error(`la ${n} no respondió en 90 s; mira ${join(dir, 'log.txt')}`);
}

async function stop(n) {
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
  // Windows tarda en soltar los puertos: sin esperar, el siguiente `start` choca con ellos.
  for (let i = 0; i < 40 && ((await busy(s.cdp)) || (await busy(s.bridge))); i++) await sleep(250);
  console.log(ours ? `cerrada la ${n}` : `la ${n} ya no estaba`);
}

if (cmd === 'start') await start(Number(which));
else if (cmd === 'stop') {
  // De mayor a menor: la que levantó Vite se cierra la última.
  const mine = known().filter((n) => read(n).root === root).sort((a, b) => b - a);
  for (const n of which === 'all' ? mine : [Number(which)]) await stop(n);
} else for (const n of known()) { const s = read(n); if (await page(s.cdp)) console.log(`${n}: CDP ${s.cdp}, puente ${s.bridge}, ${s.size}, ${s.root}`); }
