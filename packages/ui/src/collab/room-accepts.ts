/**
 * Qué se puede usar ahora sin romperle la sala a nadie (90 §8.2).
 *
 * Casi nada tiene que preguntarlo: lo que una versión anterior no entiende se le
 * dice de otra forma, y lo que no puede usar se rechaza con su motivo, todo en
 * `@orbit/collab`. Esto es para no OFRECER lo que luego no va a entrar.
 */

import { effectVersion } from '@orbit/core';
import { useCollabStore } from './collab-state';

/** Con qué versión de comandos se habla: la de la sala, o la de este Orbit si no hay sala. */
const roomVersion = (): number => useCollabStore.getState().roomVersion;

/** ¿Puede el proyecto guardar su género (`meta.genre`)? */
export const canSaveGenre = (): boolean => roomVersion() >= 2;

/** ¿Pueden usar este efecto todos los de la sala? */
export const roomHasEffect = (kind: string): boolean => effectVersion(kind) <= roomVersion();
