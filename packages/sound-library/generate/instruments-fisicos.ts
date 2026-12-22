/**
 * Instrumentos por modelo físico o modal: la segunda tanda del pack.
 *
 * Los primeros veinticuatro son fórmulas de sinte con envolvente, y al medirlos
 * se ve dónde se quedan: el piano suave son diez senos que caen juntos (el
 * brillo a los 200 ms es el del ataque) y la campana reparte sus dos canales
 * con tan poca correlación que en mono late hasta casi callarse. Aquí cada
 * parcial tiene su vida: cuerdas dobles que intercambian energía, cajas que
 * resuenan, aire que empuja la nota.
 *
 * Mono salvo las cuerdas en grupo, y es una decisión de peso: nueve tomas en
 * estéreo son 4,7 MB por instrumento y el pack viaja dentro del instalador. El
 * ancho lo pone la reverb del mixer; un estéreo falso hecho desafinando un
 * canal contra otro se paga en cuanto alguien escucha en un móvil.
 *
 * Las mismas reglas que en `instruments.ts`: la altura entra en la semilla, la
 * pulsación no, y `dyn` cambia amplitudes y cortes, nunca cuántos números se le
 * piden al PRNG.
 */

import type { InstrumentSpec, PorRaiz } from './instruments';
import {
  FiltroLP1,
  FiltroSVF,
  HZ_C3,
  HZ_C4,
  HZ_C5,
  TAU,
  aPico,
  centavos,
  colar,
  conPulsacion,
  crearCanales,
  diezmar,
  envAtaque,
  envSalida,
  golpeDe,
  leerTabla,
  modal,
  mulberry32,
  parcialesPara,
  rampa,
  ruidoBlanco,
  saturar,
  semillaDe,
  sumar,
  tablaSierra,
  terminar,
} from './sintesis';

/** La ficha del catálogo sin lo que añade `spec` en instruments.ts. */
type Fisico = Pick<
  InstrumentSpec,
  'slug' | 'name' | 'subcategory' | 'tags' | 'rootHz' | 'gainSuggestion'
> & { crear: PorRaiz };

/** Copia el canal izquierdo al derecho y cierra: instrumento mono. */
function cerrarMono(slug: string, x: Float32Array, sr: number) {
  return terminar(slug, x, x.slice(), sr);
}

// ── Piano de fieltro ─────────────────────────────────────────────────────────

/**
 * Piano vertical con sordina de fieltro. Tres cosas que un piano hace y diez
 * senos no:
 *
 * - **Doble caída.** Las cuerdas de una nota tiran a la vez del puente y se
 *   frenan deprisa; al desfasarse dejan de tirar y lo que queda dura cuatro o
 *   cinco veces más. Por eso un piano golpea y luego CANTA.
 * - **El martillo pega en un séptimo de la cuerda**, así que los parciales 7,
 *   14… casi no salen. Es el hueco que le quita el sonido a sierra.
 * - **La tabla suena antes que la nota**: un golpe sordo en 90-320 Hz.
 */
