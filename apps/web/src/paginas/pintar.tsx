/**
 * De TSX a HTML. Se ejecuta al construir y en el servidor de desarrollo, nunca
 * en el navegador: a quien visita le llega la página ya escrita, y React se
 * queda en casa.
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { archivoDe, IDIOMAS, PAGINAS, RUTAS, type Idioma, type Pagina } from '../datos/rutas';
import { Inicio } from './Inicio';
import { Perdida } from './Perdida';
import { Privacidad } from './Privacidad';

const COMPONENTES: Record<Pagina, (props: { idioma: Idioma }) => ReactElement> = {
  inicio: Inicio,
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
