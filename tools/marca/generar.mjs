// La marca y sus colores, de una sola fuente.
//
//   node tools/marca/generar.mjs         escribe lo que haya cambiado
//   node tools/marca/generar.mjs --ver   solo dice qué se quedó atrás (sale con 1)
//
// Los originales son tres archivos de packages/ui/src: `marca/emblema.svg`,
// `marca/nombre.svg` y `theme/marca.css`, más los tokens del tema. De ahí sale
// todo lo que no puede leerlos: el .ico, los PNG, el logo que se ve al abrir y
// su fondo, el XAML del instalador, los colores de la web y los trazos que
// dibuja React. Nada de eso se edita a mano: `generar.test.ts` falla si uno se
// aparta.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { aCss, aXaml } from './color.mjs';
import { abrirIco, empaquetarIco } from './ico.mjs';
import { TAMANOS, emblemaSolo, iconoApp, iconoDocumento, iconoSangre } from './icono.mjs';
import { leerTema, supports } from './tema.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lee = (ruta) => readFileSync(resolve(RAIZ, ruta), 'utf8').replace(/\r\n/g, '\n');

const UI = 'packages/ui/src';
/** Los tokens de la app. */
const V4 = `${UI}/theme/v4.css`;

/* ── Los originales ──────────────────────────────────────────────────────── */

const atributos = (svg, id) => {
  const etiqueta = new RegExp(`<\\w+ id="${id}"([^>]*)>`).exec(svg)?.[1];
  if (!etiqueta) throw new Error(`falta «${id}» en el SVG`);
  return Object.fromEntries([...etiqueta.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, Number.isNaN(Number(v)) ? v : Number(v)]));
};
const caja = (svg) => /viewBox="([^"]+)"/.exec(svg)[1];

/** El emblema: sus trazos tal cual y sus medidas, para dibujarlo tamaño a tamaño. */
export function leerEmblema() {
  const svg = lee(`${UI}/marca/emblema.svg`);
  const [aro, satelite, ondas, orbita] = ['aro', 'satelite', 'ondas', 'orbita'].map((id) => atributos(svg, id));
  const barras = [...ondas.d.matchAll(/M([\d.]+) [\d.]+v([\d.]+)/g)].map(([, x, alto]) => ({ x: Number(x), alto: Number(alto) }));
  const { x1, y1, x2, y2 } = orbita;
  return {
    caja: caja(svg),
    trazos: { aro: aro.d, satelite: { cx: satelite.cx, cy: satelite.cy, r: satelite.r }, ondas: ondas.d, grosor: aro['stroke-width'], degradado: { x1, y1, x2, y2 } },
    aro: { radio: Number(/A([\d.]+) /.exec(aro.d)[1]), trazo: aro['stroke-width'] },
    satelite: { x: satelite.cx, y: satelite.cy, r: satelite.r },
    // La punta redonda suma un grosor al alto de cada barra.
    ondas: { ancho: ondas['stroke-width'], paso: barras[1].x - barras[0].x, altos: barras.map((b) => b.alto + ondas['stroke-width']) },
  };
}

const leerNombre = () => {
  const svg = lee(`${UI}/marca/nombre.svg`);
  return { caja: caja(svg), d: atributos(svg, 'nombre').d };
};

const hojas = () => [lee(V4), lee(`${UI}/theme/marca.css`)];
const tema = (cual) => leerTema([lee(`${UI}/theme/tokens.css`), ...hojas()], { tema: cual });
/** Lo que la app pinta hoy, que hasta que la v4 traiga sus colores no es lo aprobado. */
const temaDeHoy = (cual, estilo) => leerTema(['tokens', 'v4', 'marca'].map((h) => lee(`${UI}/theme/${h}.css`)), { tema: cual, estilo });

/** Los colores con los que se dibujan los iconos, en claro y en oscuro. */
function colores() {
  const [oscuro, claro] = ['dark', 'light'].map((t) => (nombre) => aCss(tema(t).color(`--brand-${nombre}`)));
  return {
    placaA: oscuro('plate-a'),
    placaB: oscuro('plate-b'),
    canto: oscuro('plate-edge'),
    aroA: oscuro('ring-a'),
    aroB: oscuro('ring-b'),
    tinta: oscuro('ink'),
    claroA: claro('ring-a'),
    claroB: claro('ring-b'),
    claroTinta: claro('ink'),
    papelA: claro('paper-a'),
    papelB: claro('paper-b'),
    papelDoblez: claro('paper-fold'),
    papelCanto: claro('paper-edge'),
  };
}

/* ── Lo que sale en texto ────────────────────────────────────────────────── */

const AVISO = 'Generado por tools/marca/generar.mjs. No se edita a mano.';

/** El color de la ventana mientras no hay página: si no es el de la app, al abrir se ve un cambio. */
function fondos() {
  const fila = (estilo) => `{ dark: '${aCss(temaDeHoy('dark', estilo).color('--bg'))}', light: '${aCss(temaDeHoy('light', estilo).color('--bg'))}' }`;
  return `/** ${AVISO} */

/** El fondo de la app (\`--bg\`) en cada estilo y cada tema, para la ventana que aún no tiene página. */
export const WINDOW_BG = {
  soft: ${fila('soft')},
  classic: ${fila('classic')},
} as const;
`;
}