const pianoFieltro: PorRaiz = (slug, f0, dyn) => (sr) => {
  const rng = mulberry32(semillaDe(slug, f0));
  const dur = 3;
  const { l: x, n } = crearCanales(sr, dur);
  const registro = f0 / HZ_C4;
  const B = 0.00032 * registro ** 1.3;
  // El fieltro es un paso bajo que se comprime: fuerte pega más corto y más
  // brillante. No escala del todo con la nota porque el martillo no lo hace.
  const corte = 1500 * registro ** 0.55 * conPulsacion(dyn, 0.38);
  const vida = 1 / registro ** 0.55;
  for (let k = 1; k <= 30; k++) {
    const fk = f0 * k * Math.sqrt(1 + B * k * k);
    const des = 0.25 + 0.45 * rng();
    const giro = rng() * 0.5;
    if (fk > sr * 0.42) continue;
    const golpe = Math.abs(Math.sin((Math.PI * k) / 7.3)) / Math.sin(Math.PI / 7.3);
    const amp = (golpe * k ** -0.75) / (1 + (fk / corte) ** 2);
    const rapida = (0.62 * vida) / (1 + 0.2 * (k - 1));
    const lenta = rapida * 4.5;
    const wa = (TAU * fk * centavos(des)) / sr;
    const wb = (TAU * fk * centavos(-des)) / sr;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const e = 0.74 * Math.exp(-t / rapida) + 0.26 * Math.exp(-t / lenta);
      x[i] = x[i]! + amp * e * 0.5 * (Math.sin(wa * i) + Math.sin(wb * i + giro));
    }
  }
  aPico(x);
  const tabla = modal(Math.round(0.25 * sr), sr, [
    { hz: 92, nivel: 1, tau: 0.03 },
    { hz: 171, nivel: 0.7, tau: 0.024 },
    { hz: 318, nivel: 0.4, tau: 0.014 },
  ]);
  sumar(x, aPico(tabla), 0.16 * golpeDe(dyn, 1.2));
  const roce = colar(colar(ruidoBlanco(Math.round(0.05 * sr), rng), sr, 'hp', 700), sr, 'lp', 3200 * conPulsacion(dyn, 0.5));
  for (let i = 0; i < roce.length; i++) roce[i] = roce[i]! * Math.exp(-i / sr / 0.007);
  sumar(x, aPico(roce), 0.075 * golpeDe(dyn, 1.6));
  const ataque = 0.002 + 0.004 * (1 - dyn);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    x[i] = x[i]! * envAtaque(t, ataque) * envSalida(t, dur - 0.5, 0.16);
  }
  return cerrarMono(slug, x, sr);
};

// ── Requinto: cuerda pulsada con dos polarizaciones y caja ───────────────────

/**
 * Una polarización de la cuerda: retardo fraccionario de Lagrange (3.er orden)
 * y pérdida de un cero. El de interpolación lineal que usan las guitarras de la
 * primera tanda es otro paso bajo, y uno que cambia con la nota: apaga más los
 * agudos cuanto más cerca de la media muestra cae el periodo.
 */
function cuerda(exc: Float32Array, n: number, sr: number, hz: number, t60: number, apaga: number): Float32Array {
  const g = 10 ** (-3 / (hz * t60));
  const periodo = sr / hz - apaga;
  const D = Math.floor(periodo) - 1;
  const d = periodo - D;
  const h0 = (-(d - 1) * (d - 2) * (d - 3)) / 6;
  const h1 = (d * (d - 2) * (d - 3)) / 2;
  const h2 = (-d * (d - 1) * (d - 3)) / 2;
  const h3 = (d * (d - 1) * (d - 2)) / 6;
  const y = new Float32Array(n);
  let previo = 0;
  for (let i = 0; i < n; i++) {
    const r =
      h0 * (y[i - D] ?? 0) + h1 * (y[i - D - 1] ?? 0) + h2 * (y[i - D - 2] ?? 0) + h3 * (y[i - D - 3] ?? 0);
    y[i] = (exc[i] ?? 0) + g * ((1 - apaga) * r + apaga * previo);
    previo = r;
  }
  return y;
}

