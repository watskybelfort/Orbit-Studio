/* global document, localStorage, location, window */
// Fotografía la app de verdad para la portada: en cada idioma, en oscuro y en claro.
//
//   node tools/qa/orbit-qa.mjs start 11 1440x900      una instancia recién abierta, muda y sin ventana
//   node apps/web/herramientas/captura.mjs 11
//   node tools/qa/orbit-qa.mjs stop 11
//
// Lo que se ve es un beat hecho por el compositor de Orbit con una semilla fija,
// sonando: la captura sale igual cada vez que se repite. Sin nada de nadie.
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const instancia = process.argv[2] ?? '11';
const raiz = resolve(fileURLToPath(import.meta.url), '../../../..');
const taller = mkdtempSync(join(tmpdir(), 'orbit-captura-'));

/** El patrón que enseña el rack: una batería de trap a pasos. Los canales los traduce la app; este nombre, no. */
const IDIOMAS = { es: 'Batería', en: 'Drums' };
const TEMAS = { oscuro: 'dark', claro: 'light' };
/** Los tamaños que pide `piezas/Ventana.tsx`: a una densidad, a dos, y uno para quien no entiende AVIF. */
const VERSIONES = [
  [2880, 'avif', { quality: 44, effort: 6, chromaSubsampling: '4:4:4' }],
  [1440, 'avif', { quality: 70, effort: 6, chromaSubsampling: '4:4:4' }],
  [1440, 'webp', { quality: 86, effort: 6 }],
];

/** Los de `piezas/Llevar.tsx`. */
const RECORTES = [
  [1200, 'avif', { quality: 50, effort: 6, chromaSubsampling: '4:4:4' }],
  [600, 'avif', { quality: 70, effort: 6, chromaSubsampling: '4:4:4' }],
  [600, 'webp', { quality: 86, effort: 6 }],
];

const js = (f, ...args) => ({ js: `(${f})(${args.map((a) => JSON.stringify(a)).join(', ')})` });

/** Al doble de escala, Chromium se deja fuera de la foto los lienzos quietos: se les da su dibujo como fondo. */
const lienzos = js(() => {
  for (const c of document.querySelectorAll('.pl-canvas, .pl-sections-canvas')) c.style.background = `url(${c.toDataURL()}) 0 0 / 100% 100% no-repeat`;
  return document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 120)));
});

const foto = (idioma, tema) => [
  { js: `document.documentElement.dataset.theme = '${TEMAS[tema]}'` },
  { wait: 900 },
  js(() => window.__orbitEngine.seek(34)),
  { wait: 1400 },
  lienzos,
  { shot: `${idioma}-${tema}.png` },
];

