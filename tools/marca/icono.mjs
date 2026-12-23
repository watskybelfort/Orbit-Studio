// El icono de Orbit y el de los `.orbit`, dibujados tamaño a tamaño.
//
// Encoger un solo dibujo a 16 o a 24 px deja las ondas en una mancha gris: el
// borde de cada barra cae a mitad de un píxel. Aquí cada tamaño va sobre SU
// rejilla: barras de ancho entero, con el centro en una línea, y menos cosas
// cuanto menos sitio hay. Los tamaños grandes sí son el emblema tal cual.

/** Los que pide Windows entre el 100 y el 200 %, y los de Explorador. */
export const TAMANOS = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256];

const n = (v) => String(Number(v.toFixed(3)));

/** Placa de esquina continua: superelipse de exponente 5 con `margen` alrededor. */
export function placa(lado, margen, exponente = 5, pasos = 128) {
  const c = lado / 2;
  const a = c - margen;
  const lazo = (v) => Math.sign(v) * Math.abs(v) ** (2 / exponente);
  let d = '';
  for (let i = 0; i < pasos; i++) {
    const t = (i / pasos) * 2 * Math.PI;
    d += `${i ? 'L' : 'M'}${n(c + a * lazo(Math.cos(t)))} ${n(c + a * lazo(Math.sin(t)))}`;
  }
  return `${d}Z`;
}

/** Aro de centro (cx, cy) con el hueco justo para que el satélite respire `aire`. */
function aro(cx, cy, radio, trazo, satelite, aire) {
  const angulo = Math.atan2(satelite[1] - cy, satelite[0] - cx);
  const separa = satelite[2] + trazo / 2 + aire;
  const hueco = 2 * Math.asin(separa / (2 * radio));
  const punto = (t) => `${n(cx + radio * Math.cos(t))} ${n(cy + radio * Math.sin(t))}`;
  return `M${punto(angulo + hueco)}A${n(radio)} ${n(radio)} 0 1 1 ${punto(angulo - hueco)}`;
}

/** Barras de punta redonda, centradas en (cx, cy). */
const barras = (cx, cy, ancho, paso, altos, color) =>
  altos
    .map((alto, i) => {
      const x = cx + (i - (altos.length - 1) / 2) * paso - ancho / 2;
      return `<rect x="${n(x)}" y="${n(cy - alto / 2)}" width="${n(ancho)}" height="${n(alto)}" rx="${n(ancho / 2)}" fill="${color}"/>`;
    })
    .join('');

const degradado = (id, x1, y1, x2, y2, a, b) =>
  `<linearGradient id="${id}" x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" gradientUnits="userSpaceOnUse"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;

/**
 * Los pequeños, a mano. `centro`: si las barras miden un número impar de
 * píxeles, el emblema entero se corre medio (a la izquierda y abajo, donde el
 * satélite deja sitio) y sus bordes caen justo en la rejilla.
 */
const PEQUENOS = {
  16: { margen: 0, centro: 0.5, radio: 5.7, trazo: 1.65, satelite: [5, -5, 1.5], aire: 0.7, ancho: 1, paso: 2, altos: [3, 5, 3] },
  20: { margen: 1, centro: 0, radio: 6.5, trazo: 1.8, satelite: [4.75, -4.75, 1.75], aire: 0.8, ancho: 2, paso: 3, altos: [4, 8, 4] },
  24: { margen: 1, centro: 0, radio: 8, trazo: 2, satelite: [5.8, -5.8, 2], aire: 1, ancho: 2, paso: 3, altos: [4, 8, 4] },
  30: { margen: 1, centro: 0, radio: 10, trazo: 2, satelite: [7.2, -7.2, 2.3], aire: 1.1, ancho: 2, paso: 3, altos: [4, 8, 12, 6, 4] },
  32: { margen: 1, centro: 0, radio: 10.5, trazo: 2, satelite: [7.5, -7.5, 2.4], aire: 1.2, ancho: 2, paso: 3, altos: [4, 8, 12, 6, 4] },
  36: { margen: 1, centro: 0, radio: 12, trazo: 2.2, satelite: [8.5, -8.5, 2.6], aire: 1.4, ancho: 2, paso: 3, altos: [6, 10, 14, 8, 4] },
  40: { margen: 2, centro: 0, radio: 12.8, trazo: 2.4, satelite: [9.1, -9.1, 2.7], aire: 1.6, ancho: 2, paso: 3, altos: [6, 10, 16, 8, 6] },
};

/** Los grandes: el emblema original a escala, con cada medida llevada al píxel. */
function grande(lado, emblema) {
  const k = (lado / 64) * 0.78;
  const ancho = Math.round(emblema.ondas.ancho * k * 1.1);
  const centro = (ancho % 2) / 2;
  const mismaParidad = (v) => ancho + 2 * Math.round((v - ancho) / 2);
  const trazo = emblema.aro.trazo * k * 1.12;
  const fuera = Math.round(emblema.aro.radio * k + trazo / 2 + centro) - centro;
  return {
    margen: Math.round((lado * 2.5) / 64),
    centro,
    radio: fuera - trazo / 2,
    trazo,
    satelite: [(emblema.satelite.x - 32) * k, (emblema.satelite.y - 32) * k, emblema.satelite.r * k * 1.04],
    aire: 3 * k,
    ancho,
    paso: Math.max(ancho + 1, Math.round(emblema.ondas.paso * k * 1.05)),
    altos: emblema.ondas.altos.map((h) => mismaParidad(h * k)),
  };
}

const medidas = (lado, emblema) => PEQUENOS[lado] ?? grande(lado, emblema);

/** El emblema de un tamaño alrededor de (cx, cy). */
function dibujo(m, cx, cy, color) {
  const [x, y] = [cx - m.centro, cy + m.centro];
  const satelite = [x + m.satelite[0], y + m.satelite[1], m.satelite[2]];
  return [
    `<path d="${aro(x, y, m.radio, m.trazo, satelite, m.aire)}" fill="none" stroke="url(#aro)" stroke-width="${n(m.trazo)}" stroke-linecap="round"/>`,
    `<circle cx="${n(satelite[0])}" cy="${n(satelite[1])}" r="${n(satelite[2])}" fill="${color.tinta}"/>`,
    barras(x, y, m.ancho, m.paso, m.altos, color.tinta),
  ].join('');
}

/** SVG del icono de la app a `lado` píxeles. */
export function iconoApp(lado, emblema, color) {
  const m = medidas(lado, emblema);
  const c = lado / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 ${lado} ${lado}"><defs>${degradado('placa', c, 0, c, lado, color.placaA, color.placaB)}${degradado('aro', lado * 0.19, lado * 0.81, lado * 0.81, lado * 0.19, color.aroA, color.aroB)}</defs><path d="${placa(lado, m.margen)}" fill="url(#placa)"/><path d="${placa(lado, m.margen + 0.5)}" fill="none" stroke="${color.canto}"/>${dibujo(m, c, c, color)}</svg>`;
}

