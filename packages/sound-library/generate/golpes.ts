/**
 * Golpes por capas: los one-shots del pack que se sintetizan aquí y no con el
 * kernel.
 *
 * Los del kernel (`SPECS` en generate.ts) son los del kit del sinte: un
 * oscilador y un ruido por golpe, pensados para salir en tiempo real. Medidos
 * (`medir.ts`) se les nota: las cajas y los hats tienen el mismo espectro a los
 * 5 ms que a los 200, los dos claps de trap son el mismo archivo, y un 808 de
 * Do pierde 24 dB en un altavoz que no baja de 200 Hz. Aquí no hay prisa: cada
 * golpe es una suma de cuerpos con su propia caída —parche, bordona, mano,
 * maza, sala—, y todo lo que satura lo hace a cuatro veces la frecuencia de
 * muestreo.
 *
 * Son sonidos NUEVOS, con id nuevo: el audio de un id que ya existe no se
 * mejora, porque un proyecto guardado lo referencia y sonaría distinto.
 *
 * Platos y hats: ruido por resonadores estrechos en razones inarmónicas. Son
 * filtros, no osciladores: el metal sale de dónde resuena, y no hay nada que
 * pueda hacer alias.
 */

import type { SoundCategory } from '../src/types';
import type { StereoRender } from './instruments';
import {
  TAU,
  aPico,
  colar,
  diezmar,
  envAtaque,
  hashSlug,
  modal,
  mulberry32,
  ruidoBlanco,
  saturar,
  sumar,
  type Modo,
} from './sintesis';

export interface GolpeSpec {
  id: string;
  name: string;
  category: SoundCategory;
  subcategory?: string;
  tags: string[];
  /** Nota del 808 (el pack los tiene todos entre C1 y B1). */
  keyRoot?: string;
  gainSuggestion: number;
  render(sr: number): StereoRender;
}

type Rng = () => number;
/** Un golpe mono: recibe la frecuencia de muestreo y su PRNG sembrado. */
type Mono = (sr: number, rng: Rng) => Float32Array;

const OS = 4;

/** Envuelve de exponencial con ataque suave, aplicada in-place. */
function envolver(x: Float32Array, sr: number, tau: number, ataqueSec = 0.0005): Float32Array {
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    x[i] = x[i]! * envAtaque(t, ataqueSec) * Math.exp(-t / tau);
  }
  return x;
}

/** Ráfaga de ruido en una banda, con su caída. */
function rafaga(
  n: number,
  sr: number,
  rng: Rng,
  o: { hp: number; lp: number; tau: number; ataque?: number },
): Float32Array {
  const x = colar(colar(ruidoBlanco(n, rng), sr, 'hp', o.hp), sr, 'lp', o.lp);
  return envolver(x, sr, o.tau, o.ataque ?? 0.0003);
}

/**
 * Sala corta: reflexiones tempranas dispersas más una cola de ruido oscuro. Es
 * la que separa una caja grabada en un cuarto de una generada en el vacío, y
 * va horneada porque un golpe de boom bap se muestrea con su sala.
 */
function sala(x: Float32Array, sr: number, rng: Rng, tau: number, lp: number): Float32Array {
  const y = new Float32Array(x.length);
  const golpes = 90;
  const largo = tau * 4;
  for (let k = 0; k < golpes; k++) {
    const t = 0.004 + (largo - 0.004) * ((k + rng()) / golpes) ** 1.4;
    sumar(y, x, (rng() < 0.5 ? -1 : 1) * Math.exp(-t / tau), Math.round(t * sr));
  }
  return aPico(colar(colar(y, sr, 'lp', lp), sr, 'hp', 160));
}

// ── 808 ──────────────────────────────────────────────────────────────────────

interface Opciones808 {
  dur: number;
  /** Caída del cuerpo (s). */
  tau: number;
  /** Semitonos que cae el tono en el golpe, y en cuánto. */
  caidaSemis: number;
  caidaTau: number;
  /** Armónicos bajos (2 al 6): el calor. Nivel respecto al fundamental. */
  calor: number;
  /** Cuánto pesan los pares frente a los impares (los pares suenan a válvula). */
  pares: number;
  /**
   * Energía en torno a 420 Hz, respecto al fundamental. En un Do1 (32,7 Hz) los
   * cinco primeros armónicos siguen por debajo de lo que da un móvil: lo que el
   * oído usa allí para reconstruir la nota va del sexto en adelante, y saturar
   * más no lo sube, solo engorda el tercero (medido: de -24 a -30 dB).
   */
  presencia: number;
  /** Corte que cierra los armónicos, del golpe al reposo. */
  corteIni: number;
  corteFin: number;
  corteTau: number;
  click: number;
  /** Saturación final, la que pega sub y armónicos. */
  pegar: number;
}

/**
 * 808 aditivo: el fundamental y una serie de armónicos escrita a mano, con un
 * filtro que se cierra con la nota.
 *
 * Saturar un seno da los armónicos que da, y para un 808 grave son los que no
 * hacen falta. Sumándolos se decide cuánto hay en cada zona sin tocar el sub:
 * sube lo que se oye en un altavoz pequeño y el grave se queda como estaba. Las
 * fases van repartidas (Schroeder): en fase, cuarenta armónicos hacen un pico
 * por ciclo que se come el nivel.
 */
