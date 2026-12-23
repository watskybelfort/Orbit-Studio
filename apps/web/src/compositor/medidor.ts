/** El aro del volumen: tres cuartos de vuelta, de -36 a 0 LUFS, con una marca en -14. */

const TECHO = 0;
const SUELO = -36;
/** De abajo a la izquierda a abajo a la derecha, por arriba. */
const DE = 135;
const GRADOS = 270;
const R = 27;

/** Qué parte del aro llena un volumen, de 0 a 1. */
export const parteDe = (lufs: number): number => Math.max(0, Math.min(1, (lufs - SUELO) / (TECHO - SUELO)));

const sitio = (parte: number, r: number) => {
  const a = ((DE + parte * GRADOS) * Math.PI) / 180;
  return [Math.cos(a) * r, Math.sin(a) * r].map((n) => Math.round(n * 1000) / 1000);
};
const punto = (parte: number, r: number) => sitio(parte, r).join(' ');
const marca = parteDe(-14);

export const ARCO_LUFS = {
  suelo: SUELO,
  marca,
  /** Dónde acaba, en las unidades del dibujo. */
  final: sitio(1, R),
  arco: `M${punto(0, R)}A${R} ${R} 0 1 1 ${punto(1, R)}`,
  raya: `M${punto(marca, R - 4)}L${punto(marca, R + 4)}`,
} as const;
