/* global document */
// Pinta la tarjeta que enseñan las redes al pegar el enlace, una por idioma.
//
//   node tools/qa/web-qa.mjs start 0 http://127.0.0.1:5191/      un Chrome mudo y sin ventana
//   node apps/web/herramientas/tarjetas.mjs 0
//   node tools/qa/web-qa.mjs stop 0
//
// La hace el mismo anillo de la portada (src/anillo/pintar.ts), con sus colores,
// su compás y su titular. Si cambia algo de eso, se repite.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createServer } from 'vite';

const instancia = Number(process.argv[2] ?? 0);
const web = resolve(fileURLToPath(import.meta.url), '../..');
const taller = mkdtempSync(join(tmpdir(), 'orbit-tarjetas-'));
const destino = join(web, 'public/tarjetas');
const PUERTO = 5193;
const [ANCHO, ALTO] = [1200, 630];
const PAGINAS = { es: '/', en: '/en/' };

/** Se ejecuta en la portada servida en desarrollo: se queda con la marca y el titular, y pinta el anillo sonando. */
async function componer() {
  const { Pintor, leerPaleta, DURA, FORMA_DEL_LOGO } = await import('/src/anillo/pintar.ts');
  await document.fonts.load('680 72px "Orbit Titulares"');
  const caja = document.querySelector('#anillo');
  const compas = JSON.parse(caja.dataset.compas);
  const con = (el, estilo) => (Object.assign(el.style, estilo), el);

  const marca = con(document.querySelector('.marca'), { position: 'absolute', left: '64px', top: '60px', gap: '16px' });
  marca.children[0].setAttribute('width', 48);
  marca.children[0].setAttribute('height', 48);
  marca.children[1].setAttribute('height', 26);
  const titular = con(document.createElement('div'), { position: 'absolute', left: '61px', bottom: '58px' });
  titular.className = 'beat-texto';
  titular.append(con(document.querySelector('h1'), { fontSize: '73px', lineHeight: '1.04' }));
  const lienzo = con(document.createElement('canvas'), { position: 'absolute', right: '32px', top: '25px', width: '580px', height: '580px' });
  lienzo.width = lienzo.height = 1160;

  // El cabezal, sobre el tercer bombo: su golpe y su hat encendidos, y los de antes apagándose.
  const PASO = 10;
  const luz = [0, 1, 2].map(() => new Float32Array(16));
  luz[0][PASO] = 1;
  [1, 0.55, 0.25].forEach((v, i) => (luz[2][PASO - i] = v));
  new Pintor(lienzo.getContext('2d')).pintar(1160, leerPaleta(), {
    T: DURA, compas, tempo: Number(caja.dataset.tempo), luz, fraccion: (PASO + 0.5) / 16, paso: null,
    niveles: Float32Array.from(FORMA_DEL_LOGO), latido: 0, alto: 0, encima: null, foco: null,
  });

  document.body.replaceChildren(marca, titular, lienzo);
  con(document.documentElement, { overflow: 'hidden' });
}

const pasos = [
  { cdp: 'Emulation.setDeviceMetricsOverride', params: { width: ANCHO, height: ALTO, deviceScaleFactor: 2, mobile: false } },
  { cdp: 'Emulation.setEmulatedMedia', params: { features: [{ name: 'prefers-color-scheme', value: 'dark' }] } },
  ...Object.entries(PAGINAS).flatMap(([idioma, ruta]) => [
    { cdp: 'Page.navigate', params: { url: `http://127.0.0.1:${PUERTO}${ruta}` } },
    { wait: 2500 },
    { js: `(${componer})()` },
    { wait: 300 },
    { shot: `${idioma}.png` },
  ]),
];

const servidor = await createServer({ root: web, configFile: join(web, 'vite.config.ts'), logLevel: 'error', server: { port: PUERTO, hmr: false } });
await servidor.listen();
const conductor = spawn(process.execPath, [join(web, '../../tools/qa/orbit-drive.mjs'), '-', taller, String(9260 + instancia)], { stdio: ['pipe', 'inherit', 'inherit'] });
conductor.stdin.end(JSON.stringify(pasos));
const salida = await new Promise((r) => conductor.on('exit', r));
await servidor.close();
if (salida) process.exit(salida);

mkdirSync(destino, { recursive: true });
for (const idioma of Object.keys(PAGINAS)) {
  const { size } = await sharp(join(taller, `${idioma}.png`)).resize(ANCHO, ALTO).png({ compressionLevel: 9 }).toFile(join(destino, `${idioma}.png`));
  console.log(`apps/web/public/tarjetas/${idioma}.png`, `${ANCHO} × ${ALTO}`, `${Math.round(size / 1024)} KB`);
}