function ochoCeroOcho(f0: number, o: Opciones808): Mono {
  return (sr, rng) => {
    // A 2x y no a 4x: los armónicos ya nacen limitados en banda y el saturador
    // final solo los pega.
    const osr = sr * 2;
    const n = Math.round(o.dur * osr);
    const H = Math.min(150, Math.floor((o.corteIni * 2.5) / f0));
    const bajo = new Float64Array(H + 1);
    const medio = new Float64Array(H + 1);
    let eBajo = 0;
    let eMedio = 0;
    for (let h = 2; h <= H; h++) {
      const par = h % 2 === 0 ? o.pares : 1;
      bajo[h] = par * h ** -1.7;
      medio[h] = par * Math.exp(-((Math.log2((h * f0) / 420) / 1.05) ** 2)) + par * 0.12 * h ** -0.6;
      eBajo += bajo[h]! ** 2;
      eMedio += medio[h]! ** 2;
    }
    const amps = new Float64Array(H + 1);
    for (let h = 2; h <= H; h++) {
      amps[h] = (o.calor * bajo[h]!) / Math.sqrt(eBajo) + (o.presencia * medio[h]!) / Math.sqrt(eMedio);
    }
    const x = new Float32Array(n);
    const finSuave = o.dur - 0.06;
    let fase = 0;
    let f = f0;
    let corte = o.corteIni;
    const peso = new Float64Array(H + 1);
    for (let i = 0; i < n; i++) {
      const t = i / osr;
      if (i % 64 === 0) {
        corte = o.corteFin + (o.corteIni - o.corteFin) * Math.exp(-t / o.corteTau);
        for (let h = 2; h <= H; h++) peso[h] = amps[h]! / (1 + ((h * f) / corte) ** 4);
      }
      f = f0 * 2 ** ((o.caidaSemis / 12) * Math.exp(-t / o.caidaTau));
      const amp =
        (0.78 * Math.exp(-t / o.tau) + 0.22 * Math.exp(-t / 0.09)) *
        (t < finSuave ? 1 : Math.cos(((t - finSuave) / 0.06) * (Math.PI / 2)) ** 2);
      // Los armónicos entran en 4 ms: sus fases no arrancan en cero.
      const ea = envAtaque(t, 0.004) * Math.exp((-0.3 * t) / o.tau);
      let arm = 0;
      for (let h = 2; h <= H; h++) {
        if (peso[h]! > 1e-5) arm += peso[h]! * Math.sin(h * fase - (Math.PI * h * h) / H);
      }
      x[i] = (Math.sin(fase) * envAtaque(t, 0.0015) + arm * ea) * amp;
      fase += (TAU * f) / osr;
      if (fase > TAU) fase -= TAU;
    }
    const click = rafaga(Math.round(0.03 * osr), osr, rng, { hp: 900, lp: 5200, tau: 0.0035 });
    sumar(x, aPico(click), o.click);
    // Con armónicos pares la onda es asimétrica y el saturador deja continua; a
    // 3 Hz este paso alto no le mueve la fase ni al Do1 (a 10 Hz sí: 3 dB más de
    // cresta, o sea 3 dB menos de 808).
    return colar(diezmar(saturar(aPico(x), o.pegar), 2), sr, 'hp', 3);
  };
}

const CUERPO: Opciones808 = {
  dur: 2.5, tau: 1.15, caidaSemis: 19, caidaTau: 0.014, calor: 0.3, pares: 0.8, presencia: 0.15,
  corteIni: 3200, corteFin: 1000, corteTau: 0.25, click: 0.16, pegar: 2.1,
};
const SUCIO: Opciones808 = {
  dur: 2.3, tau: 1.25, caidaSemis: 14, caidaTau: 0.012, calor: 0.5, pares: 0.45, presencia: 0.4,
  corteIni: 6500, corteFin: 2400, corteTau: 0.4, click: 0.12, pegar: 3.6,
};
const DRILL: Opciones808 = {
  dur: 2.4, tau: 1.9, caidaSemis: 9, caidaTau: 0.01, calor: 0.24, pares: 0.35, presencia: 0.12,
  corteIni: 2000, corteFin: 1000, corteTau: 0.3, click: 0.08, pegar: 2.2,
};
const GOLPE: Opciones808 = {
  dur: 1.2, tau: 0.3, caidaSemis: 26, caidaTau: 0.024, calor: 0.3, pares: 0.7, presencia: 0.2,
  corteIni: 3800, corteFin: 1100, corteTau: 0.14, click: 0.3, pegar: 2.2,
};

// ── Bombos ───────────────────────────────────────────────────────────────────