const requinto: PorRaiz = (slug, f0, dyn) => (sr) => {
  const rng = mulberry32(semillaDe(slug, f0));
  const dur = 2.4;
  const osr = sr * 2;
  const n = Math.round(dur * osr);
  // La yema suelta la cuerda en un pulso corto, a un 14 % del puente: el pulso
  // y su reflejo invertido son los que ahuecan los armónicos 7, 14… Tocar
  // flojo es rodar la yema: el pulso se ensancha y se lleva los agudos.
  const ancho = Math.round((osr / f0) * (0.105 - 0.065 * dyn) + osr * 0.00006);
  const reflejo = Math.round((osr / f0) * 0.14);
  const exc = new Float32Array(Math.round((osr / f0) * 1.2) + ancho + reflejo + 8);
  // El CENTRO del pulso no se mueve con la fuerza: si se moviera, las capas
  // dejarían de estar en fase y cruzar la velocidad sonaría a otra cuerda.
  const desde = Math.max(0, Math.round((osr / f0) * 0.05 - ancho / 2));
  for (let i = 0; i < ancho; i++) {
    const v = 0.5 - 0.5 * Math.cos((TAU * i) / ancho);
    exc[desde + i] = exc[desde + i]! + v;
    exc[desde + i + reflejo] = exc[desde + i + reflejo]! - v;
  }
  const una = ruidoBlanco(Math.round(osr / f0), rng);
  sumar(exc, una, 0.12 * golpeDe(dyn, 1.3));
  const suave = colar(exc, osr, 'lp', 6500 * conPulsacion(dyn, 0.12) * (f0 / HZ_C3) ** 0.3, 0.6);
  const t60 = 3.4 * (HZ_C3 / f0) ** 0.55;
  // La vibración paralela a la tapa dura más y casi no se oye al principio.
  const a = cuerda(suave, n, osr, f0 * centavos(0.4), t60, 0.24);
  const b = cuerda(suave, n, osr, f0 * centavos(-0.5), t60 * 1.9, 0.18);
  const mezcla = new Float32Array(n);
  sumar(mezcla, a, 0.8);
  sumar(mezcla, b, 0.3);
  // El pellizco saca un pico de medio milisegundo que manda en el nivel de toda
  // la toma: redondearlo la sube 3 dB sin tocar lo que viene detrás.
  let x = diezmar(saturar(aPico(mezcla), 2.4), 2);
  // Caja: el aire (104 Hz), la tapa (208) y tres modos más. En paralelo, para
  // que la cuerda siga llegando directa.
  const con = new Float32Array(x.length);
  sumar(con, x, 0.62);
  for (const [hz, q, g] of [[104, 7, 0.4], [208, 8, 0.6], [392, 6, 0.4], [617, 5, 0.32], [1150, 2.5, 0.3], [2700, 1.6, 0.22]] as const) {
    sumar(con, colar(x, sr, 'bp', hz, q), g);
  }
  x = aPico(colar(con, sr, 'hp', Math.min(70, f0 * 0.6)));
  // El golpecito de la yema en la tapa.
  const toque = modal(Math.round(0.12 * sr), sr, [
    { hz: 112, nivel: 1, tau: 0.018 },
    { hz: 236, nivel: 0.6, tau: 0.01 },
  ]);
  sumar(x, aPico(toque), 0.1 * golpeDe(dyn, 1.4));
  for (let i = 0; i < x.length; i++) x[i] = x[i]! * envSalida(i / sr, dur - 0.45, 0.14);
  return cerrarMono(slug, x, sr);
};

// ── Flauta de madera ─────────────────────────────────────────────────────────

const flautaMadera: PorRaiz = (slug, f0, dyn) => (sr) => {
  const rng = mulberry32(semillaDe(slug, f0));
  const dur = 2.4;
  const { l: x, n } = crearCanales(sr, dur);
  // Cuatro armónicos con su propia entrada: el soplo llena el tubo de abajo
  // arriba, y el segundo se cuela antes que nadie (el «tu» del ataque).
  const NIVEL = [1, 0.42, 0.24, 0.1, 0.055, 0.025];
  const ENTRA = [0.055, 0.018, 0.07, 0.09, 0.1, 0.11];
  const niveles = NIVEL.map((v, k) => v * conPulsacion(dyn, k === 0 ? 1 : 0.55 - 0.08 * k));
  const deriva = new FiltroLP1(sr);
  const aireLento = new FiltroLP1(sr);
  const tubo = [new FiltroSVF(sr), new FiltroSVF(sr), new FiltroSVF(sr)];
  const ancho = new FiltroSVF(sr);
  const soplo = 0.11 * conPulsacion(dyn, 0.45);
  const chiff = 2.6 * golpeDe(dyn, 1.2);
  let fase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // Nadie sopla recto: ±5 cents de temblor lento, y el vibrato entra tarde y
    // crece. Los números del PRNG se piden siempre, pese lo que pese `dyn`.
    const temblor = deriva.procesar(rng() * 2 - 1, 3) * 160;
    const respira = 1 + aireLento.procesar(rng() * 2 - 1, 5) * 4;
    const vib = Math.sin(TAU * (4.7 + 0.5 * rampa(t, 0.4, 1)) * t) * rampa(t, 0.35, 0.9);
    const f = f0 * centavos(temblor + 13 * vib - 38 * Math.exp(-t / 0.03));
    fase += f / sr;
    let tono = 0;
    for (let k = 0; k < niveles.length; k++) {
      if (f0 * (k + 1) > sr * 0.42) break;
      const golpe = k === 1 ? 1 + 0.9 * golpeDe(dyn) * Math.exp(-t / 0.045) : 1;
      tono += niveles[k]! * golpe * envAtaque(t, ENTRA[k]!) * Math.sin(TAU * fase * (k + 1));
    }
    const ruido = rng() * 2 - 1;
    let aire = 0;
    for (let k = 0; k < 3; k++) {
      tubo[k]!.procesar(ruido, Math.min(f0 * (k + 1), sr * 0.4), 9);
      aire += (tubo[k]!.bp / 9) * [1.6, 1.8, 1.2][k]!;
    }
    ancho.procesar(ruido, 3400, 0.6);
    aire += ancho.bp * 0.5;
    // El remolino en el bisel se abre y se cierra con la nota: por eso el aire
    // de una flauta suena pegado al tono y no a ruido puesto encima.
    aire *= soplo * (1 + 0.6 * Math.sin(TAU * fase)) * (1 + chiff * Math.exp(-t / 0.04)) * envAtaque(t, 0.006);
    x[i] = (tono * respira * (1 + 0.09 * vib) + aire) * envSalida(t, dur - 0.5, 0.14);
  }
  return cerrarMono(slug, x, sr);
};

