/**
 * Lo común a los lienzos de los editores (Playlist y su franja de secciones,
 * Piano Roll y su minimapa, los espectros del Mixer): cuánto mide el búfer de
 * cada uno y de dónde sacan sus colores.
 *
 * Puro y sin DOM, para poder probarlo en Node: el `.tsx` pasa la lectura de
 * verdad (`getComputedStyle`) como función.
 *
 * **Tamaño del búfer.** El lienzo se dimensiona en píxeles de DISPOSITIVO
 * (`css × devicePixelRatio`) para que no se vea borroso en una pantalla HiDPI.
 * Con un dpr fraccionario (1,25, 1,5 — Windows a 125 % o 150 %) `css × dpr` no es
 * entero: `canvas.width` lo trunca y la comparación `canvas.width !== w * dpr`
 * daba SIEMPRE distinto, así que cada dibujo reasignaba el tamaño (lo que
 * borra y realoja el búfer entero) y la escala `dpr` no casaba con el búfer
 * truncado (todo salía estirado una fracción de píxel, o sea, emborronado).
 * Aquí el búfer se redondea y la escala es la EXACTA de ese búfer.
 *
 * **Colores.** Antes cada dibujo hacía `getComputedStyle` y ~24 lecturas de
 * `getPropertyValue` —un segundo de cada sesenta en el perfil, con la
 * Playlist redibujándose a 240 Hz—. Los tokens solo cambian con el tema, y el
 * tema tiene su contador (`useThemeVersion`), así que se leen una vez por
 * versión de tema y por documento (la Playlist puede vivir en una ventana
 * desacoplada, con su propio `<html>`).
 */

/** Búfer de un lienzo: tamaño en píxeles de dispositivo y la escala css→búfer. */
export interface BackingSize {
  /** `canvas.width` / `canvas.height`: enteros. */
  width: number;
  height: number;
  /** Escala exacta css→búfer en cada eje (para `setTransform`). */
  scaleX: number;
  scaleY: number;
}

/**
 * El búfer que corresponde a un lienzo de `cssW × cssH` píxeles CSS con este
 * dpr: redondeado (nunca truncado) y con la escala que le corresponde de
 * verdad, de modo que una línea de 1 px CSS cae en `dpr` píxeles de dispositivo
 * enteros y no se reparte entre dos.
 */
export function backingSize(cssW: number, cssH: number, dpr: number): BackingSize {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const width = Math.max(0, Math.round(cssW * ratio));
  const height = Math.max(0, Math.round(cssH * ratio));
  return {
    width,
    height,
    scaleX: cssW > 0 && width > 0 ? width / cssW : ratio,
    scaleY: cssH > 0 && height > 0 ? height / cssH : ratio,
  };
}

/** Lo mínimo de un `<canvas>` que hace falta para dimensionarlo. */
export interface SizableCanvas {
  width: number;
  height: number;
  style: { width: string; height: string };
}

/**
 * Ajusta el búfer y el tamaño CSS del lienzo SOLO si cambian (reasignar
 * `width`/`height` borra el lienzo y realoja el búfer, aunque sea el mismo
 * valor). Devuelve la escala que hay que poner con `setTransform`.
 */
export function fitCanvas(canvas: SizableCanvas, cssW: number, cssH: number, dpr: number): BackingSize {
  const size = backingSize(cssW, cssH, dpr);
  if (canvas.width !== size.width || canvas.height !== size.height) {
    canvas.width = size.width;
    canvas.height = size.height;
  }
  const cw = `${cssW}px`;
  const ch = `${cssH}px`;
  if (canvas.style.width !== cw) canvas.style.width = cw;
  if (canvas.style.height !== ch) canvas.style.height = ch;
  return size;
}

const identities = new WeakMap<object, number>();
let nextIdentity = 1;

/**
 * Número estable para la IDENTIDAD de un objeto (unos picos, un `<canvas>`):
 * sirve de clave de caché sin retener el objeto (`WeakMap`).
 */
export function identityOf(obj: object): number {
  let id = identities.get(obj);
  if (id === undefined) {
    id = nextIdentity++;
    identities.set(obj, id);
  }
  return id;
}

/**
 * ¿El búfer del lienzo ya no casa con su tamaño CSS y el dpr de ahora? Es lo
 * que comprueba el bucle de reproducción antes de mover solo el cursor: si la
 * ventana pasó a otra pantalla (otro dpr), hay que repintar el lienzo entero.
 */
export function isBackingStale(canvas: { width: number; height: number }, cssW: number, cssH: number, dpr: number): boolean {
  const want = backingSize(cssW, cssH, dpr);
  return canvas.width !== want.width || canvas.height !== want.height;
}

/**
 * Caché de tokens CSS de un lienzo, por versión de tema y documento.
 *
 * Una lectura VACÍA no se guarda: es lo que devuelve `getComputedStyle` sobre
 * un lienzo aún sin colgar del documento, o en una ventana desacoplada cuya
 * hoja de estilos todavía no ha cargado. Guardarla dejaría el lienzo sin color
 * hasta el siguiente cambio de tema; sin guardarla, se vuelve a leer en el
 * siguiente dibujo, que es lo que pasaba antes con todas.
 */
export class TokenCache {
  private version = Number.NaN;
  private scope: unknown = null;
  private readonly values = new Map<string, string>();
  /** Lecturas reales hechas (para los tests y el diagnóstico). */
  reads = 0;

  /**
   * Prepara la caché para un dibujo: si cambió la versión del tema o el
   * documento del lienzo, se olvida todo lo leído.
   */
  sync(themeVersion: number, scope: unknown): void {
    if (themeVersion === this.version && scope === this.scope) return;
    this.version = themeVersion;
    this.scope = scope;
    this.values.clear();
  }

  /** El token `name`; `read` solo se llama si no estaba ya leído. */
  get(name: string, read: (name: string) => string): string {
    const hit = this.values.get(name);
    if (hit !== undefined) return hit;
    this.reads++;
    const value = read(name).trim();
    if (value !== '') this.values.set(name, value);
    return value;
  }
}