interface OpcionesBombo {
  dur: number;
  /** Altura en la que se asienta y altura desde la que cae. */
  hz: number;
  golpeSemis: number;
  golpeTau: number;
  /** Segunda caída, lenta: el «uuh» de un bombo largo. */
  arrastreSemis?: number;
  arrastreTau?: number;
  tau: number;
  /** Tiempo que el cuerpo aguanta antes de caer (el «peso»). */
  meseta: number;
  drive: number;
  /** Cuánto se levanta de 190 Hz para arriba. */
  pegada: number;
  click: { nivel: number; hp: number; lp: number; tau: number };
  /** Maza: modos cortos en medios que dan el «toc». */
  maza?: { hz: number; nivel: number; tau: number };
  sala?: { nivel: number; tau: number; lp: number };
}

function bombo(o: OpcionesBombo): Mono {
  return (sr, rng) => {
    const osr = sr * OS;
    const n = Math.round(o.dur * osr);
    const x = new Float32Array(n);
    let fase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / osr;
      const semis =
        o.golpeSemis * Math.exp(-t / o.golpeTau) +
        (o.arrastreSemis ?? 0) * Math.exp(-t / (o.arrastreTau ?? 1));
      x[i] =
        Math.sin(fase) *
        envAtaque(t, 0.0012) *
        (t < o.meseta ? 1 : Math.exp(-(t - o.meseta) / o.tau));
      fase += (TAU * o.hz * 2 ** (semis / 12)) / osr;
    }
    saturar(x, o.drive);
    if (o.maza) {
      const m = o.maza;
      sumar(x, modal(n, osr, [
        { hz: m.hz, nivel: 1, tau: m.tau },
        { hz: m.hz * 1.59, nivel: 0.55, tau: m.tau * 0.7 },
        { hz: m.hz * 2.3, nivel: 0.3, tau: m.tau * 0.5 },
      ], { semis: 3, tau: 0.006 }), m.nivel);
    }
    const c = o.click;
    sumar(x, aPico(rafaga(Math.round(0.06 * osr), osr, rng, c)), c.nivel);
    // El golpe se oye en 200-400 Hz, no en 50: un estante suave ahí es lo que
    // hace que el bombo siga estando cuando el altavoz se come el cuerpo.
    sumar(x, colar(x, osr, 'hp', 190, 0.6), o.pegada);
    let y = diezmar(saturar(aPico(x), 2), OS);
    if (o.sala) {
      const con = new Float32Array(y.length);
      sumar(con, y);
      sumar(con, sala(y, sr, rng, o.sala.tau, o.sala.lp), o.sala.nivel);
      y = con;
    }
    return y;
  };
}

// ── Cajas y palmas ───────────────────────────────────────────────────────────

/** Razones de los primeros modos de una membrana circular ideal. */
const MEMBRANA = [1, 1.594, 2.136, 2.296, 2.653, 2.918, 3.156, 3.5];

interface OpcionesCaja {
  dur: number;
  /** Fundamental del parche. */
  hz: number;
  parche: number;
  parcheTau: number;
  /** Bordona: dos bandas de ruido, la aguda y la media, cada una con su caída. */
  bordonaAguda: { nivel: number; hp: number; lp: number; tau: number };
  bordonaMedia: { nivel: number; hp: number; lp: number; tau: number };
  /** El crack: los primeros 3 ms, en 2-6 kHz. */
  crack: number;
  drive: number;
  sala?: { nivel: number; tau: number; lp: number };
}

function caja(o: OpcionesCaja): Mono {
  return (sr, rng) => {
    const osr = sr * OS;
    const n = Math.round(o.dur * osr);
    const x = modal(n, osr, MEMBRANA.slice(0, 6).map((r, i) => ({
      hz: o.hz * r,
      nivel: 1 / (1 + i * 0.9),
      tau: o.parcheTau / (1 + i * 0.45),
    })), { semis: 5, tau: 0.009 });
    aPico(x, o.parche);
    for (const b of [o.bordonaAguda, o.bordonaMedia]) {
      // La bordona no suena de golpe: el parche de abajo tarda ~1,5 ms en
      // lanzarla, y ese retraso es lo que separa el «tac» del «shhh».
      sumar(x, aPico(rafaga(n, osr, rng, { ...b, ataque: 0.002 })), b.nivel, Math.round(0.0015 * osr));
    }
    sumar(x, aPico(rafaga(Math.round(0.03 * osr), osr, rng, { hp: 1800, lp: 6500, tau: 0.0022 })), o.crack);
    let y = diezmar(saturar(aPico(x), o.drive), OS);
    if (o.sala) {
      const con = new Float32Array(y);
      sumar(con, sala(y, sr, rng, o.sala.tau, o.sala.lp), o.sala.nivel);
      y = con;
    }
    return y;
  };
}

interface OpcionesPalma {
  dur: number;
  /** Cuándo cae cada mano (s). Desiguales: es gente, no un retardo. */
  manos: number[];
  /** Resonancia del hueco de la mano (Hz). */
  hueco: number;
  cola: number;
  nivelCola: number;
  brillo: number;
  /** Apertura de la cola 0..1 (los golpes van siempre al centro). */
  ancho: number;
}