const pasos = (idioma, bateria) => [
  { cdp: 'Emulation.setDeviceMetricsOverride', params: { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false } },
  // De cero: si no, la segunda pasada hereda el zoom y las ventanas de la primera. El perfil es el vacío de orbit-qa.
  js((i) => { localStorage.clear(); localStorage.setItem('orbit.locale', i); location.reload(); }, idioma),
  { wait: 1500 },
  js(async () => { while (document.querySelectorAll('#root button').length <= 5) await new Promise((r) => setTimeout(r, 200)); }),
  // La bienvenida y, en la segunda pasada, el beat de antes que Orbit ofrece recuperar: hasta que no quede ninguno en dos segundos.
  js(async () => {
    const boton = () => [...document.querySelectorAll('button')].find((b) => /^(Descartar|Discard|Empezar con el proyecto vacío|Start with the empty project)$/.test(b.textContent.trim()));
    for (let limpio = 0; limpio < 5; limpio++) {
      await new Promise((r) => setTimeout(r, 400));
      const b = boton();
      if (b) { b.click(); limpio = -1; }
    }
  }),
  { tool: 'compose_beat', args: { genre: 'trap', seed: 7, shape: 3 } },
  { tool: 'add_pattern', args: { name: bateria } },
  { tool: 'set_steps', args: { patternId: bateria, channelId: 'Bombo', key: 36, steps: 'x-----x---x-----' } },
  { tool: 'set_steps', args: { patternId: bateria, channelId: 'Caja', key: 39, steps: '----x-------x---' } },
  { tool: 'set_steps', args: { patternId: bateria, channelId: 'Hats', key: 42, steps: 'xxxxxxxxxxxxxxxx' } },
  js(() => window.__orbitStore.dispatch({ type: 'setMeta', patch: { title: 'Trap' } })),
  js((nombre) => {
    const { patternOrder, patterns } = window.__orbitStore.project;
    window.__orbitUi.setState({ browserOpen: false, activePatternId: patternOrder.find((id) => patterns[id].name === nombre) });
    for (const id of ['channelRack', 'mixer', 'playlist']) window.__orbitUi.getState().openWindow(id);
  }, bateria),
  { wait: 700 },
  js(() => {
    const ui = window.__orbitUi.getState();
    const poner = (id, x, y, w, h) => { ui.moveWindow(id, x, y); ui.resizeWindow(id, w, h); };
    poner('channelRack', 12, 384, 640, 416);
    poner('mixer', 664, 384, 764, 416);
    poner('playlist', 12, 12, 1416, 360);
    ui.focusWindow('playlist');
  }),
  { wait: 700 },
  // Cuatro pasos de rueda con Ctrl: cabe la canción hasta el segundo verso.
  ...[0, 1, 2, 3].flatMap(() => [{ cdp: 'Input.dispatchMouseEvent', params: { type: 'mouseWheel', x: 300, y: 350, deltaX: 0, deltaY: 500, modifiers: 2 } }, { wait: 200 }]),
  { click: '.tb-play' },
  ...foto(idioma, 'claro'),
  ...foto(idioma, 'oscuro'),
  // El recorte de Exportar, para «Termínalo donde quieras». Mide mientras suena: cuando se para, el aviso ya dice el volumen.
  js(() => {
    const ui = window.__orbitUi.getState();
    ui.openWindow('export');
    ui.moveWindow('export', 400, 120);
    ui.resizeWindow('export', 600, 410);
  }),
  { wait: 6000 },
  ...['claro', 'oscuro'].flatMap((tema) => [
    { js: `document.documentElement.dataset.theme = '${TEMAS[tema]}'` },
    { wait: 900 },
    { shot: `export-${idioma}-${tema}.png` },
  ]),
  js(() => {
    const { x, y, width, height } = [...document.querySelectorAll('.iw')].find((v) => /^Export/.test(v.querySelector('.iw-title-text').textContent)).getBoundingClientRect();
    return `CAJA ${[x, y, width, height].map(Math.round).join(' ')}`;
  }),
  js(() => window.__orbitUi.getState().closeWindow('export')),
  { click: '.tb-play' },
];

/** Dónde queda la ventana de Exportar en su foto. */
const cajas = {};
for (const [idioma, bateria] of Object.entries(IDIOMAS)) {
  const r = spawnSync(process.execPath, [join(raiz, 'tools/qa/orbit-drive.mjs'), '-', taller, instancia], { input: JSON.stringify(pasos(idioma, bateria)), encoding: 'utf8' });
  process.stdout.write(r.stdout + r.stderr);
  if (r.status) process.exit(r.status);
  cajas[idioma] = /CAJA (\d+) (\d+) (\d+) (\d+)/.exec(r.stdout).slice(1).map(Number);
}

for (const idioma of Object.keys(IDIOMAS)) {
  for (const tema of Object.keys(TEMAS)) {
    for (const [ancho, formato, opciones] of VERSIONES) {
      const destino = join(raiz, `apps/web/src/capturas/app-${idioma}-${tema}-${ancho}.${formato}`);
      const { size } = await sharp(join(taller, `${idioma}-${tema}.png`)).resize(ancho).toFormat(formato, opciones).toFile(destino);
      console.log(destino.slice(raiz.length + 1), `${Math.round(size / 1000)} KB`);
    }
    const [x, y, ancho, alto] = cajas[idioma];
    for (const [mide, formato, opciones] of RECORTES) {
      const destino = join(raiz, `apps/web/src/capturas/export-${idioma}-${tema}-${mide}.${formato}`);
      const recorte = sharp(join(taller, `export-${idioma}-${tema}.png`)).extract({ left: x * 2, top: y * 2, width: ancho * 2, height: alto * 2 });
      const { size } = await recorte.resize(mide).toFormat(formato, opciones).toFile(destino);
      console.log(destino.slice(raiz.length + 1), `${Math.round(size / 1000)} KB`);
    }
  }
}