// ── Láminas y campanas ───────────────────────────────────────────────────────

interface OpcionesLamina {
  dur: number;
  /** [razón, nivel, caída en s]. */
  modos: [number, number, number][];
  /**
   * Separación de cada pareja de modos, en Hz: cuántas veces por segundo gira
   * el brillo. En Hz y no en cents para que gire igual en todo el teclado.
   */
  pareja: number;
  /** Cuánto depende de la fuerza cada modo de más. */
  empuje: number;
  /** Golpe: ruido en banda, relativo a la nota. */
  golpe: { razon: number; q: number; tau: number; nivel: number };
  caja?: { hz: number; nivel: number; tau: number };
}

/**
 * Cuerpo que se golpea y se deja sonar. Cada modo va DOBLADO: una
 * lámina o una campana de verdad no es simétrica del todo y sus modos salen en
 * parejas que laten. Aquí las dos mitades van a los dos canales por igual, así
 * que el latido se oye también en mono en vez de cancelarse.
 */
function lamina(o: OpcionesLamina): PorRaiz {
  return (slug, f0, dyn) => (sr) => {
    const rng = mulberry32(semillaDe(slug, f0));
    const { l: x, n } = crearCanales(sr, o.dur);
    o.modos.forEach(([razon, nivel, tau], i) => {
      const f = f0 * razon;
      if (f > sr * 0.42) return;
      const a = nivel * dyn ** (i * o.empuje);
      const des = o.pareja * (0.7 + 0.35 * i);
      sumar(x, modal(n, sr, [
        { hz: f + des * 0.2, nivel: a * 0.8, tau },
        { hz: f - des * 0.8, nivel: a * 0.2, tau: tau * 1.15 },
      ]));
    });
    aPico(x);
    const m = Math.round(0.05 * sr);
    const g = colar(ruidoBlanco(m, rng), sr, 'bp', Math.min(f0 * o.golpe.razon, 9000), o.golpe.q);
    for (let i = 0; i < m; i++) g[i] = g[i]! * Math.exp(-i / sr / o.golpe.tau) * envAtaque(i / sr, 0.0003);
    sumar(x, aPico(g), o.golpe.nivel * golpeDe(dyn, 1.3));
    if (o.caja) {
      sumar(x, modal(m * 3, sr, [{ ...o.caja, nivel: o.caja.nivel * golpeDe(dyn, 1.1) }]));
    }
    for (let i = 0; i < n; i++) x[i] = x[i]! * envSalida(i / sr, o.dur - 0.4, 0.13);
    return cerrarMono(slug, x, sr);
  };
}

// ── Pluck de cristal ─────────────────────────────────────────────────────────