function palma(o: OpcionesPalma): (sr: number, rng: Rng) => StereoRender {
  return (sr, rng) => {
    const n = Math.round(o.dur * sr);
    const centro = new Float32Array(n);
    o.manos.forEach((t0, k) => {
      const ultima = k === o.manos.length - 1;
      const f = o.hueco * (0.85 + 0.3 * rng());
      const m = Math.round(0.08 * sr);
      const mano = colar(ruidoBlanco(m, rng), sr, 'bp', f, 2.2);
      sumar(mano, colar(ruidoBlanco(m, rng), sr, 'bp', f * 2.35, 1.6), 0.55);
      sumar(mano, colar(ruidoBlanco(m, rng), sr, 'hp', 4500), 0.22 * o.brillo);
      envolver(mano, sr, ultima ? 0.016 : 0.005, 0.0004);
      sumar(centro, aPico(mano), ultima ? 1 : 0.55 + 0.3 * rng(), Math.round(t0 * sr));
    });
    const inicio = Math.round(o.manos[o.manos.length - 1]! * sr);
    const cola = (): Float32Array => {
      const c = rafaga(n - inicio, sr, rng, { hp: 700, lp: 3500 + 5000 * o.brillo, tau: o.cola, ataque: 0.003 });
      return aPico(c);
    };
    const [a, b] = [cola(), cola()];
    // Cada mano es ruido, y sus picos sueltos mandan en el nivel sin oírse:
    // redondearlos deja el golpe entero más arriba. A 4x no hace falta: es
    // ruido de banda ancha, el alias cae dentro de lo que ya es ruido.
    saturar(aPico(centro), 2.4);
    const l = new Float32Array(centro);
    const r = new Float32Array(centro);
    // Centro + lateral: la suma a mono conserva los golpes intactos y media
    // cola, en vez de cancelarse como haría un retardo entre canales.
    const g = o.nivelCola;
    for (let i = 0; i < a.length; i++) {
      const lado = b[i]! * o.ancho;
      l[inicio + i] = l[inicio + i]! + g * (a[i]! + lado);
      r[inicio + i] = r[inicio + i]! + g * (a[i]! - lado);
    }
    return { left: l, right: r };
  };
}

// ── Metales: ruido por resonadores ───────────────────────────────────────────

interface OpcionesMetal {
  dur: number;
  /** Frecuencia de referencia de los resonadores y sus razones inarmónicas. */
  base: number;
  razones: number[];
  q: number;
  /** Mezcla metal ↔ ruido ancho. */
  aire: number;
  hp: number;
  tau: number;
  /** Los agudos mueren antes: cociente de caída entre el modo alto y el bajo. */
  apaga: number;
  /** Punta del palo: nivel y constante. */
  punta: number;
  /** Meseta antes de caer (hats abiertos). */
  meseta?: number;
  /** Corte seco al final (el pedal que cierra), en s. */
  cierre?: number;
}

const RAZONES_HAT = [1, 1.342, 1.523, 1.787, 2.012, 2.31, 2.63, 2.97, 3.34, 3.71];

function metal(o: OpcionesMetal): Mono {
  return (sr, rng) => {
    const n = Math.round(o.dur * sr);
    const y = new Float32Array(n);
    const maximo = o.razones[o.razones.length - 1]!;
    for (const razon of o.razones) {
      // Un ±2,5 % por resonador: cada toma de round-robin es otro golpe en otro
      // sitio del plato, no la misma con distinto ruido.
      const f = o.base * razon * (0.975 + 0.05 * rng());
      if (f > sr * 0.42) continue;
      const pos = razon / maximo;
      const x = colar(ruidoBlanco(n, rng), sr, 'bp', f, o.q);
      const tau = o.tau * (1 - pos * (1 - 1 / o.apaga));
      const nivel = 0.7 + 0.6 * rng();
      const meseta = o.meseta ?? 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        y[i] = y[i]! + x[i]! * nivel * (t < meseta ? 1 : Math.exp(-(t - meseta) / tau));
      }
    }
    aPico(y);
    sumar(y, aPico(rafaga(n, sr, rng, { hp: 7000, lp: 15000, tau: o.tau * 0.45 })), o.aire);
    const punta = aPico(rafaga(Math.round(0.02 * sr), sr, rng, { hp: 3000, lp: 11000, tau: 0.0016, ataque: 0.0002 }));
    sumar(y, punta, o.punta);
    const z = colar(colar(y, sr, 'hp', o.hp), sr, 'hp', o.hp * 0.7);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const cierre = o.cierre === undefined || t < o.cierre ? 1 : Math.exp(-(t - o.cierre) / 0.008);
      z[i] = z[i]! * envAtaque(t, 0.0002) * cierre;
    }
    return z;
  };
}

// ── Percusión latina ─────────────────────────────────────────────────────────

interface OpcionesParche {
  dur: number;
  hz: number;
  tau: number;
  /** Mano: ruido corto y oscuro (palma) o brillante (dedos). */
  mano: { nivel: number; hp: number; lp: number; tau: number };
  /** Cuánto pesan los modos altos: 0,3 = abierto redondo, 1 = slap. */
  altos: number;
  /** Cuánto antes que el fundamental mueren los modos altos. */
  apagaAltos: number;
  cuerpo?: { hz: number; nivel: number; tau: number };
}

