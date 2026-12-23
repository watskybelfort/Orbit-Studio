/**
 * Pinta el anillo en un lienzo. A `T = 0` es el emblema, trazo a trazo; a
 * `T = DURA` es un compás de 16 pasos. En medio, el aro se parte por su hueco y
 * la grieta corre por los dos lados.
 *
 * La apertura es una línea de tiempo en milisegundos, no una lista de efectos:
 * se puede parar a mitad y volver, y al volver acaba en el emblema exacto.
 * Todo está en la retícula del logo, 64 de lado con el centro en el 0,0.
 */

import type { Compas } from './compas';
import { angulo, ARRIBA, BOMBO, CAJA, CINTA, distancia, HATS, ORBITA, PASOS, REPOSO, VUELTA, type Hueco } from './geometria';

/** Lo que tarda en abrirse, en ms. */
export const DURA = 650;

type RGB = readonly [number, number, number];

export interface Paleta {
  hueco: RGB;
  /** El hueco que cae en el tiempo: 1, 5, 9 y 13. */
  tiempo: RGB;
  carriles: readonly [RGB, RGB, RGB];
  bajo: string;
  orbita: string;
  aroDe: string;
  aroA: string;
  tinta: RGB;
  texto: RGB;
}

export interface Escena {
  /** Por dónde va la apertura, de 0 a `DURA`. */
  T: number;
  compas: Compas;
  tempo: number;
  /** Cuánto brilla cada golpe, de 0 a 1: se enciende al sonar y se apaga solo. */
  luz: readonly Float32Array[];
  /** Por dónde va el cabezal en el compás, de 0 a 1. */
  fraccion: number;
  /** Con «reducir movimiento» el cabezal no gira: se ilumina este paso. */
  paso: number | null;
  /** Altura de las cinco barras del centro, de 0 a 1. */
  niveles: Float32Array;
  /** De 0 a 1: el cabezal late mientras llega el motor. */
  latido: number;
  /** De 0 a 1: las barras dan paso al cuadrado de parar. */
  alto: number;
  encima: Hueco | null;
  foco: Hueco | null;
}

/* ── Movimiento ──────────────────────────────────────────────────────────── */

const mezcla = (a: number, b: number, t: number) => a + (b - a) * t;
const entre01 = (x: number) => Math.max(0, Math.min(1, x));
const suave = (x: number) => x * x * (3 - 2 * x);

/** Un muelle de 0 a 1, milisegundo a milisegundo. */
function muelle(rigidez: number, freno: number): Float32Array {
  const t = new Float32Array(DURA + 50);
  let x = 0;
  let v = 0;
  for (let i = 0; i < t.length; i++) {
    t[i] = x;
    for (let j = 0; j < 4; j++) {
      v += (-rigidez * (x - 1) - freno * v) / 4000;
      x += v / 4000;
    }
  }
  return t;
}
const ABRIR = muelle(420, 36);
/** Con un punto de rebote: para lo que sale de debajo del aro. */
const GOLPE = muelle(520, 30);

/** Cuánto lleva una pieza que arranca en `desde`. */
const pieza = (T: number, desde: number, curva = ABRIR) => (T <= desde ? 0 : curva[Math.min(curva.length - 1, Math.round(T - desde))]!);

/* ── Color ───────────────────────────────────────────────────────────────── */

