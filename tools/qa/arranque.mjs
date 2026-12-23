// Cuánto tarda Orbit en abrir, y aviso si va a peor.
//
//   npm run build -w @orbit/desktop
//   node tools/qa/arranque.mjs                      siete arranques de la app compilada
//   node tools/qa/arranque.mjs --contra <carpeta>   los alterna con los de otra `apps/desktop` compilada
//   node tools/qa/arranque.mjs --aceptar            da por buena la medida, aunque sea peor
//
// Sin ventana, muda y con un perfil propio en la carpeta temporal: nada se ve
// ni se oye. Mide, desde que se lanza el programa:
//
//   ventana   el logo ya puede estar en pantalla (lo apunta el main en su registro)
//   página    pinta el mismo logo, ya en HTML
//   lista     la mesa está puesta y el logo empieza a irse
//   trabajo   segundos de procesador gastados hasta ahí, sumando los procesos
//
// Con el PC ocupado los segundos de reloj bailan el doble de una vez a otra; el
// trabajo, mucho menos. Por eso el aviso mira el trabajo. La mejor medida queda
// en `out/arranque.json`: si la nueva la mejora, la sustituye; si es peor, avisa
// y no la pisa. Avisa, no falla: un PC lento no es un error.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { cpus, freemem, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REFERENCIA = join(RAIZ, 'out', 'arranque.json');
const duerme = (ms) => new Promise((r) => setTimeout(r, ms));

export const mediana = (lista) => {
  const orden = [...lista].sort((a, b) => a - b);
  const mitad = orden.length >> 1;
  return orden.length % 2 ? orden[mitad] : (orden[mitad - 1] + orden[mitad]) / 2;
};

/** Lo que dejó el main en su registro en el último arranque: sus dos marcas, en milisegundos de reloj, y si la página se cayó. */
export function marcasDelRegistro(texto) {
  const ultimo = texto.slice(texto.lastIndexOf('\n', texto.lastIndexOf('[main] arranca Orbit')) + 1);
  const cuando = (patron) => Date.parse(new RegExp(`^(\\S+Z) INFO \\[main\\] ${patron}`, 'm').exec(ultimo)?.[1] ?? '');
  return { electron: cuando('arranca Orbit'), ventana: cuando('ventana'), caida: ultimo.includes('render-process-gone') };
}

/** Cada columna, su mediana. */
export const resumen = (medidas) => Object.fromEntries(Object.keys(medidas[0]).map((k) => [k, mediana(medidas.map((m) => m[k]))]));

/** ¿Peor que la referencia? Un 15 % es más de lo que baila la mediana de siete. */
export function compara(nueva, referencia, margen = 0.15) {
  if (!referencia) return { peor: false, guarda: true, cambio: 0 };
  const cambio = nueva.trabajo / referencia.trabajo - 1;
  return { peor: cambio > margen, guarda: cambio <= 0, cambio };
}

const puertoLibre = () => new Promise((listo) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => listo(port));
  });
});