const LOGO = 'apps/desktop/src/renderer/index.html';

/** La portada en la página de la app, dentro del HTML: se ve con el primer fotograma, sin esperar a nada. */
function logoDeLaPagina({ caja, trazos: t }, oscuro, claro) {
  const { x1, y1, x2, y2 } = t.degradado;
  const color = (c, tema) => `#boot-logo { background: ${aCss(temaDeHoy(tema, 'soft').color('--bg'))}; --a: ${c.a}; --b: ${c.b}; --ink: ${c.tinta}; }`;
  const logo = `<div id="boot-logo" hidden aria-hidden="true">
      <style>
        ${color(oscuro, 'dark')}
        @media (prefers-color-scheme: light) { ${color(claro, 'light')} }
      </style>
      <svg viewBox="${caja}" fill="none" stroke-width="${t.grosor}" stroke-linecap="round">
        <linearGradient id="boot-ring" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">
          <stop stop-color="var(--a)" />
          <stop offset="1" stop-color="var(--b)" />
        </linearGradient>
        <path d="${t.aro}" stroke="url(#boot-ring)" />
        <circle cx="${t.satelite.cx}" cy="${t.satelite.cy}" r="${t.satelite.r}" fill="var(--ink)" />
        <path d="${t.ondas}" stroke="var(--ink)" />
      </svg>
    </div>`;
  const pagina = lee(LOGO);
  const hueco = /(<!-- logo:[^>]*-->\n\s*)[\s\S]*?(\n\s*<!-- \/logo -->)/;
  if (!hueco.test(pagina)) throw new Error(`${LOGO} no tiene el hueco del logo`);
  return pagina.replace(hueco, (_, antes, despues) => antes + logo + despues);
}

function trazos(emblema, nombre) {
  const { aro, satelite, ondas, grosor, degradado } = emblema.trazos;
  const objeto = (o) => `{ ${Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(', ')} }`;
  return `/** ${AVISO} Los originales: emblema.svg y nombre.svg. */

export const EMBLEMA = {
  caja: '${emblema.caja}',
  aro: '${aro}',
  satelite: ${objeto(satelite)},
  ondas: '${ondas}',
  grosor: ${grosor},
  degradado: ${objeto(degradado)},
} as const;

/** «Orbit Studio», dibujado. */
export const NOMBRE = {
  caja: '${nombre.caja}',
  d: '${nombre.d}',
} as const;
`;
}

/** Los colores de la web: los de la app, ya calculados para navegadores más viejos y para su canvas. */
function tokensDeLaWeb() {
  const [oscuro, claro] = ['dark', 'light'].map(tema);
  // Solo lo de la v4: los tokens de antes no son para una web nueva. El cristal es de la ventana de Windows.
  const nombres = leerTema(hojas()).nombres().filter((n) => !n.startsWith('--glass-'));
  const valor = (t, n) => (t.esColor(n) ? aCss(t.color(n)) : t.texto(n));
  const bloque = (t, cuales, sangria) => [`color-scheme: ${t === oscuro ? 'dark' : 'light'};`, ...cuales.map((n) => `${n}: ${valor(t, n)};`)].map((l) => sangria + l).join('\n');
  const distintos = nombres.filter((n) => valor(oscuro, n) !== valor(claro, n));
  return `/* ${AVISO}
   Los mismos nombres y valores que la app (${V4}). Sigue el tema de quien
   visita; \`data-theme\` en <html> lo fija. */

:root {
${bloque(oscuro, nombres, '  ')}
}

@media (prefers-color-scheme: light) {
  :root:not([data-theme='dark']) {
${bloque(claro, distintos, '    ')}
  }
}

:root[data-theme='light'] {
${bloque(claro, distintos, '  ')}
}

${hojas().flatMap(supports).join('\n')}
`;
}

