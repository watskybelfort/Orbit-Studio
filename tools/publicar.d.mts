/** Tipos de publicar.mjs, para su prueba. */
import type { KeyObject } from 'node:crypto';
export interface Opciones {
  deVerdad: boolean;
  empaquetar: boolean;
  soloWeb: boolean;
  notas: string | null;
  clave: string | null;
  origen: string | null;
}
export interface Ficha {
  textos: Record<string, string>;
  nsis: string | null;
  dpi: boolean;
}
export function leerOpciones(args: string[], entorno?: Record<string, string | undefined>): Opciones;
export function leerClave(ruta: string | null, publica: string): KeyObject | null;
export function manifiesto(o: { version: string; exe: Buffer; blockmap: Buffer; clave: KeyObject | null; publica: string; fecha?: Date }): { texto: string; firma: string | null };
export function fallosDeFicha(ficha: Ficha, version: string): string[];
export function entornoDeOtros(entorno: Record<string, string | undefined>, mas?: Record<string, string>): Record<string, string | undefined>;
export declare const ENTRADAS: string[];
export function losQueSobran(texto: string): string[];
export function fallosDeSubida(
  subidos: { name: string; size: number; digest: string; state: string }[],
  locales: { nombre: string; bytes: number; sha256: string }[],
): string[];
export function publicar(
  o: Opciones,
  ordenes: { leer(que: string, args: string[]): string; hacer(que: string, args: string[], o?: { cwd?: string; env?: Record<string, string> }): void },
  con: { version: string; dist?: string; publica?: string; ficha?: (archivo: string) => Ficha; decir?: (linea: string) => void },
): Promise<void>;