/** El emblema tal cual, sin fondo y con sus colores: lo que enseña la ventana al abrirse. */
export function emblemaSolo(lado, { caja, trazos: t }, { a, b, tinta }) {
  const { x1, y1, x2, y2 } = t.degradado;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="${caja}" fill="none" stroke-width="${t.grosor}" stroke-linecap="round"><defs>${degradado('aro', x1, y1, x2, y2, a, b)}</defs><path d="${t.aro}" stroke="url(#aro)"/><circle cx="${t.satelite.cx}" cy="${t.satelite.cy}" r="${t.satelite.r}" fill="${tinta}"/><path d="${t.ondas}" stroke="${tinta}"/></svg>`;
}

/** Sin placa, a sangre: el teléfono recorta la esquina a su manera. */
export function iconoSangre(lado, emblema, color) {
  const c = lado / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 ${lado} ${lado}"><defs>${degradado('placa', c, 0, c, lado, color.placaA, color.placaB)}${degradado('aro', lado * 0.19, lado * 0.81, lado * 0.81, lado * 0.19, color.aroA, color.aroB)}</defs><path d="M0 0H${lado}V${lado}H0Z" fill="url(#placa)"/>${dibujo(grande(lado, emblema), c, c, color)}</svg>`;
}

/**
 * La hoja de un `.orbit`: [ancho, alto, esquina doblada, radio] y el emblema de
 * dentro. Hasta 24 px no cabe el aro: solo las ondas, en azul.
 */
const HOJAS = {
  16: { hoja: [12, 16, 4, 1.5], onda: { ancho: 2, paso: 3, altos: [4, 8, 4], baja: 1.5 } },
  20: { hoja: [14, 18, 5, 2], onda: { ancho: 2, paso: 3, altos: [4, 8, 4], baja: 2 } },
  24: { hoja: [18, 22, 6, 2], onda: { ancho: 2, paso: 4, altos: [6, 10, 6], baja: 2 } },
};

/** SVG del icono de un proyecto `.orbit` a `lado` píxeles. */
export function iconoDocumento(lado, emblema, color) {
  const c = lado / 2;
  const par = (v) => 2 * Math.round(v / 2);
  const chica = HOJAS[lado];
  const [ancho, alto, pliegue, radio] = chica?.hoja ?? [par(lado * 0.74), par(lado * 0.92), Math.round(lado * 0.22), Math.max(2, lado * 0.055)];
  const [x0, y0, x1, y1] = [c - ancho / 2, c - alto / 2, c + ancho / 2, c + alto / 2];
  const contorno = (m) => {
    const [a, b, d, e, r, p] = [x0 + m, y0 + m, x1 - m, y1 - m, radio - m, pliegue - m * 0.4];
    return `M${n(a + r)} ${n(b)}H${n(d - p)}L${n(d)} ${n(b + p)}V${n(e - r)}Q${n(d)} ${n(e)} ${n(d - r)} ${n(e)}H${n(a + r)}Q${n(a)} ${n(e)} ${n(a)} ${n(e - r)}V${n(b + r)}Q${n(a)} ${n(b)} ${n(a + r)} ${n(b)}Z`;
  };
  const doblez = `M${n(x1 - pliegue)} ${n(y0)}V${n(y0 + pliegue - radio * 0.7)}Q${n(x1 - pliegue)} ${n(y0 + pliegue)} ${n(x1 - pliegue + radio * 0.7)} ${n(y0 + pliegue)}H${n(x1)}Z`;
  const tinta = { ...color, tinta: color.claroTinta };
  // El emblema va por debajo del doblez: centrado en el papel que queda.
  const dentro = chica
    ? barras(c, c + chica.onda.baja, chica.onda.ancho, chica.onda.paso, chica.onda.altos, 'url(#aro)')
    : (() => {
        const m = grande(lado * 0.72, emblema);
        const cy = Math.round(c + pliegue * 0.34);
        return dibujo({ ...m, centro: 0 }, m.ancho % 2 ? c - 0.5 : c, m.altos[0] % 2 ? cy + 0.5 : cy, tinta);
      })();
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 ${lado} ${lado}"><defs>${degradado('papel', c, y0, c, y1, color.papelA, color.papelB)}${degradado('aro', x0, y1, x1, y0, color.claroA, color.claroB)}</defs><path d="${contorno(0)}" fill="url(#papel)"/><path d="${doblez}" fill="${color.papelDoblez}"/><path d="${contorno(0.5)}" fill="none" stroke="${color.papelCanto}"/>${dentro}</svg>`;
}
