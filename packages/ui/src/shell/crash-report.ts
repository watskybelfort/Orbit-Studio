/**
 * El texto que deja «Copiar el error» en el portapapeles (ver `ErrorBoundary`).
 *
 * Quien lo copia lo va a pegar en un chat o en una incidencia pública, así que
 * lleva lo que hace falta para arreglarlo —qué ventana, qué versión, el mensaje
 * y la pila— y nada que diga de quién es el equipo: las rutas se quedan en el
 * nombre del archivo si es código («FxTab.tsx:398:11») y solo en su extensión
 * si es de la persona («….wav»), porque el nombre de una canción también lo es.
 */

import { tr } from '@orbit/core';

/** Archivos de la app: su nombre es justo lo que hay que leer en una pila. */
const CODE_FILE = /\.(?:[cm]?[jt]sx?|css|html|wasm|map)$/i;

/** Lo que se enseña de una ruta: el archivo de código, o la extensión a secas. */
function leaf(path: string): string {
  const name = path.replace(/[?#].*$/, '').split(/[\\/]/).pop() ?? '';
  if (CODE_FILE.test(name)) return name;
  return `…${/\.[a-z0-9]{1,5}$/i.exec(name)?.[0] ?? ''}`;
}

/** Una dirección; las líneas de la pila acaban en `:línea:columna` y eso se conserva. */
const URL_PATH = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]*?(?=(?::\d+){0,2}(?:[\s'"`),]|$))/gim;
/** Entre comillas, la ruta llega hasta la comilla: puede llevar espacios. */
const QUOTED_PATH = /(['"`])((?:[a-z]:[\\/]|[\\/])[^'"`\r\n]*[\\/][^'"`\r\n]*)\1/gi;
/** Suelta, hasta la primera extensión que no sea el punto de una carpeta. */
const DRIVE_PATH = /(?:\b[a-z]:[\\/]|\\\\[^\\/\s]+[\\/])[^\r\n'"`<>|]*?(?:\.[a-z0-9]{1,5}(?![\w\\/.])|(?=$|[\r\n'"`<>|]))/gim;
const HOME_PATH = /(?<![\w.…])\/(?:home|users|root|tmp|var|mnt)\/[^\r\n'"`<>|]*?(?:\.[a-z0-9]{1,5}(?![\w\\/.])|(?=$|[\r\n'"`<>|)]))/gim;

/** Quita de un texto las rutas de esta máquina. */
export function scrubPaths(text: string): string {
  return text
    .replace(URL_PATH, leaf)
    .replace(QUOTED_PATH, (_all, quote: string, path: string) => `${quote}${leaf(path)}${quote}`)
    .replace(DRIVE_PATH, leaf)
    .replace(HOME_PATH, leaf);
}

export interface CrashReportInput {
  /** Dónde ha sido, con el nombre que se ve en pantalla. */
  where: string;
  /** Lo que se lanzó: no siempre es un `Error`. */
  error: unknown;
  /** Cuándo (epoch ms). */
  at: number;
  /** Qué componentes había encima, según React. */
  componentStack?: string | null;
  /** Versión de Orbit, si se sabe. */
  version?: string | null;
}

const MAX_LINES = 30;

/** Las primeras líneas con algo escrito, sin la sangría de cada motor. */
function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_LINES);
}

function describe(error: unknown): string[] {
  if (!(error instanceof Error)) return [String(error)];
  const title = `${error.name}: ${error.message}`;
  const stack = lines(error.stack ?? '');
  // V8 repite el título al principio de la pila; un mensaje de varias líneas, entero.
  const first = stack.findIndex((line) => line.startsWith('at '));
  return [title, ...(first < 0 ? [] : stack.slice(first))];
}

export function crashReport({ where, error, at, componentStack, version }: CrashReportInput): string {
  const out = [
    `Orbit Studio${version ? ` ${version}` : ''} · ${where} · ${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    ...describe(error),
  ];
  const parents = lines(componentStack ?? '');
  if (parents.length > 0) out.push('', tr('Dentro de:', 'Inside:'), ...parents);
  return scrubPaths(out.join('\n'));
}