const css = ([r, g, b]: RGB) => `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
const tinte = (a: RGB, b: RGB, t: number): RGB => [Math.round(mezcla(a[0], b[0], t)), Math.round(mezcla(a[1], b[1], t)), Math.round(mezcla(a[2], b[2], t))];

/** Cuánto color lleva un golpe puesto y en silencio: el suyo pleno solo sale al sonar. */
export const enReposo = (fuerza: number) => 0.5 + fuerza * 0.3;

/** Lee los colores del tema. Van literales en el CSS: el lienzo no resuelve `var()`. */
export function leerPaleta(raiz: Element = document.documentElement): Paleta {
  const s = getComputedStyle(raiz);
  const texto = (n: string) => s.getPropertyValue(n).trim();
  const rgb = (n: string): RGB => {
    const hex = texto(n);
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as RGB;
  };
  return {
    hueco: rgb('--an-hueco'),
    tiempo: rgb('--an-tiempo'),
    carriles: [rgb('--an-bombo'), rgb('--an-caja'), rgb('--an-hats')],
    bajo: texto('--an-bajo'),
    orbita: texto('--an-orbita'),
    aroDe: texto('--brand-ring-a'),
    aroA: texto('--brand-ring-b'),
    tinta: rgb('--brand-ink'),
    texto: rgb('--text'),
  };
}

/* ── Trazos ──────────────────────────────────────────────────────────────── */

type Lienzo = CanvasRenderingContext2D;
const CUARTO = Math.PI / 2;

/** Un trozo de aro entre dos ángulos, con las esquinas redondeadas: `q0` las de entrada y `q1` las de salida. */
function sector(g: Lienzo, r: number, alto: number, a0: number, a1: number, q0: number, q1 = q0): void {
  const fuera = r + alto / 2;
  const dentro = r - alto / 2;
  g.beginPath();
  if (q0 > 0.02) {
    const f = Math.asin(q0 / (fuera - q0));
    const d = Math.asin(q0 / (dentro + q0));
    g.arc(Math.cos(a0 + d) * (dentro + q0), Math.sin(a0 + d) * (dentro + q0), q0, a0 + d + Math.PI, a0 + 3 * CUARTO);
    g.arc(Math.cos(a0 + f) * (fuera - q0), Math.sin(a0 + f) * (fuera - q0), q0, a0 - CUARTO, a0 + f);
  } else {
    g.moveTo(Math.cos(a0) * dentro, Math.sin(a0) * dentro);
    g.lineTo(Math.cos(a0) * fuera, Math.sin(a0) * fuera);
  }
  if (q1 > 0.02) {
    const f = Math.asin(q1 / (fuera - q1));
    const d = Math.asin(q1 / (dentro + q1));
    g.arc(0, 0, fuera, q0 > 0.02 ? a0 + Math.asin(q0 / (fuera - q0)) : a0, a1 - f);
    g.arc(Math.cos(a1 - f) * (fuera - q1), Math.sin(a1 - f) * (fuera - q1), q1, a1 - f, a1 + CUARTO);
    g.arc(Math.cos(a1 - d) * (dentro + q1), Math.sin(a1 - d) * (dentro + q1), q1, a1 + CUARTO, a1 - d + Math.PI);
    g.arc(0, 0, dentro, a1 - d, q0 > 0.02 ? a0 + Math.asin(q0 / (dentro + q0)) : a0, true);
  } else {
    g.arc(0, 0, fuera, q0 > 0.02 ? a0 + Math.asin(q0 / (fuera - q0)) : a0, a1);
    g.arc(0, 0, dentro, a1, q0 > 0.02 ? a0 + Math.asin(q0 / (dentro + q0)) : a0, true);
  }
  g.closePath();
}

/** Dónde acaba el aro del logo a cada lado de su hueco, contando la punta redonda. */
const PUNTA = Math.asin(BOMBO.h / 2 / BOMBO.r);
const CORTE = Math.atan2(24.107, 9.74);
const ARO_SALE = -Math.PI / 2 + (Math.PI / 2 - CORTE) + PUNTA;
const ARO_ENTRA = -(Math.PI / 2 - CORTE) - PUNTA;
/** Media separación entre dos huecos, y su esquina. */
const JUNTA = 0.021;
const ESQUINA = 0.6;

/** Las cinco ondas del logo, y hasta dónde llega cada una sonando: la del centro siempre es la que más. */
const ONDAS = [14, 22, 30, 18, 12];
const SUBEN = [16, 22, 28, 20, 14];
/** Los niveles que dejan las cinco con la forma del logo: mientras no suena, o con «reducir movimiento». */
export const FORMA_DEL_LOGO: readonly number[] = ONDAS.map((alto, i) => (alto - 5) / SUBEN[i]!);

/** Los dos huecos que faltaban, primero: las puntas redondas del logo quedan por encima mientras se recogen. */
const ORDEN = [1, 2, 0, ...Array.from({ length: PASOS - 3 }, (_, i) => i + 3)];

/* ── La cinta del 808 ────────────────────────────────────────────────────── */

interface Punto { t: number; x: number; y: number; nueva: boolean }

/** El radio es la altura, así que el slide se VE. */
export function trazarCinta(compas: Compas, tempo: number): Punto[] {
  const tonos = compas.bajo.map((n) => n.tono);
  const grave = Math.min(...tonos) - 0.5;
  const agudo = Math.max(...tonos) + 0.5;
  const puntos: Punto[] = [];
  let tono = 0;
  compas.bajo.forEach((n, i) => {
    const siguiente = compas.bajo[i + 1];
    const fin = Math.min(n.a, siguiente?.de ?? 4) - (siguiente?.liga ? 0 : 0.035);
    for (let t = n.de; t <= fin + 1e-6; t += 0.02) {
      const resbala = n.liga ? 1 - Math.exp(-(t - n.de) / ((0.06 * tempo) / 60)) : 1;
      const r = mezcla(CINTA.de, CINTA.a, (mezcla(tono, n.tono, resbala) - grave) / (agudo - grave));
      const a = angulo(t * 4) + 0.03;
      puntos.push({ t, x: Math.cos(a) * r, y: Math.sin(a) * r, nueva: t === n.de && !n.liga });
    }
    tono = n.tono;
  });
  return puntos;
}

/* ── El cuadro ───────────────────────────────────────────────────────────── */

export class Pintor {
  private cinta: Punto[] = [];
  private de: Compas['bajo'] | null = null;

  constructor(private readonly g: Lienzo) {}

  pintar(lado: number, C: Paleta, e: Escena): void {
    const g = this.g;
    const T = Math.max(0, Math.min(DURA, e.T));
    const u = lado / 64;
    g.setTransform(u, 0, 0, u, lado / 2, lado / 2);
    g.clearRect(-32, -32, 64, 64);
    const aro = g.createLinearGradient(-20, 22, 22, -20);
    aro.addColorStop(0, C.aroDe);
    aro.addColorStop(1, C.aroA);

    this.orbita(T, C);
    this.bombo(T, C, e, aro);
    this.caja(T, C, e);
    this.hats(T, C, e);
    this.bajo(T, C, e);
    if (e.foco) this.foco(C, e.foco);
    this.cabezal(T, C, e);
    this.centro(T, C, e);
    g.globalAlpha = 1;
  }

  /** El color de un hueco: vacío, con golpe, sonando, o con el puntero encima. */
  private color(C: Paleta, e: Escena, carril: number, paso: number): RGB {
    const fuerza = e.compas.golpes[carril]![paso]!;
    const base = paso % 4 === 0 ? C.tiempo : C.hueco;
    let c = fuerza ? tinte(base, C.carriles[carril]!, mezcla(enReposo(fuerza), 1, e.luz[carril]![paso]!)) : base;
    if (e.encima?.carril === carril && e.encima.paso === paso) c = tinte(c, C.texto, 0.16);
    if (e.paso === paso) c = tinte(c, C.texto, 0.3);
    return c;
  }

  /** La órbita nace en el satélite y se cierra por el lado contrario. */
  private orbita(T: number, C: Paleta): void {
    const k = suave(entre01((T - 60) / 380));
    if (k <= 0) return;
    const g = this.g;
    g.globalAlpha = k;
    g.strokeStyle = C.orbita;
    g.lineCap = 'round';
    g.lineWidth = 0.25;
    g.beginPath();
    g.arc(0, 0, mezcla(BOMBO.r, ORBITA, entre01(pieza(T, 0))), REPOSO - Math.PI * k, REPOSO + Math.PI * k);
    g.stroke();
  }

  /** El aro. Lo que aún no se ha partido va de una pieza: sin costuras. */
  private bombo(T: number, C: Paleta, e: Escena, aro: CanvasGradient): void {
    const g = this.g;
    const abre = (s: number) => entre01(pieza(T, 40 + distancia(s) * 24));
    // La grieta avanza por parejas desde el hueco, así que lo entero es siempre un tramo seguido, de `n` a `19 - n`.
    let n = 3;
    while (n < 10 && abre(n) > 0) n++;
    if (n < 10) {
      const q = n === 3 ? BOMBO.h / 2 : 0;
      g.globalAlpha = 1;
      g.fillStyle = aro;
      sector(g, BOMBO.r, BOMBO.h, n === 3 ? ARO_ENTRA : angulo(n), n === 3 ? ARO_SALE + VUELTA : angulo(20 - n), q);
      g.fill();
    }
    for (const s of ORDEN) {
      const k = abre(s);
      if (k <= 0) continue;
      const falta = s === 1 || s === 2;
      const luz = e.luz[0]![s]!;
      const q = ESQUINA * k;
      // Las dos puntas del logo pasan de media luna a esquina, y se recogen hasta su sitio.
      const a0 = s === 3 ? mezcla(ARO_ENTRA, angulo(3) + JUNTA, k) : angulo(s) + JUNTA * k;
      const a1 = s === 0 ? mezcla(ARO_SALE, angulo(1) - JUNTA, k) : angulo(s + 1) - JUNTA * k;
      const punta = mezcla(BOMBO.h / 2, ESQUINA, k);
      sector(g, BOMBO.r + luz * 0.77, BOMBO.h * (falta ? mezcla(0.3, 1, k) : 1), a0, a1, s === 3 ? punta : q, s === 0 ? punta : q);
      if (!falta && k < 1) {
        g.globalAlpha = 1;
        g.fillStyle = aro;
        g.fill();
      }
      g.globalAlpha = k;
      g.fillStyle = css(this.color(C, e, 0, s));
      g.fill();
    }
  }

  /** La caja sale de debajo del aro hacia dentro. */
  private caja(T: number, C: Paleta, e: Escena): void {
    const g = this.g;
    for (let s = 0; s < PASOS; s++) {
      const kk = pieza(T, 170 + distancia(s) * 18, GOLPE);
      if (kk <= 0) continue;
      const k = entre01(kk);
      g.globalAlpha = k;
      g.fillStyle = css(this.color(C, e, 1, s));
      sector(g, mezcla(BOMBO.r - BOMBO.h / 2, CAJA.r, kk) - e.luz[1]![s]! * 0.64, CAJA.h * mezcla(0.3, 1, k), angulo(s) + 0.024, angulo(s + 1) - 0.024, 0.54 * k);
      g.fill();
    }
  }

  /** Los hats son marcas, y su largo es la fuerza. */
  private hats(T: number, C: Paleta, e: Escena): void {
    const g = this.g;
    g.lineCap = 'round';
    g.lineWidth = 0.6;
    for (let s = 0; s < PASOS; s++) {
      const kk = pieza(T, 250 + distancia(s) * 16, GOLPE);
      if (kk <= 0) continue;
      const k = entre01(kk);
      const fuerza = e.compas.golpes[2]![s]!;
      const largo = (fuerza ? 1.15 + fuerza * 2.56 + e.luz[2]![s]! * 0.77 : 0.45) * k;
      const r = mezcla(CAJA.r, HATS.r, kk);
      const a = angulo(s + 0.5);
      const [x, y] = [Math.cos(a), Math.sin(a)];
      g.globalAlpha = k;
      g.strokeStyle = css(this.color(C, e, 2, s));
      g.beginPath();
      g.moveTo(x * (r - largo / 2), y * (r - largo / 2));
      g.lineTo(x * (r + largo / 2), y * (r + largo / 2));
      g.stroke();
    }
  }

  private bajo(T: number, C: Paleta, e: Escena): void {
    const hasta = 4 * suave(entre01((T - 270) / 380));
    if (hasta <= 0) return;
    if (this.de !== e.compas.bajo) {
      this.de = e.compas.bajo;
      this.cinta = trazarCinta(e.compas, e.tempo);
    }
    const g = this.g;
    g.globalAlpha = 1;
    g.strokeStyle = C.bajo;
    g.lineWidth = 1.1;
    g.lineCap = g.lineJoin = 'round';
    g.beginPath();
    for (const p of this.cinta) {
      if (p.t > hasta) break;
      if (p.nueva) g.moveTo(p.x, p.y);
      else g.lineTo(p.x, p.y);
    }
    g.stroke();
  }

  /** Un marco que rodea el hueco: el foco del teclado. */
  private foco(C: Paleta, { carril, paso }: Hueco): void {
    const g = this.g;
    const { r, h } = [BOMBO, CAJA, { r: HATS.r, h: 4.4 }][carril]!;
    g.globalAlpha = 1;
    g.strokeStyle = css(C.texto);
    g.lineWidth = 0.42;
    sector(g, r, h + 1, angulo(paso) - 0.012, angulo(paso + 1) + 0.012, 1);
    g.stroke();
  }

  /** El satélite sale de su hueco a la órbita y pasa a ser el cabezal. */
  private cabezal(T: number, C: Paleta, e: Escena): void {
    const k = entre01(pieza(T, 0));
    const g = this.g;
    // Por el arco corto, desde el reposo hasta donde vaya el compás.
    const vuelta = ((ARRIBA + e.fraccion * VUELTA - REPOSO + Math.PI * 3) % VUELTA) - Math.PI;
    const a = REPOSO + vuelta * k;
    const r = mezcla(BOMBO.r, ORBITA, k);
    g.globalAlpha = 1;
    g.fillStyle = css(tinte(C.tinta, C.texto, k));
    g.beginPath();
    g.arc(Math.cos(a) * r, Math.sin(a) * r, mezcla(5, 1.05 + e.latido * 0.35, k), 0, VUELTA);
    g.fill();
  }

  /** Quietas, las cinco ondas del logo. Sonando, cinco bandas de lo que se oye. Con el puntero encima, el cuadrado de parar. */
  private centro(T: number, C: Paleta, e: Escena): void {
    const g = this.g;
    const k = entre01(pieza(T, 60));
    const escala = mezcla(1, 0.36, k);
    const ancho = 4 * escala;
    g.fillStyle = css(C.tinta);
    g.globalAlpha = 1 - e.alto;
    g.beginPath();
    for (let i = 0; i < ONDAS.length; i++) {
      const alto = mezcla(ONDAS[i]!, 5 + e.niveles[i]! * SUBEN[i]!, k) * escala;
      g.roundRect((i - 2) * 6 * escala - ancho / 2, -alto / 2, ancho, alto, ancho / 2);
    }
    g.fill();
    if (e.alto <= 0) return;
    const lado = 6 * mezcla(0.8, 1, e.alto);
    g.globalAlpha = e.alto;
    g.beginPath();
    g.roundRect(-lado / 2, -lado / 2, lado, lado, 1.2);
    g.fill();
  }
}
