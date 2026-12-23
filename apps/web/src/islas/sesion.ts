/**
 * El beat de la página: hay UNO. Aquí se pide, se para y se cuenta a quien lo
 * enseña (el anillo, el botón, la barra). Ninguna sección arranca el motor por
 * su cuenta, así que nunca suenan dos cosas.
 */

import type { Beat } from '../estudio/beat';
import type { Estudio } from '../estudio/estudio';

/** `abriendo`: ya se ha pedido, y el motor está llegando. */
export type Estado = 'parado' | 'abriendo' | 'sonando';

type Oyente = (estado: Estado) => void;

/** `traer` baja el motor y monta el estudio. Va por parámetro para poder probar esto sin él. */
export function crearSesion(traer: (vacia: boolean) => Promise<Estudio>) {
  const oyentes = new Set<Oyente>();
  let estado: Estado = 'parado';
  let cargando: Promise<Estudio> | null = null;
  let estudio: Estudio | null = null;
  let vacia = false;
  /** El beat de quien llega con un enlace. */
  let traido: Promise<Beat> | null = null;
  /** Cuenta los play: solo el último puede dar por perdido el encendido. */
  let intento = 0;

  function pasarA(nuevo: Estado): void {
    if (estado === nuevo) return;
    estado = nuevo;
    for (const o of oyentes) o(nuevo);
  }

  /** Trae el motor sin encenderlo. Se llama al acercarse a algo que suena. */
  function preparar(): Promise<Estudio> {
    cargando ??= traer(vacia).then((e) => {
      const listo = () => (estudio = e);
      // Si el del enlace no llega, queda el de la portada.
      return traido ? traido.then((b) => e.cambiar(b)).then(listo, listo) : listo();
    });
    // Si la red falló, el siguiente intento vuelve a pedirlo.
    cargando.catch(() => (cargando = null));
    return cargando;
  }

  return {
    get estado() {
      return estado;
    },
    /** El estudio, si ya ha llegado. */
    get estudio() {
      return estudio;
    },

    alCambiar(o: Oyente): void {
      oyentes.add(o);
    },

    /** La página perdida empieza sin un golpe. Hay que decirlo antes de pedir el motor, que ya viene con su compás. */
    empezarVacia(): void {
      if (cargando) throw new Error('El estudio ya viene de camino, y con el beat puesto.');
      vacia = true;
    },

    /** La página empieza con este beat, que aún viene de camino: quien pulse antes de que llegue, lo espera. Igual que arriba, antes de pedir el motor. */
    empezarCon(beat: Promise<Beat>): void {
      if (cargando) throw new Error('El estudio ya viene de camino, y con el beat puesto.');
      traido = beat;
    },

    preparar,

    /**
     * Dentro de un clic o una tecla. Con `beat`, ese pasa a ser el de la página:
     * sonando, entra en el compás siguiente. Rechaza si este navegador no puede
     * con el motor o si no llegan sus sonidos.
     */
    async tocar(beat?: Beat): Promise<void> {
      if (estado === 'sonando') return beat && estudio!.cambiar(beat);
      if (estado === 'abriendo' && !beat) return;
      pasarA('abriendo');
      const mio = ++intento;
      try {
        if (await (await preparar()).tocar(beat)) pasarA('sonando');
      } catch (error) {
        // Si mientras tanto se pidió otra cosa, manda esa.
        if (mio !== intento) return;
        pasarA('parado');
        throw error;
      }
    },

    parar(fundido?: number): void {
      if (estado === 'parado') return;
      estudio?.parar(fundido);
      pasarA('parado');
    },
  };
}

export const sesion = crearSesion((vacia) => import('../estudio/estudio').then((m) => m.crearEstudio(vacia)));
