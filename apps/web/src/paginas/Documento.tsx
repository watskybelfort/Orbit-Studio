/** El envoltorio de todas las páginas: `<head>`, estilos y el módulo de arranque. */

import type { ReactNode } from 'react';
import type { Idioma } from '../datos/rutas';

interface Props {
  idioma: Idioma;
  titulo: string;
  descripcion: string;
  children: ReactNode;
}

export function Documento({ idioma, titulo, descripcion, children }: Props) {
  return (
    <html lang={idioma}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{titulo}</title>
        <meta name="description" content={descripcion} />
        <link rel="stylesheet" href="/src/estilo/index.css" />
        <script type="module" src="/src/islas/index.ts" />
      </head>
      <body>{children}</body>
    </html>
  );
}
