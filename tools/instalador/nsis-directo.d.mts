export interface Makensis {
  path: string;
  env?: Record<string, string>;
}
export function sinCmd(makensis: Makensis, existe?: (ruta: string) => boolean): Makensis;
export function nsisDirecto(): void;
