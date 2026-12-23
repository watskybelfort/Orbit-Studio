/**
 * De TSX a HTML. Se ejecuta al construir y en el servidor de desarrollo, nunca
 * en el navegador: a quien visita le llega la página ya escrita, y React se
 * queda en casa.
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { archivoDe, IDIOMAS, INDEXABLES, PAGINAS, RUTAS, type Idioma, type Pagina } from '../datos/rutas';
import { ORIGEN, PUBLICA } from '../datos/sitio';
import { Descargar } from './Descargar';
import { Inicio } from './Inicio';
import { Perdida } from './Perdida';
import { Privacidad } from './Privacidad';

const COMPONENTES: Record<Pagina, (props: { idioma: Idioma }) => ReactElement> = {
  inicio: Inicio,
  descargar: Descargar,
  privacidad: Privacidad,
  perdida: Perdida,
};

export interface PaginaPintada {
  ruta: string;
  archivo: string;
  html: string;
}

export function pintarPaginas(): PaginaPintada[] {
  return PAGINAS.flatMap((pagina) =>
    IDIOMAS.map((idioma) => {
      const Componente = COMPONENTES[pagina];
      const ruta = RUTAS[pagina][idioma];
      return { ruta, archivo: archivoDe(ruta), html: `<!doctype html>\n${renderToStaticMarkup(<Componente idioma={idioma} />)}\n` };
    }),
  );
}

/** Lo que leen los buscadores antes que las páginas: el mapa, con cada una en sus dos idiomas, y dónde está. */
export function pintarMapa(): { archivo: string; texto: string }[] {
  const urls = INDEXABLES.flatMap((pagina) =>
    IDIOMAS.map((idioma) => {
      const versiones = [...IDIOMAS.map((i) => [i, RUTAS[pagina][i]]), ['x-default', RUTAS[pagina].en]];
      return `  <url>
    <loc>${ORIGEN}${RUTAS[pagina][idioma]}</loc>
${versiones.map(([i, ruta]) => `    <xhtml:link rel="alternate" hreflang="${i}" href="${ORIGEN}${ruta}"/>`).join('\n')}
  </url>`;
    }),
  );
  return [
    {
      archivo: 'sitemap.xml',
      texto: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`,
    },
    { archivo: 'robots.txt', texto: `User-agent: *\nAllow: /\n${PUBLICA ? `\nSitemap: ${ORIGEN}/sitemap.xml\n` : ''}` },
  ];
}