/** Habla con el navegador de esa instancia. Si se corta, lo que estuviera esperando falla: no se queda colgado. */
async function abrir(url) {
  const ws = new globalThis.WebSocket(url);
  await new Promise((bien, mal) => { ws.onopen = bien; ws.onerror = () => mal(new Error('no contesta')); });
  const espera = new Map();
  let n = 0;
  const contesta = (id, d) => {
    espera.get(id)?.(d);
    espera.delete(id);
  };
  ws.onmessage = (e) => {
    const d = JSON.parse(e.data);
    contesta(d.id, d);
  };
  ws.onclose = () => [...espera.keys()].forEach((id) => contesta(id, { error: { message: 'se cortó la conexión' } }));
  const manda = (method, params = {}) => new Promise((listo, mal) => {
    espera.set(++n, (d) => (d.error ? mal(new Error(d.error.message)) : listo(d.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return { manda, cierra: () => ws.close() };
}

// Lo que se pregunta a la página: espera a que la app deje su marca.
const ESPERA_LISTA = `new Promise((listo) => {
  const mira = () => {
    const [lista] = performance.getEntriesByName('orbit:ready');
    if (!lista) return false;
    const [pinta] = performance.getEntriesByName('first-contentful-paint');
    listo({ origen: performance.timeOrigin, pagina: pinta && pinta.startTime, lista: lista.startTime });
    return true;
  };
  if (!mira()) new PerformanceObserver((_, o) => mira() && o.disconnect()).observe({ entryTypes: ['mark'] });
})`;

const registro = (perfil) => join(perfil, 'logs', 'main.log');

/** Un arranque bueno. Si la página se cae al nacer se apunta y se repite: lo que mida ese no vale, pero hay que decirlo. */
async function arranca(app, perfil, ajustes, caidas) {
  for (;;) {
    try {
      return await unArranque(app, perfil, ajustes);
    } catch (error) {
      if (!existsSync(registro(perfil)) || !marcasDelRegistro(readFileSync(registro(perfil), 'utf8')).caida || caidas.push(perfil) > 5) throw error;
    }
  }
}

/** Lo lanza, lo mide y lo cierra. */
async function unArranque(app, perfil, ajustes) {
  mkdirSync(perfil, { recursive: true });
  if (ajustes) writeFileSync(join(perfil, 'settings.json'), JSON.stringify(ajustes));
  const env = { ...process.env, ORBIT_OFFSCREEN: '1920x1080', ORBIT_DEBUG_PORT: '0', ORBIT_BRIDGE_PORT: String(await puertoLibre()), ORBIT_BRIDGE_INFO: join(perfil, 'bridge.json') };
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  const electron = createRequire(import.meta.url)('electron');
  const salida = [];
  const t0 = Date.now();
  const hijo = spawn(electron, ['.', '--mute-audio', '--use-fake-device-for-media-stream', `--user-data-dir=${perfil}`], { cwd: app, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const muerto = new Promise((r) => hijo.once('exit', r));
  try {
    const url = await new Promise((listo, mal) => {
      const oye = (trozo) => {
        salida.push(String(trozo));
        const m = /DevTools listening on (ws:\S+)/.exec(salida.join(''));
        if (m) listo(m[1]);
      };
      hijo.stdout.on('data', oye);
      hijo.stderr.on('data', oye);
      void muerto.then(() => mal(new Error(`se cerró al arrancar:\n${salida.join('').slice(-800)}`)));
      setTimeout(() => mal(new Error('un minuto sin arrancar')), 60_000).unref();
    });
    const navegador = await abrir(url);
    // Mientras el documento se cambia por el bueno, la pregunta falla o se corta: se repite.
    const marcas = await (async () => {
      for (let i = 0; i < 2400; i++) {
        const { targetInfos } = await navegador.manda('Target.getTargets');
        const destino = targetInfos.find((t) => t.type === 'page' && t.url.startsWith('file:'));
        const pagina = destino && await abrir(url.replace(/\/devtools\/.*/, `/devtools/page/${destino.targetId}`)).catch(() => null);
        const respuesta = await pagina?.manda('Runtime.evaluate', { expression: ESPERA_LISTA, awaitPromise: true, returnByValue: true }).catch(() => null);
        pagina?.cierra();
        if (respuesta?.result.value) return respuesta.result.value;
        await duerme(25);
      }
      throw new Error('la app no llegó a estar lista');
    })();
    const { processInfo } = await navegador.manda('SystemInfo.getProcessInfo');
    const { electron: arrancado, ventana } = marcasDelRegistro(readFileSync(registro(perfil), 'utf8'));
    const { origen, pagina: pinta, lista } = marcas;
    void navegador.manda('Browser.close').catch(() => {});
    await Promise.race([muerto, duerme(8000)]);
    return {
      electron: arrancado - t0,
      ventana: ventana - t0,
      pagina: origen + pinta - t0,
      lista: origen + lista - t0,
      trabajo: processInfo.reduce((n, p) => n + p.cpuTime, 0),
    };
  } finally {
    // Solo el suyo y sus hijos, por su PID.
    if (hijo.exitCode === null) try { execFileSync('taskkill', ['/PID', String(hijo.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ya se había cerrado */ }
  }
}

/** Qué parte del procesador está libre ahora mismo. */
async function libre() {
  const foto = () => cpus().map((c) => [c.times.idle, Object.values(c.times).reduce((a, b) => a + b, 0)]);
  const a = foto();
  await duerme(500);
  const b = foto();
  return a.reduce((n, [idle, todo], i) => n + (b[i][0] - idle) / (b[i][1] - todo), 0) / a.length;
}

const segundos = (ms) => `${(ms / 1000).toFixed(2).replace('.', ',')} s`;
const COLUMNAS = { electron: 'Electron', ventana: 'ventana', pagina: 'página', lista: 'lista', trabajo: 'trabajo' };
const fila = (nombre, m) => `  ${nombre.padEnd(9)}${Object.keys(COLUMNAS).map((k) => (k === 'trabajo' ? `${m[k].toFixed(2).replace('.', ',')} s` : segundos(m[k])).padStart(10)).join('')}`;

async function main(argumentos) {
  const valor = (nombre) => (argumentos.includes(nombre) ? argumentos[argumentos.indexOf(nombre) + 1] : undefined);
  const veces = Number(valor('--veces') ?? 7);
  const ajustes = valor('--ajustes') ? JSON.parse(valor('--ajustes')) : null;
  const apps = { esta: resolve(valor('--app') ?? join(RAIZ, 'apps/desktop')), ...(valor('--contra') ? { la_otra: resolve(valor('--contra')) } : {}) };
  for (const app of Object.values(apps)) if (!existsSync(join(app, 'out/renderer/index.html'))) throw new Error(`${app} no está compilada: npm run build -w @orbit/desktop`);
  for (let i = 0; i < 60 && freemem() < 1.5 * 2 ** 30; i++) await duerme(2000);
  if (freemem() < 1.5 * 2 ** 30) throw new Error('dos minutos con menos de 1,5 GB de memoria libre: la medida no valdría');

  const base = mkdtempSync(join(tmpdir(), 'orbit-arranque-'));
  const medidas = Object.fromEntries(Object.keys(apps).map((k) => [k, []]));
  const ocio = [];
  const caidas = [];
  // El primero de cada una no cuenta: crea el perfil y la caché de la gráfica, que en la app instalada ya están.
  for (let i = 0; i <= veces; i++) {
    for (const [nombre, app] of Object.entries(apps)) {
      ocio.push(await libre());
      const m = await arranca(app, join(base, nombre), ajustes, caidas);
      if (i) medidas[nombre].push(m);
      if (process.env.ORBIT_ARRANQUE_VER) console.log(fila(i ? `${nombre} ${i}` : 'calienta', m));
    }
  }
  console.log(`\n${veces} arranques. Procesador libre: ${Math.round(mediana(ocio) * 100)} %. Medianas:\n`);
  console.log(`  ${''.padEnd(9)}${Object.values(COLUMNAS).map((c) => c.padStart(10)).join('')}`);
  const r = Object.fromEntries(Object.entries(medidas).map(([k, m]) => [k, resumen(m)]));
  for (const [nombre, m] of Object.entries(r)) console.log(fila(nombre.replace('_', ' '), m));
  if (caidas.length > 0) console.log(`\nAVISO: la página se cayó al abrir en ${caidas.length} arranques (${caidas.join(', ')}). Se repitieron; el registro dice por qué.`);

  if (valor('--app') || valor('--contra') || ajustes) return;
  const referencia = existsSync(REFERENCIA) ? JSON.parse(readFileSync(REFERENCIA, 'utf8')) : null;
  const { peor, guarda, cambio } = compara(r.esta, referencia);
  if (referencia) console.log(`${fila('la mejor', referencia)}\n`);
  if (peor) console.log(`AVISO: abrir Orbit cuesta un ${Math.round(cambio * 100)} % más de procesador que la mejor vez en este PC. Mira qué se añadió al arranque; si es a propósito, --aceptar.`);
  if (guarda || argumentos.includes('--aceptar')) {
    mkdirSync(dirname(REFERENCIA), { recursive: true });
    writeFileSync(REFERENCIA, JSON.stringify(r.esta, null, 2));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