/**
 * Parche de mano. En una conga el aire del vaso sube el segundo modo y deja la
 * serie casi armónica (1 : 1,51 : 1,99 : 2,44), que es por lo que se le oye
 * nota y a un tom no.
 */
function parche(o: OpcionesParche): Mono {
  return (sr, rng) => {
    const n = Math.round(o.dur * sr);
    const razones = [1, 1.51, 1.99, 2.44, 2.89, 3.41, 4.06];
    const modos: Modo[] = razones.map((r, i) => ({
      hz: o.hz * r * (1 + (rng() - 0.5) * 0.012),
      nivel: i === 0 ? 1 : (o.altos * (0.75 + 0.5 * rng())) / Math.sqrt(i),
      tau: i === 0 ? o.tau : o.tau / (1 + i * o.apagaAltos),
    }));
    const y = modal(n, sr, modos, { semis: 1.2, tau: 0.012 });
    if (o.cuerpo) sumar(y, modal(n, sr, [{ ...o.cuerpo }]), 1);
    aPico(y);
    sumar(y, aPico(rafaga(Math.round(0.12 * sr), sr, rng, o.mano)), o.mano.nivel);
    for (let i = 0; i < Math.min(n, 64); i++) y[i] = y[i]! * envAtaque(i / sr, 0.0006);
    // El pico del choque de la mano y el de los modos coinciden en 1 ms y
    // dejaban el parche 20 dB por debajo: se redondea solo esa cresta.
    return saturar(aPico(y), 1.7);
  };
}

/**
 * Güira: una varilla que salta de diente en diente. Cada diente es un golpecito
 * de ruido en el metal, y el ritmo de los dientes ES el sonido: con ruido
 * continuo sale un shaker.
 */
function guira(o: { dur: number; dientes: number; largo: number; tau: number; acento: number }): Mono {
  return (sr, rng) => {
    const n = Math.round(o.dur * sr);
    const y = new Float32Array(n);
    for (let k = 0; k < o.dientes; k++) {
      const p = k / Math.max(1, o.dientes - 1);
      // Arranca rápido y frena: la muñeca suelta la varilla al final.
      const t = o.largo * p ** 1.12 + (rng() - 0.5) * 0.0012;
      const m = Math.round(0.03 * sr);
      const d = colar(ruidoBlanco(m, rng), sr, 'bp', 4300 * (0.93 + 0.14 * rng()), 3);
      sumar(d, colar(ruidoBlanco(m, rng), sr, 'bp', 7600 * (0.95 + 0.1 * rng()), 3.5), 0.9);
      sumar(d, colar(ruidoBlanco(m, rng), sr, 'bp', 2350, 4), 0.35);
      envolver(d, sr, 0.0028 + 0.002 * p, 0.0002);
      const nivel = (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, 0.25 + p))) * (0.8 + 0.4 * rng());
      sumar(y, aPico(d), nivel, Math.max(0, Math.round(t * sr)));
    }
    const cola = rafaga(n, sr, rng, { hp: 3500, lp: 9500, tau: o.tau, ataque: 0.004 });
    sumar(y, aPico(cola), o.acento);
    return colar(y, sr, 'hp', 1300);
  };
}

/** Cencerro: dos chapas soldadas, así que dos series de modos que no casan. */
const cencerro: Mono = (sr, rng) => {
  const n = Math.round(0.55 * sr);
  const y = modal(n, sr, [
    { hz: 562, nivel: 1, tau: 0.11 },
    { hz: 845, nivel: 0.85, tau: 0.085 },
    { hz: 1183, nivel: 0.35, tau: 0.05 },
    { hz: 1742, nivel: 0.42, tau: 0.045 },
    { hz: 2519, nivel: 0.3, tau: 0.03 },
    { hz: 3377, nivel: 0.2, tau: 0.018 },
    { hz: 4610, nivel: 0.12, tau: 0.01 },
  ], { semis: 0.25, tau: 0.01 });
  aPico(y);
  sumar(y, aPico(rafaga(Math.round(0.03 * sr), sr, rng, { hp: 1500, lp: 7000, tau: 0.0025 })), 0.35);
  for (let i = 0; i < 32; i++) y[i] = y[i]! * envAtaque(i / sr, 0.0005);
  return y;
};

/** Claves: dos palos macizos. Un modo que manda y el siguiente a 2,76 veces. */
const claves: Mono = (sr, rng) => {
  const n = Math.round(0.25 * sr);
  const y = modal(n, sr, [
    { hz: 2480, nivel: 1, tau: 0.021 },
    { hz: 2538, nivel: 0.5, tau: 0.014 },
    { hz: 6845, nivel: 0.16, tau: 0.005 },
    { hz: 1130, nivel: 0.2, tau: 0.007 },
  ]);
  aPico(y);
  sumar(y, aPico(rafaga(Math.round(0.01 * sr), sr, rng, { hp: 2000, lp: 9000, tau: 0.0009 })), 0.25);
  for (let i = 0; i < 16; i++) y[i] = y[i]! * envAtaque(i / sr, 0.0003);
  return y;
};

