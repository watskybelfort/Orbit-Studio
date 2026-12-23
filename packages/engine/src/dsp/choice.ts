/**
 * La opción de un selector: un entero de 0 a `count − 1`, o `def` si no hay valor. Una curva entre dos opciones pasa por
 * los valores de en medio, y con uno de esos como índice sale `undefined`, y de ahí NaN. Todo efecto lee así sus
 * selectores, lo primero en `setParams`.
 */
export function choice(value: number | undefined, count: number, def: number): number {
  if (value === undefined || !Number.isFinite(value)) return def;
  return Math.max(0, Math.min(count - 1, Math.round(value)));
}