/** Dos sierras que se cierran en 60 ms con una chispa de FM delante. */
const pluckCristal: PorRaiz = (slug, f0, dyn) => (sr) => {
  const rng = mulberry32(semillaDe(slug, f0));
  const { l: x, n } = crearCanales(sr, 1.6);
  const sierra = tablaSierra(parcialesPara(f0, sr));
  const filtro = new FiltroSVF(sr);
  const filtro2 = new FiltroSVF(sr);
  const registro = f0 / HZ_C5;
  const reposo = 850 * registro;
  const abre = 9500 * registro ** 0.6 * conPulsacion(dyn, 0.06);
  const chispa = 0.34 * golpeDe(dyn, 1.2);
  const indice = Math.min(2.4, (sr * 0.42) / (f0 * 4) - 1);
  let a = rng();
  let b = rng();
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    a += (f0 * centavos(5)) / sr;
    b += (f0 * centavos(-5)) / sr;
    const s = 0.5 * (leerTabla(sierra, a) + leerTabla(sierra, b));
    const fc = reposo + abre * Math.exp(-t / 0.055);
    filtro.procesar(s, fc, 1.1);
    filtro2.procesar(filtro.lp, fc * 1.3, 0.6);
    const w = TAU * f0 * t;
    const fm = Math.sin(2 * w + Math.max(0, indice) * Math.exp(-t / 0.025) * Math.sin(4 * w)) * Math.exp(-t / 0.09);
    x[i] =
      (filtro2.lp * (0.7 * Math.exp(-t / 0.11) + 0.3 * Math.exp(-t / 0.28)) + chispa * fm + 0.22 * Math.sin(w) * Math.exp(-t / 0.2)) *
      envAtaque(t, 0.0015 + 0.002 * (1 - dyn)) *
      envSalida(t, 1.2, 0.09);
  }
  return cerrarMono(slug, x, sr);
};

// ── Cuerdas spiccato ─────────────────────────────────────────────────────────

/**
 * Una sección picada: ocho arcos que no caen juntos. Cada uno entra cuando
 * entra (0-14 ms), con su ruido de crin y su afinación, y pasa por la caja de
 * su violín. Ese desorden es lo que separa una sección de una sierra corta.
 */
const spiccato: PorRaiz = (slug, f0, dyn) => (sr) => {
  const rng = mulberry32(semillaDe(slug, f0));
  const { l, r, n } = crearCanales(sr, 1.6);
  const sierra = tablaSierra(parcialesPara(f0, sr));
  const registro = f0 / HZ_C4;
  const DES = [-9, -6, -3.5, -1, 1, 3.5, 6, 9];
  const PAN = [-0.75, 0.55, -0.35, 0.12, -0.12, 0.35, -0.55, 0.75];
  DES.forEach((des, v) => {
    const entra = 0.014 * rng();
    const cae = 0.085 + 0.03 * rng();
    let fase = rng();
    const voz = new Float32Array(n);
    const lp = new FiltroSVF(sr);
    const crin = new FiltroSVF(sr);
    for (let i = 0; i < n; i++) {
      const ruido = rng() * 2 - 1;
      const t = i / sr - entra;
      if (t < 0) continue;
      // El arco aprieta al caer: la nota entra unos cents alta y se asienta.
      fase += (f0 * centavos(des + 14 * golpeDe(dyn) * Math.exp(-t / 0.02))) / sr;
      const fc = (700 + 8000 * conPulsacion(dyn, 0.04) * Math.exp(-t / 0.08)) * registro ** 0.5;
      lp.procesar(leerTabla(sierra, fase), fc, 0.7);
      crin.procesar(ruido, Math.min(3200 * registro ** 0.4, 9000), 1);
      voz[i] =
        lp.lp * envAtaque(t, 0.007 * (1 + 1.4 * (1 - dyn))) * (t < 0.045 ? 1 : Math.exp(-(t - 0.045) / cae)) +
        crin.bp * 0.4 * golpeDe(dyn, 1.5) * Math.exp(-t / 0.014) * envAtaque(t, 0.002);
    }
    const ang = ((PAN[v]! + 1) * Math.PI) / 4;
    sumar(l, voz, Math.cos(ang));
    sumar(r, voz, Math.sin(ang));
  });
  const caja = (x: Float32Array): Float32Array => {
    const y = new Float32Array(n);
    sumar(y, x, 0.55);
    for (const [hz, q, g] of [[285, 4, 0.5], [460, 4, 0.55], [1050, 2.5, 0.45], [2600, 1.8, 0.4]] as const) {
      sumar(y, colar(x, sr, 'bp', hz, q), g);
    }
    return colar(y, sr, 'hp', Math.min(150, f0 * 0.6));
  };
  const [cl, cr] = [caja(l), caja(r)];
  // Sala: ochenta reflexiones, con dibujo propio en cada canal. Por encima de
  // 250 Hz, para que el grave de la sección siga en el centro.
  const reflejar = (x: Float32Array): Float32Array => {
    const y = new Float32Array(n);
    for (let k = 0; k < 80; k++) {
      const t = 0.009 + 0.5 * ((k + rng()) / 80) ** 1.5;
      sumar(y, x, (rng() < 0.5 ? -1 : 1) * 0.075 * Math.exp(-t / 0.13), Math.round(t * sr));
    }
    return colar(colar(y, sr, 'lp', 3800), sr, 'hp', 250);
  };
  const [sl, sr2] = [reflejar(cl), reflejar(cr)];
  for (let i = 0; i < n; i++) {
    const e = envSalida(i / sr, 1.1, 0.1);
    l[i] = (cl[i]! + sl[i]!) * e;
    r[i] = (cr[i]! + sr2[i]!) * e;
  }
  return terminar(slug, l, r, sr);
};

