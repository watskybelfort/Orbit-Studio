/** Qué ve y qué guarda esta web. Una pantalla, en claro. */

import type { ReactNode } from 'react';
import type { Idioma } from '../datos/rutas';
import { REPOSITORIO } from '../datos/sitio';
import { TEXTOS } from '../textos';
import { Documento } from './Documento';

/** Las políticas de quien sirve la página y la descarga. Son enlaces: no se carga nada suyo. */
const POLITICAS = {
  servidor: 'https://www.cloudflare.com/privacypolicy/',
  descarga: 'https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement',
} as const;

function Punto({ titular, texto, children }: { titular: string; texto: string; children?: ReactNode }) {
  return (
    <section>
      <h2>{titular}</h2>
      <p>{texto}{children && <> {children}</>}</p>
    </section>
  );
}

export function Privacidad({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].privacidad;
  const { sonido, micro, tema, servidor, descarga, dudas } = t.puntos;
  return (
    <Documento idioma={idioma} pagina="privacidad" titulo={t.titulo} descripcion={t.descripcion}>
      <article className="texto">
        <header>
          <h1>{t.titular}</h1>
          <p>{t.texto}</p>
        </header>
        <div>
          <Punto {...sonido} />
          <Punto {...micro} />
          <Punto {...tema} />
          <Punto {...servidor}><a href={POLITICAS.servidor}>{t.politica}</a>.</Punto>
          <Punto {...descarga}><a href={POLITICAS.descarga}>{t.politica}</a>.</Punto>
          <Punto titular={dudas.titular} texto={dudas.texto}><a href={`${REPOSITORIO}/issues`}>{dudas.enlace}</a>.</Punto>
        </div>
      </article>
    </Documento>
  );
}
