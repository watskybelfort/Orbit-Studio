/**
 * El beat de la página: hay UNO. Aquí se pide, se para y se cuenta a quien lo
 * enseña (el anillo, el botón, la barra). Ninguna sección arranca el motor por
 * su cuenta, así que nunca suenan dos cosas.
 */

import type { Estudio } from '../estudio/estudio';

/** `abriendo`: ya se ha pedido, y el motor está llegando. */
export type Estado = 'parado' | 'abriendo' | 'sonando';

type Oyente = (estado: Estado) => void;

const oyentes = new Set<Oyente>();
let estado: Estado = 'parado';
let cargando: Promise<Estudio> | null = null;
let estudio: Estudio | null = null;

function pasarA(nuevo: Estado): void {
  if (estado === nuevo) return;
  estado = nuevo;
  for (const o of oyentes) o(nuevo);
}

export const sesion = {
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

  /** Trae el motor sin encenderlo. Se llama al acercarse a algo que suena. */
  preparar(): Promise<Estudio> {
    cargando ??= import('../estudio/estudio').then((m) => (estudio = m.crearEstudio()));
    // Si la red falló, el siguiente intento vuelve a pedirlo.
    cargando.catch(() => (cargando = null));
    return cargando;
  },

  /** Dentro de un clic o una tecla. Rechaza si este navegador no puede con el motor. */
  async tocar(): Promise<void> {
    if (estado !== 'parado') return;
    pasarA('abriendo');
    try {
      if (await (await sesion.preparar()).tocar()) pasarA('sonando');
    } catch (error) {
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