/** Chasquido de dedos: el aire que corta el dedo y la palma donde cae. */
const chasquido: Mono = (sr, rng) => {
  const n = Math.round(0.32 * sr);
  const y = new Float32Array(n);
  const roce = rafaga(Math.round(0.02 * sr), sr, rng, { hp: 2500, lp: 8000, tau: 0.004, ataque: 0.004 });
  sumar(y, aPico(roce), 0.18);
  const m = Math.round(0.09 * sr);
  const golpe = colar(ruidoBlanco(m, rng), sr, 'bp', 1950, 4.5);
  sumar(golpe, colar(ruidoBlanco(m, rng), sr, 'bp', 3150, 5), 0.6);
  sumar(golpe, colar(ruidoBlanco(m, rng), sr, 'hp', 5500), 0.12);
  envolver(golpe, sr, 0.0095, 0.0003);
  sumar(y, saturar(aPico(golpe), 3), 1, Math.round(0.009 * sr));
  sumar(y, sala(new Float32Array(y), sr, rng, 0.045, 5200), 0.22);
  return y;
};

// ── Catálogo ─────────────────────────────────────────────────────────────────

const HZ = { C1: 32.703, F1: 43.654, G1: 48.999 } as const;

/**
 * `gainSuggestion` iguala cada golpe con el que ya había para su papel, medido
 * con ponderación K en los 100 ms más fuertes: los WAV van todos a -1 dBFS de
 * pico y a igual pico una caja de este catálogo suena de 2 a 6 LU por encima.
 */

/** Ficha de un golpe mono. */
function mono(
  id: string,
  name: string,
  tags: string[],
  gainSuggestion: number,
  crear: Mono,
  extra: Partial<Pick<GolpeSpec, 'keyRoot'>> = {},
): GolpeSpec {
  return estereo(id, name, tags, gainSuggestion, (sr, rng) => {
    const x = crear(sr, rng);
    return { left: x, right: x.slice() };
  }, extra);
}

function estereo(
  id: string,
  name: string,
  tags: string[],
  gainSuggestion: number,
  crear: (sr: number, rng: Rng) => StereoRender,
  extra: Partial<Pick<GolpeSpec, 'keyRoot'>> = {},
): GolpeSpec {
  const [category, sub] = id.split('/') as [SoundCategory, string];
  return {
    id, name, category, tags, gainSuggestion, ...extra,
    ...(category === 'drums' ? { subcategory: sub } : {}),
    render: (sr) => crear(sr, mulberry32(hashSlug(id))),
  };
}

