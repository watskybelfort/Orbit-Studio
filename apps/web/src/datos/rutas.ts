/**
 * Las páginas de la web y su dirección en cada idioma. De aquí salen los
 * archivos que se pintan, los enlaces entre idiomas y el mapa del sitio.
 */

export const IDIOMAS = ['es', 'en'] as const;
export type Idioma = (typeof IDIOMAS)[number];

export const RUTAS = {
  inicio: { es: '/', en: '/en/' },
  descargar: { es: '/descargar', en: '/en/download' },
  privacidad: { es: '/privacidad', en: '/en/privacy' },
  /** La que se sirve cuando la dirección no existe: Cloudflare busca el `404.html` más cercano. */
  perdida: { es: '/404', en: '/en/404' },
} as const satisfies Record<string, Record<Idioma, string>>;

export type Pagina = keyof typeof RUTAS;

export const PAGINAS = Object.keys(RUTAS) as Pagina[];

/** Las que se pueden encontrar buscando. */
export const INDEXABLES: readonly Pagina[] = PAGINAS.filter((p) => p !== 'perdida');

/** La misma página en el otro idioma. Desde una perdida, la portada. */
export function enOtroIdioma(pagina: Pagina, idioma: Idioma): { idioma: Idioma; ruta: string } {
  const otro = idioma === 'es' ? 'en' : 'es';
  return { idioma: otro, ruta: RUTAS[pagina === 'perdida' ? 'inicio' : pagina][otro] };
}

/**
 * Las secciones de la portada que tienen sitio en la barra, en su orden. Solo
 * las que existen: una sección nueva se añade aquí y aparece sola en la barra y
 * en el menú del móvil.
 */
export const SECCIONES = ['app', 'voz', 'componer', 'descarga'] as const;

/** El HTML que se sirve en una ruta: `/en/` → `en/index.html`, `/privacidad` → `privacidad.html`. */
export function archivoDe(ruta: string): string {
  const limpia = ruta.replace(/^\//, '');
  return limpia === '' || limpia.endsWith('/') ? `${limpia}index.html` : `${limpia}.html`;
}
