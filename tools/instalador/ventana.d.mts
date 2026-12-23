/** Tipos de ventana.mjs, para la prueba que lo usa. */
export function hayCompilador(): boolean;
export function carpetaNueva(): string;
export function compilarVentana(opciones?: { pruebas?: boolean; salida?: string }): string;
export function leeSuPaquete(instalador: string, sha512: string, exe?: string): boolean;
export function probarVentana(
  que: '--validar' | '--mover' | '--cortar' | '--pintar' | '--recorrer',
  exe?: string,
  carpeta?: string,
): { bien: boolean; texto: string; carpeta: string };