/** Marca y colores para la ventana del instalador, que es WPF. */
function xaml(emblema, nombre) {
  const t = tema('dark');
  const pinceles = {
    Fondo: t.color('--bg'),
    Superficie: t.color('--window'),
    Texto: t.color('--text'),
    Tenue: t.color('--text-dim'),
    Linea: t.color('--separator'),
    Accion: t.color('--accent-fill'),
    Tinta: t.color('--accent-ink'),
    Encendido: t.color('--on'),
    Apagado: t.color('--fill-1'),
    PeligroFondo: [...t.color('--rec').slice(0, 3), 0.18],
    PeligroTinta: t.color('--danger-ink'),
    MarcaTinta: t.color('--brand-ink'),
  };
  const { aro, satelite, ondas, degradado: g } = emblema.trazos;
  return `<!-- ${AVISO} -->
<ResourceDictionary xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml">
${Object.entries(pinceles).map(([k, c]) => `  <SolidColorBrush x:Key="${k}" Color="${aXaml(c)}"/>`).join('\n')}

  <!-- El emblema, en su caja de 64 × 64: trazo de 4 con las puntas redondas. -->
  <LinearGradientBrush x:Key="Aro" MappingMode="Absolute" StartPoint="${g.x1},${g.y1}" EndPoint="${g.x2},${g.y2}">
    <GradientStop Offset="0" Color="${aXaml(t.color('--brand-ring-a'))}"/>
    <GradientStop Offset="1" Color="${aXaml(t.color('--brand-ring-b'))}"/>
  </LinearGradientBrush>
  <Geometry x:Key="AroTrazo">${aro}</Geometry>
  <Geometry x:Key="OndasTrazo">${ondas}</Geometry>
  <EllipseGeometry x:Key="SateliteTrazo" Center="${satelite.cx},${satelite.cy}" RadiusX="${satelite.r}" RadiusY="${satelite.r}"/>

  <!-- «Orbit Studio», en su caja de ${nombre.caja.split(' ').slice(2).join(' × ')}. -->
  <Geometry x:Key="NombreTrazo">F1 ${nombre.d}</Geometry>
</ResourceDictionary>
`;
}

/* ── Todo junto ──────────────────────────────────────────────────────────── */

const png = (svg) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();

/** Lo que tiene que haber en el repo: ruta → texto o bytes. */
export async function piezas() {
  const emblema = leerEmblema();
  const nombre = leerNombre();
  const color = colores();
  const ico = async (dibujo, tamanos) => empaquetarIco(await Promise.all(tamanos.map(async (lado) => ({ lado, png: await png(dibujo(lado, emblema, color)) }))));
  const oscuro = { a: color.aroA, b: color.aroB, tinta: color.tinta };
  const claro = { a: color.claroA, b: color.claroB, tinta: color.claroTinta };
  // Electron elige por el nombre la que toca a cada escala de Windows. 128 px de lado, como en la página.
  const portada = async (sufijo, de) => Promise.all(['', '@1.25x', '@1.5x', '@2x'].map(async (x) => [`apps/desktop/resources/portada${sufijo}${x}.png`, await png(emblemaSolo(128 * (parseFloat(x.slice(1)) || 1), emblema, de))]));
  return new Map([
    [`${UI}/marca/trazos.ts`, trazos(emblema, nombre)],
    [LOGO, logoDeLaPagina(emblema, oscuro, claro)],
    ['apps/desktop/src/main/window-bg.ts', fondos()],
    ...(await portada('', oscuro)),
    ...(await portada('-claro', claro)),
    ['apps/desktop/instalador/Marca.xaml', xaml(emblema, nombre)],
    ['apps/desktop/resources/icon.ico', await ico(iconoApp, TAMANOS)],
    ['apps/desktop/resources/icon-256.png', await png(iconoApp(256, emblema, color))],
    ['apps/desktop/resources/documento.ico', await ico(iconoDocumento, TAMANOS)],
    ['apps/web/src/estilo/tokens.css', tokensDeLaWeb()],
    ['apps/web/public/favicon.ico', await ico(iconoApp, [16, 20, 24, 32, 48])],
    ['apps/web/public/apple-touch-icon.png', await png(iconoSangre(180, emblema, color))],
    ['apps/web/public/icono-512.png', await png(iconoSangre(512, emblema, color))],
  ]);
}

/** ¿Se ven igual? Otra versión de la librería puede redondear un píxel de otra forma. */
async function mismaImagen(a, b) {
  const [x, y] = await Promise.all([a, b].map((i) => sharp(i).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
  return x.info.width === y.info.width && x.info.height === y.info.height && x.data.every((v, i) => Math.abs(v - y.data[i]) <= 3);
}

async function alDia(ruta, nuevo) {
  if (!existsSync(resolve(RAIZ, ruta))) return false;
  if (typeof nuevo === 'string') return lee(ruta) === nuevo;
  const viejo = readFileSync(resolve(RAIZ, ruta));
  if (!ruta.endsWith('.ico')) return mismaImagen(viejo, nuevo);
  const [a, b] = [abrirIco(viejo), abrirIco(nuevo)];
  return a.length === b.length && (await Promise.all(a.map((x, i) => mismaImagen(x.png, b[i].png)))).every(Boolean);
}

/** Los archivos que no coinciden con lo que dicen los originales. */
export async function atrasados() {
  const lista = [];
  for (const [ruta, nuevo] of await piezas()) if (!(await alDia(ruta, nuevo))) lista.push({ ruta, nuevo });
  return lista;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const lista = await atrasados();
  const soloVer = process.argv.includes('--ver');
  for (const { ruta, nuevo } of lista) {
    if (!soloVer) {
      mkdirSync(dirname(resolve(RAIZ, ruta)), { recursive: true });
      writeFileSync(resolve(RAIZ, ruta), nuevo);
    }
    console.log(`${soloVer ? 'atrasado' : 'escrito'}  ${ruta}`);
  }
  if (!lista.length) console.log('La marca está al día.');
  process.exitCode = soloVer && lista.length ? 1 : 0;
}
