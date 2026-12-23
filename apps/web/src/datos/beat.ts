/**
 * El beat de la portada, tal como sale de la app. Se lee al pintar la página,
 * así que el anillo ya sabe qué dibujar antes de que llegue el motor.
 */

import { leerCompas } from '../anillo/compas';
import { beatDePortada } from '../estudio/beat';

const { nombre, proyecto } = beatDePortada();

export const BEAT = { nombre, tempo: proyecto.tempo, compas: leerCompas(proyecto) };
