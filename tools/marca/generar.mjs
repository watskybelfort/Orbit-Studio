// La marca y sus colores, de una sola fuente.
//
//   node tools/marca/generar.mjs         escribe lo que haya cambiado
//   node tools/marca/generar.mjs --ver   solo dice qué se quedó atrás (sale con 1)
//
// Los originales son tres archivos de packages/ui/src: `marca/emblema.svg`,
// `marca/nombre.svg` y `theme/marca.css`, más los tokens del tema. De ahí sale
// todo lo que no puede leerlos: el XAML del instalador, los colores de la web y
// los trazos que dibuja React. Nada de eso se edita a mano:
// `generar.test.ts` falla si uno se aparta.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { aCss, aXaml } from './color.mjs';
import { leerTema, supports } from './tema.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const lee = (ruta) => readFileSync(resolve(RAIZ, ruta), 'utf8').replace(/\r\n/g, '\n');

const UI = 'packages/ui/src';
/** Los tokens de la v4. Mientras la app no los tenga, los aprobados. */
const V4 = existsSync(resolve(RAIZ, `${UI}/theme/v4.css`)) ? `${UI}/theme/v4.css` : 'tools/marca/v4-previsto.css';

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

/* ── Lo que sale en texto ────────────────────────────────────────────────── */

const AVISO = 'Generado por tools/marca/generar.mjs. No se edita a mano.';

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

/** Lo que tiene que haber en el repo: ruta → texto. */
export async function piezas() {
  const emblema = leerEmblema();
  const nombre = leerNombre();
  return new Map([
    [`${UI}/marca/trazos.ts`, trazos(emblema, nombre)],
    ['apps/desktop/instalador/Marca.xaml', xaml(emblema, nombre)],
    ['apps/web/src/estilo/tokens.css', tokensDeLaWeb()],
  ]);
}

const alDia = (ruta, nuevo) => existsSync(resolve(RAIZ, ruta)) && lee(ruta) === nuevo;

/** Los archivos que no coinciden con lo que dicen los originales. */
export async function atrasados() {
  const lista = [];
  for (const [ruta, nuevo] of await piezas()) if (!alDia(ruta, nuevo)) lista.push({ ruta, nuevo });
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
