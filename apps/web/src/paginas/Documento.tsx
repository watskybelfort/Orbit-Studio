/** El envoltorio de todas las páginas: `<head>`, barra, pie, estilos y el módulo de arranque. */

import type { ReactNode } from 'react';
import type { Idioma, Pagina } from '../datos/rutas';
import { TEXTOS } from '../textos';
import { Barra } from '../piezas/Barra';
import { Pie } from '../piezas/Pie';

interface Props {
  idioma: Idioma;
  pagina: Pagina;
  titulo: string;
  descripcion: string;
  children: ReactNode;
}

export function Documento({ idioma, pagina, titulo, descripcion, children }: Props) {
  const t = TEXTOS[idioma];
  return (
    <html lang={idioma}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{titulo}</title>
        <meta name="description" content={descripcion} />
        {/* Antes que los estilos y sin esperar a nadie: pone el tema elegido, para que la página no parpadee. */}
        <script src="/tema.js" />
        <link rel="preload" as="font" type="font/woff2" href="/src/estilo/letra-titulares.woff2" crossOrigin="" />
        <link rel="preload" as="font" type="font/woff2" href="/src/estilo/letra-texto.woff2" crossOrigin="" />
        <link rel="stylesheet" href="/src/estilo/index.css" />
        <script type="module" src="/src/islas/index.ts" />
      </head>
      <body>
        <a className="salto" href="#contenido">{t.comun.saltar}</a>
        <Barra idioma={idioma} pagina={pagina} />
        <main id="contenido" tabIndex={-1}>{children}</main>
        <Pie idioma={idioma} pagina={pagina} />
      </body>
    </html>
  );
}