export const GOLPES: GolpeSpec[] = [
  // ── 808 ────────────────────────────────────────────────────────────────────
  mono('808s/808-C-cuerpo', '808 C Cuerpo', ['808', 'sub', 'trap', 'reggaeton', 'warm', 'cuerpo'], 0.9, ochoCeroOcho(HZ.C1, CUERPO), { keyRoot: 'C' }),
  mono('808s/808-F-cuerpo', '808 F Cuerpo', ['808', 'sub', 'trap', 'reggaeton', 'warm', 'cuerpo'], 0.9, ochoCeroOcho(HZ.F1, CUERPO), { keyRoot: 'F' }),
  mono('808s/808-C-sucio', '808 C Sucio', ['808', 'sub', 'trap', 'rage', 'distorted', 'sucio'], 0.9, ochoCeroOcho(HZ.C1, SUCIO), { keyRoot: 'C' }),
  mono('808s/808-F-sucio', '808 F Sucio', ['808', 'sub', 'trap', 'rage', 'distorted', 'sucio'], 0.9, ochoCeroOcho(HZ.F1, SUCIO), { keyRoot: 'F' }),
  mono('808s/808-F-drill', '808 F Drill', ['808', 'sub', 'drill', 'slide', 'sostenido'], 0.9, ochoCeroOcho(HZ.F1, DRILL), { keyRoot: 'F' }),
  mono('808s/808-F-golpe', '808 F Golpe', ['808', 'sub', 'trap', 'short', 'punchy'], 0.9, ochoCeroOcho(HZ.F1, GOLPE), { keyRoot: 'F' }),

  // ── Bombos ─────────────────────────────────────────────────────────────────
  mono('drums/trap/kick-04', 'Kick Trap Punch', ['trap', 'kick', 'punchy', 'tight', 'capas'], 1, bombo({
    dur: 0.6, hz: 52, golpeSemis: 34, golpeTau: 0.017, arrastreSemis: 5, arrastreTau: 0.05,
    tau: 0.075, meseta: 0.02, drive: 1.6, pegada: 0.8,
    click: { nivel: 0.32, hp: 2200, lp: 9000, tau: 0.0022 }, maza: { hz: 310, nivel: 0.42, tau: 0.018 },
  })),
  mono('drums/trap/kick-05', 'Kick Trap Rage', ['trap', 'rage', 'kick', 'hard', 'distorted', 'capas'], 0.9, bombo({
    dur: 0.75, hz: 49, golpeSemis: 38, golpeTau: 0.02, arrastreSemis: 7, arrastreTau: 0.06,
    tau: 0.1, meseta: 0.05, drive: 4.2, pegada: 0.9,
    click: { nivel: 0.5, hp: 1600, lp: 8000, tau: 0.003 }, maza: { hz: 240, nivel: 0.45, tau: 0.022 },
  })),
  mono('drums/boombap/kick-04', 'Kick Boom Bap Madera', ['boombap', 'kick', 'acoustic', 'round', 'sala', 'capas'], 1, bombo({
    dur: 0.7, hz: 58, golpeSemis: 19, golpeTau: 0.02, arrastreSemis: 2, arrastreTau: 0.08,
    tau: 0.075, meseta: 0.02, drive: 1.5, pegada: 1.8,
    click: { nivel: 0.22, hp: 900, lp: 4200, tau: 0.004 }, maza: { hz: 232, nivel: 0.62, tau: 0.03 },
    sala: { nivel: 0.2, tau: 0.06, lp: 3000 },
  })),
  mono('drums/reggaeton/kick-03', 'Kick Reggaeton Seco', ['reggaeton', 'dembow', 'kick', 'tight', 'punchy', 'capas'], 1, bombo({
    dur: 0.45, hz: 55, golpeSemis: 27, golpeTau: 0.02, arrastreSemis: 8, arrastreTau: 0.045,
    tau: 0.065, meseta: 0.05, drive: 3.6, pegada: 0.8,
    click: { nivel: 0.36, hp: 1800, lp: 7500, tau: 0.0024 }, maza: { hz: 235, nivel: 0.5, tau: 0.022 },
  })),

  // ── Cajas ──────────────────────────────────────────────────────────────────
  mono('drums/trap/snare-03', 'Snare Trap Crack', ['trap', 'snare', 'crack', 'bright', 'capas'], 0.6, caja({
    dur: 0.42, hz: 205, parche: 0.75, parcheTau: 0.05,
    bordonaAguda: { nivel: 0.62, hp: 3200, lp: 13000, tau: 0.075 },
    bordonaMedia: { nivel: 0.5, hp: 900, lp: 4200, tau: 0.04 },
    crack: 0.6, drive: 1.8,
  })),
  mono('drums/trap/snare-04', 'Snare Trap Rage', ['trap', 'rage', 'snare', 'hard', 'long', 'capas'], 0.45, caja({
    dur: 0.8, hz: 178, parche: 0.8, parcheTau: 0.075,
    bordonaAguda: { nivel: 0.7, hp: 2600, lp: 11000, tau: 0.13 },
    bordonaMedia: { nivel: 0.6, hp: 700, lp: 3600, tau: 0.07 },
    crack: 0.5, drive: 3, sala: { nivel: 0.18, tau: 0.09, lp: 6000 },
  })),
  mono('drums/boombap/snare-04', 'Snare Boom Bap Sala', ['boombap', 'snare', 'acoustic', 'dusty', 'sala', 'capas'], 0.68, caja({
    dur: 0.5, hz: 188, parche: 0.9, parcheTau: 0.07,
    bordonaAguda: { nivel: 0.4, hp: 2400, lp: 8500, tau: 0.06 },
    bordonaMedia: { nivel: 0.55, hp: 600, lp: 3200, tau: 0.055 },
    crack: 0.4, drive: 1.7, sala: { nivel: 0.3, tau: 0.075, lp: 4200 },
  })),
  mono('drums/boombap/snare-04-suave', 'Snare Boom Bap Fantasma', ['boombap', 'snare', 'ghost', 'soft', 'capas'], 0.4, caja({
    dur: 0.28, hz: 188, parche: 0.55, parcheTau: 0.04,
    bordonaAguda: { nivel: 0.4, hp: 2000, lp: 6200, tau: 0.04 },
    bordonaMedia: { nivel: 0.7, hp: 600, lp: 2600, tau: 0.04 },
    crack: 0.1, drive: 1.1, sala: { nivel: 0.2, tau: 0.06, lp: 3600 },
  })),
  mono('drums/reggaeton/snare-03', 'Snare Reggaeton Moderna', ['reggaeton', 'dembow', 'snare', 'tight', 'crack', 'capas'], 0.58, caja({
    dur: 0.26, hz: 242, parche: 0.95, parcheTau: 0.03,
    bordonaAguda: { nivel: 0.42, hp: 2600, lp: 10000, tau: 0.035 },
    bordonaMedia: { nivel: 0.6, hp: 800, lp: 3400, tau: 0.028 },
    crack: 0.55, drive: 2.2,
  })),

  // ── Palmas y chasquido ─────────────────────────────────────────────────────
  estereo('drums/trap/clap-03', 'Clap Trap Ancho', ['trap', 'clap', 'wide', 'bright', 'capas'], 0.9, palma({
    dur: 0.5, manos: [0, 0.0092, 0.0171, 0.0288], hueco: 1250, cola: 0.075, nivelCola: 0.42, brillo: 0.8, ancho: 0.7,
  })),
  estereo('drums/reggaeton/clap-02', 'Clap Reggaeton Seco', ['reggaeton', 'dembow', 'clap', 'tight', 'capas'], 0.85, palma({
    dur: 0.3, manos: [0, 0.0074, 0.0163], hueco: 1080, cola: 0.032, nivelCola: 0.35, brillo: 0.5, ancho: 0.45,
  })),
  mono('drums/trap/snap-01', 'Snap', ['trap', 'reggaeton', 'snap', 'dedos', 'short'], 0.8, chasquido),

  // ── Hats y platos ──────────────────────────────────────────────────────────
  ...['', '-b', '-c'].map((toma, i) =>
    mono(`drums/trap/hat-04${toma}`, `Hat Trap Metal ${'ABC'[i]!}`, ['trap', 'hat', 'metal', 'tight', 'round-robin'], i === 0 ? 0.48 : 0.58, metal({
      dur: 0.12, base: 3900, razones: RAZONES_HAT, q: 14, aire: 0.32, hp: 4200, tau: 0.017 + 0.002 * i, apaga: 2.2, punta: 0.5,
    })),
  ),
  mono('drums/trap/openhat-03', 'Open Hat Trap Metal', ['trap', 'openhat', 'metal', 'capas'], 0.65, metal({
    dur: 0.6, base: 3650, razones: RAZONES_HAT, q: 18, aire: 0.3, hp: 3600, tau: 0.1, apaga: 2.4, punta: 0.4, meseta: 0.03, cierre: 0.34,
  })),
  ...['', '-b'].map((toma, i) =>
    mono(`drums/boombap/hat-04${toma}`, `Hat Boom Bap Pedal ${'AB'[i]!}`, ['boombap', 'hat', 'acoustic', 'dark', 'round-robin'], i === 0 ? 0.48 : 0.53, metal({
      dur: 0.2, base: 2700, razones: RAZONES_HAT, q: 11, aire: 0.14, hp: 2300, tau: 0.026 + 0.003 * i, apaga: 3, punta: 0.45,
    })),
  ),
  mono('drums/boombap/ride-01', 'Ride Boom Bap', ['boombap', 'ride', 'jazz', 'metal', 'long'], 0.5, metal({
    dur: 1.6, base: 1900, razones: [1, 1.41, 1.83, 2.27, 2.71, 3.16, 3.94, 4.71, 5.6], q: 34, aire: 0.1, hp: 1500, tau: 0.42, apaga: 3.2, punta: 0.75,
  })),

  // ── Percusión latina ───────────────────────────────────────────────────────
  mono('percusion-latina/conga-abierta', 'Conga Abierta', ['latin', 'conga', 'open', 'modal'], 0.8, parche({
    dur: 0.7, hz: 208, tau: 0.13, altos: 0.42, apagaAltos: 0.9,
    mano: { nivel: 0.3, hp: 500, lp: 2800, tau: 0.006 }, cuerpo: { hz: 104, nivel: 0.18, tau: 0.05 },
  })),
  mono('percusion-latina/tumba-abierta', 'Tumba Abierta', ['latin', 'conga', 'tumba', 'low', 'open', 'modal'], 0.75, parche({
    dur: 0.8, hz: 147, tau: 0.16, altos: 0.4, apagaAltos: 0.9,
    mano: { nivel: 0.26, hp: 400, lp: 2200, tau: 0.007 }, cuerpo: { hz: 78, nivel: 0.2, tau: 0.05 },
  })),
  mono('percusion-latina/conga-slap', 'Conga Slap Seco', ['latin', 'conga', 'slap', 'short', 'modal'], 0.85, parche({
    dur: 0.35, hz: 262, tau: 0.04, altos: 0.95, apagaAltos: 0.25,
    mano: { nivel: 0.8, hp: 1400, lp: 6500, tau: 0.0055 },
  })),
  mono('percusion-latina/bongo-macho', 'Bongó Macho', ['latin', 'bongo', 'high', 'bachata', 'modal'], 0.8, parche({
    dur: 0.4, hz: 392, tau: 0.062, altos: 0.6, apagaAltos: 0.6,
    mano: { nivel: 0.45, hp: 1200, lp: 6000, tau: 0.004 },
  })),
  mono('percusion-latina/bongo-hembra', 'Bongó Hembra', ['latin', 'bongo', 'low', 'bachata', 'modal'], 0.65, parche({
    dur: 0.5, hz: 262, tau: 0.09, altos: 0.5, apagaAltos: 0.7,
    mano: { nivel: 0.35, hp: 800, lp: 4500, tau: 0.005 },
  })),
  mono('percusion-latina/guira-larga', 'Güira Larga', ['latin', 'guira', 'reggaeton', 'dembow', 'scrape'], 0.45,
    guira({ dur: 0.3, dientes: 17, largo: 0.125, tau: 0.05, acento: 0.16 })),
  mono('percusion-latina/guira-corta', 'Güira Corta', ['latin', 'guira', 'reggaeton', 'dembow', 'short'], 0.55,
    guira({ dur: 0.14, dientes: 6, largo: 0.034, tau: 0.018, acento: 0.2 })),
  mono('percusion-latina/cencerro-01', 'Cencerro', ['latin', 'cencerro', 'cowbell', 'salsa'], 0.35, cencerro),
  mono('percusion-latina/claves-01', 'Claves de Palo', ['latin', 'claves', 'wood', 'short', 'modal'], 0.4, claves),
];
