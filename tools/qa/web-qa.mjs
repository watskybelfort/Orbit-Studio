// La web de Orbit en un Chrome sin ventana, MUDO y con el micrófono simulado.
//
//   node tools/qa/web-qa.mjs start 0 http://localhost:5190/ [1440x900]
//   node tools/qa/web-qa.mjs list
//   node tools/qa/web-qa.mjs stop 0 | stop all     cierra SOLO esas, por su PID; «all», las de este árbol
//
// La página suena, y quien trabaja en este PC no la ha pedido: nunca se abre en
// el navegador del sistema ni en uno con ventana. `--mute-audio` no apaga el
// motor —medidores y análisis dan lo mismo—, solo impide que salga por los
// altavoces, y `start` comprueba que el Chrome que contesta lo lleva puesto.
//
// La N (de 0 a 19) usa CDP en 9260+N y un perfil vacío propio en la carpeta
// temporal. Se conduce como la app, dando el puerto en vez de la instancia:
//
//   node tools/qa/orbit-drive.mjs pasos.json carpeta 9260
//
// El micro simulado da un pitido por segundo y no pide permiso;
// ORBIT_QA_VOZ=ruta-absoluta.wav lo cambia por una voz. Si Chrome no está donde
// siempre, ORBIT_CHROME dice dónde.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const base = join(tmpdir(), 'orbit-web-qa');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Solo páginas servidas en este equipo. Con otra cosa se lanza un error y no se abre nada. */
export function localUrl(text) {
  const url = new URL(text);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || !url.port) {
    throw new Error(`solo direcciones de este equipo con su puerto (http://localhost:5190/), no ${text}`);
  }
  return url.href;
}

/** Puerto de depuración de cada una; los de la app (orbit-qa) son 9230 a 9249. */
export function cdpPort(n) {
  if (!Number.isInteger(n) || n < 0 || n > 19) throw new Error('el número va de 0 a 19');
  return 9260 + n;
}

/** Con qué arranca Chrome. Muda y sin ventana no son opciones: no hay forma de pedir lo contrario. */
export function chromeFlags({ cdp, dir, size = '1440x900', voice }) {
  const [width, height] = size.split('x').map(Number);
  if (!(width > 0 && height > 0)) throw new Error(`tamaño no válido: ${size} (por ejemplo, 1440x900)`);
  return [
    '--headless=new',
    '--mute-audio',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    ...(voice ? [`--use-file-for-fake-audio-capture=${voice}`] : []),
    `--remote-debugging-port=${cdp}`,
    `--user-data-dir=${dir}`,
    `--window-size=${width},${height}`,
    // Nada de lo que un Chrome recién estrenado hace por su cuenta: avisos, sincronizar, bajar piezas.
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-component-update',
    '--disable-background-networking',
  ];
}

function chromePath() {
  const homes = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const found = [process.env.ORBIT_CHROME, ...homes.map((h) => join(h, 'Google', 'Chrome', 'Application', 'chrome.exe'))].find((p) => p && existsSync(p));
  if (!found) throw new Error('no encuentro Chrome: di dónde está con ORBIT_CHROME');
  return found;
}

const stateFile = (n) => join(base, `${n}.json`);
const read = (n) => (existsSync(stateFile(n)) ? JSON.parse(readFileSync(stateFile(n), 'utf8')) : null);
const known = () => (existsSync(base) ? readdirSync(base).filter((f) => /^\d+\.json$/.test(f)).map((f) => parseInt(f, 10)) : []);

async function ask(cdp, path) {
  try {
    return await (await fetch(`http://127.0.0.1:${cdp}${path}`, { signal: globalThis.AbortSignal.timeout(1500) })).json();
  } catch {
    return null;
  }
}

/** Una pregunta por CDP, una respuesta. */
const command = (ws, method, params = {}) => new Promise((done, fail) => {
  const socket = new globalThis.WebSocket(ws);
  const timer = setTimeout(() => { socket.close(); fail(new Error(`${method} no contesta`)); }, 20_000); // con el PC lleno, Chrome tarda
  socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
  socket.onerror = () => { clearTimeout(timer); fail(new Error(`${method}: sin conexión`)); };
  socket.onmessage = (e) => { clearTimeout(timer); socket.close(); done(JSON.parse(e.data).result); };
});

async function start(n, address, size) {
  const cdp = cdpPort(n);
  const url = localUrl(address);
  if (await ask(cdp, '/json/version')) return console.log(`la ${n} ya está viva: CDP ${cdp}`);
  // Una pestaña ocupa unos 400 MB. Con el PC justo se espera, en vez de tumbar lo que esté haciendo su dueño.
  for (let i = 0; i < 30 && freemem() < 2 ** 30; i++) await sleep(2000);
  if (freemem() < 2 ** 30) throw new Error('queda menos de 1 GB de memoria: cierra las que no uses y prueba en un rato');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, `perfil-${n}-`));
  const child = spawn(chromePath(), [...chromeFlags({ cdp, dir, size, voice: process.env.ORBIT_QA_VOZ }), url], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  writeFileSync(stateFile(n), JSON.stringify({ n, pid: child.pid, cdp, dir, root }));
  for (let i = 0; i < 120; i++) {
    const page = (await ask(cdp, '/json'))?.find((t) => t.type === 'page' && t.url.startsWith('http'));
    if (page) {
      const version = await ask(cdp, '/json/version');
      // Si no llega a confirmarlo, también se cierra: podría sonar.
      const { commandLine } = await command(version.webSocketDebuggerUrl, 'SystemInfo.getInfo').catch(() => ({ commandLine: '' }));
      if (!commandLine.includes('--mute-audio')) {
        await stop(n);
        throw new Error('ese Chrome no confirmó que va mudo: cerrado');
      }
      return console.log(`lista la ${n}: CDP ${cdp}, muda, ${page.url}`);
    }
    await sleep(250);
  }
  await stop(n);
  throw new Error(`la ${n} no respondió en 30 s`);
}

async function stop(n) {
  const s = read(n);
  if (!s?.pid) return;
  // Solo si ese PID sigue siendo NUESTRO (Windows recicla los números).
  let ours = false;
  try {
    const line = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(s.pid)}").CommandLine`], { encoding: 'utf8', windowsHide: true });
    ours = line.includes(s.dir);
  } catch { /* ya no existe */ }
  if (ours) {
    try { execFileSync('taskkill', ['/PID', String(s.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ya se cerró */ }
  }
  writeFileSync(stateFile(n), JSON.stringify({ ...s, pid: 0 }));
  for (let i = 0; i < 40 && (await ask(s.cdp, '/json/version')); i++) await sleep(250);
  console.log(ours ? `cerrada la ${n}` : `la ${n} ya no estaba`);
}

async function main([cmd = 'list', which = '0', address, size]) {
  if (cmd === 'start') return start(Number(which), address ?? '', size);
  if (cmd === 'stop') {
    for (const n of which === 'all' ? known().filter((k) => read(k).root === root) : [Number(which)]) await stop(n);
    return undefined;
  }
  for (const n of known()) {
    const page = (await ask(read(n).cdp, '/json'))?.find((t) => t.type === 'page');
    if (page) console.log(`${n}: CDP ${read(n).cdp}, ${page.url}, ${read(n).root}`);
  }
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (e) {
    console.error(`FALLO: ${e.message}`);
    process.exit(1);
  }
}
