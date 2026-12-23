/** Tipos de inventario.mjs, para la prueba que lo usa. */
export declare const LISTA: string;
export function archivosDe(carpeta: string, dentro?: string): string[];
export function leerInventario(carpeta: string): Map<string, number>;
export function escribirInventario(carpeta: string): number;
export function artifactBuildStarted(evento: { file: string }): void;
