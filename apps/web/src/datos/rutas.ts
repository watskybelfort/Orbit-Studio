/**
 * Las páginas de la web y su dirección en cada idioma. De aquí salen los
 * archivos que se pintan, los enlaces entre idiomas y el mapa del sitio.
 */

export const IDIOMAS = ['es', 'en'] as const;
export type Idioma = (typeof IDIOMAS)[number];

export const RUTAS = {
  inicio: { es: '/', en: '/en/' },
} as const satisfies Record<string, Record<Idioma, string>>;

export type Pagina = keyof typeof RUTAS;

export const PAGINAS = Object.keys(RUTAS) as Pagina[];

/** El HTML que se sirve en una ruta: `/en/` → `en/index.html`, `/privacidad` → `privacidad.html`. */
export function archivoDe(ruta: string): string {
  const limpia = ruta.replace(/^\//, '');
  return limpia === '' || limpia.endsWith('/') ? `${limpia}index.html` : `${limpia}.html`;
}
