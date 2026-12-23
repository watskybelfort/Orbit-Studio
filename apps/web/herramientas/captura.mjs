/* global document, window */
// Fotografía la app de verdad para la portada, en oscuro y en claro.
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

const js = (f) => ({ js: `(${f})()` });
/** Al doble de escala, Chromium se deja fuera de la foto los lienzos quietos: se les da su dibujo como fondo. */
const lienzos = js(() => {
  for (const c of document.querySelectorAll('.pl-canvas, .pl-sections-canvas')) c.style.background = `url(${c.toDataURL()}) 0 0 / 100% 100% no-repeat`;
  return document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 120)));
});
const foto = (tema) => [
  { js: `document.documentElement.dataset.theme = '${tema}'` },
  { wait: 900 },
  js(() => window.__orbitEngine.seek(34)),
  { wait: 1400 },
  lienzos,
  { shot: `${tema}.png` },
];

const pasos = [
  { cdp: 'Emulation.setDeviceMetricsOverride', params: { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false } },
  { key: 'Escape' },
  { wait: 400 },
  { tool: 'compose_beat', args: { genre: 'trap', seed: 7, shape: 3 } },
  // El patrón que enseña el rack: una batería de trap a pasos.
  { tool: 'add_pattern', args: { name: 'Batería' } },
  { tool: 'set_steps', args: { patternId: 'Batería', channelId: 'Bombo', key: 36, steps: 'x-----x---x-----' } },
  { tool: 'set_steps', args: { patternId: 'Batería', channelId: 'Caja', key: 39, steps: '----x-------x---' } },
  { tool: 'set_steps', args: { patternId: 'Batería', channelId: 'Hats', key: 42, steps: 'xxxxxxxxxxxxxxxx' } },
  js(() => window.__orbitStore.dispatch({ type: 'setMeta', patch: { title: 'Trap' } })),
  js(() => {
    const { patternOrder, patterns } = window.__orbitStore.project;
    window.__orbitUi.setState({ browserOpen: false, activePatternId: patternOrder.find((id) => patterns[id].name === 'Batería') });
    for (const id of ['channelRack', 'mixer', 'playlist']) window.__orbitUi.getState().openWindow(id);
  }),
  { wait: 700 },
  js(() => {
    const ui = window.__orbitUi.getState();
    const poner = (id, x, y, w, h) => { ui.moveWindow(id, x, y); ui.resizeWindow(id, w, h); };
    poner('channelRack', 12, 384, 640, 378);
    poner('mixer', 664, 384, 764, 378);
    poner('playlist', 12, 12, 1416, 360);
    ui.focusWindow('playlist');
  }),
  { wait: 700 },
  // Dos pasos de rueda con Ctrl: caben la intro, el hook y un verso.
  ...[0, 1].flatMap(() => [{ cdp: 'Input.dispatchMouseEvent', params: { type: 'mouseWheel', x: 300, y: 350, deltaX: 0, deltaY: 500, modifiers: 2 } }, { wait: 200 }]),
  { click: 'button', text: 'Canci[oó]n' },
  ...foto('light'),
  ...foto('dark'),
  { click: 'button', text: 'Canci[oó]n' },
];

const r = spawnSync(process.execPath, [join(raiz, 'tools/qa/orbit-drive.mjs'), '-', taller, instancia], { input: JSON.stringify(pasos), encoding: 'utf8' });
process.stdout.write(r.stdout + r.stderr);
if (r.status) process.exit(r.status);
/** Los tamaños que pide `piezas/Ventana.tsx`: a una densidad, a dos, y uno para quien no entiende AVIF. */
const versiones = [
  [2880, 'avif', { quality: 60, effort: 6, chromaSubsampling: '4:4:4' }],
  [1440, 'avif', { quality: 70, effort: 6, chromaSubsampling: '4:4:4' }],
  [1440, 'webp', { quality: 86, effort: 6 }],
];
for (const [tema, nombre] of [['dark', 'oscuro'], ['light', 'claro']]) {
  for (const [ancho, formato, opciones] of versiones) {
    const destino = join(raiz, `apps/web/src/capturas/app-${nombre}-${ancho}.${formato}`);
    const { size } = await sharp(join(taller, `${tema}.png`)).resize(ancho).toFormat(formato, opciones).toFile(destino);
    console.log(destino.slice(raiz.length + 1), `${Math.round(size / 1000)} KB`);
  }
}