// ── Catálogo ─────────────────────────────────────────────────────────────────

export const INSTRUMENTOS_FISICOS: Fisico[] = [
  {
    slug: 'piano-fieltro', name: 'Piano de Fieltro', subcategory: 'teclas',
    tags: ['piano', 'keys', 'fieltro', 'oscuro', 'trap', 'boombap'],
    rootHz: HZ_C4, gainSuggestion: 1, crear: pianoFieltro,
  },
  {
    slug: 'requinto', name: 'Requinto', subcategory: 'cuerdas',
    tags: ['guitarra', 'requinto', 'nylon', 'latin', 'reggaeton', 'trap'],
    rootHz: HZ_C3, gainSuggestion: 1, crear: requinto,
  },
  {
    slug: 'flauta-madera', name: 'Flauta de Madera', subcategory: 'leads',
    tags: ['flauta', 'viento', 'aire', 'trap', 'drill', 'boombap'],
    rootHz: HZ_C5, gainSuggestion: 0.68, crear: flautaMadera,
  },
  {
    slug: 'campana-oscura', name: 'Campana Oscura', subcategory: 'campanas',
    tags: ['campana', 'bell', 'oscuro', 'trap', 'drill'],
    rootHz: HZ_C5, gainSuggestion: 0.95,
    crear: lamina({
      dur: 2.8,
      modos: [[1, 1, 0.75], [0.5, 0.3, 0.95], [2, 0.42, 0.42], [3.01, 0.3, 0.26], [4.17, 0.22, 0.15], [5.43, 0.14, 0.09], [6.81, 0.08, 0.05]],
      pareja: 0.9, empuje: 0.4,
      golpe: { razon: 5.5, q: 1.5, tau: 0.004, nivel: 0.16 },
    }),
  },
  {
    slug: 'kalimba', name: 'Kalimba', subcategory: 'campanas',
    tags: ['kalimba', 'mallet', 'madera', 'afrobeat', 'reggaeton', 'corta'],
    rootHz: HZ_C5, gainSuggestion: 0.9,
    crear: lamina({
      dur: 2,
      modos: [[1, 1, 0.3], [2, 0.14, 0.2], [5.95, 0.26, 0.085], [3.02, 0.09, 0.12]],
      pareja: 0.5, empuje: 0.6,
      golpe: { razon: 3.2, q: 1.2, tau: 0.0035, nivel: 0.24 },
      caja: { hz: 188, nivel: 0.22, tau: 0.022 },
    }),
  },
  {
    slug: 'pluck-cristal', name: 'Pluck de Cristal', subcategory: 'leads',
    tags: ['pluck', 'synth', 'corta', 'reggaeton', 'trap', 'brillante'],
    rootHz: HZ_C5, gainSuggestion: 0.8, crear: pluckCristal,
  },
  {
    slug: 'cuerdas-spiccato', name: 'Cuerdas Spiccato', subcategory: 'cuerdas',
    tags: ['strings', 'spiccato', 'staccato', 'drill', 'trap', 'cinematica', 'corta'],
    rootHz: HZ_C4, gainSuggestion: 0.9, crear: spiccato,
  },
];
