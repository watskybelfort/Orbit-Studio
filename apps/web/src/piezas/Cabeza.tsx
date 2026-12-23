/** Lo que leen los buscadores, las redes y la pestaña: nada de esto se ve en la página. */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDIOMAS, INDEXABLES, RUTAS, type Idioma, type Pagina } from '../datos/rutas';
import { DESCARGA, LICENCIA, ORIGEN, PUBLICA } from '../datos/sitio';
import { TEXTOS } from '../textos';

const REGION: Record<Idioma, string> = { es: 'es_LA', en: 'en_US' };
/** La tarjeta que enseñan las redes al pegar el enlace. Las hace herramientas/tarjetas.mjs. */
export const TARJETA = { ancho: 1200, alto: 630, ruta: (idioma: Idioma) => `/tarjetas/${idioma}.png` };

/** El fondo de cada tema, para la barra del navegador en el móvil. En `tokens.css`, el oscuro va primero. */
const [OSCURO, CLARO] = [...readFileSync(resolve(import.meta.dirname, '../estilo/tokens.css'), 'utf8').matchAll(/--bg: (#[0-9a-f]{6});/g)].map((m) => m[1]!);

const completa = (ruta: string) => ORIGEN + ruta;

/**
 * Qué es Orbit, para quien lo lee con una máquina. Google solo pinta el resultado
 * enriquecido si hay notas de usuarios: no las hay, y no se inventan.
 */
const ficha = (idioma: Idioma, descripcion: string) => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Orbit Studio',
  description: descripcion,
  url: completa(RUTAS.inicio[idioma]),
  image: completa(TARJETA.ruta(idioma)),
  applicationCategory: 'MultimediaApplication',
  operatingSystem: 'Windows',
  downloadUrl: DESCARGA.url,
  softwareVersion: DESCARGA.version,
  fileSize: `${Math.round(DESCARGA.bytes / 1e6)} MB`,
  datePublished: DESCARGA.fecha,
  license: `https://spdx.org/licenses/${LICENCIA}.html`,
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
});

export function Cabeza({ idioma, pagina, titulo, descripcion }: { idioma: Idioma; pagina: Pagina; titulo: string; descripcion: string }) {
  const url = completa(RUTAS[pagina][idioma]);
  const seBusca = INDEXABLES.includes(pagina);
  return (
    <>
      <title>{titulo}</title>
      <meta name="description" content={descripcion} />
      {!(PUBLICA && seBusca) && <meta name="robots" content="noindex" />}
      {seBusca && (
        <>
          <link rel="canonical" href={url} />
          {IDIOMAS.map((i) => <link key={i} rel="alternate" hrefLang={i} href={completa(RUTAS[pagina][i])} />)}
          <link rel="alternate" hrefLang="x-default" href={completa(RUTAS[pagina].en)} />
        </>
      )}
      <meta property="og:type" content="website" />
      <meta property="og:site_name" content="Orbit Studio" />
      <meta property="og:title" content={titulo} />
      <meta property="og:description" content={descripcion} />
      <meta property="og:url" content={url} />
      <meta property="og:locale" content={REGION[idioma]} />
      <meta property="og:image" content={completa(TARJETA.ruta(idioma))} />
      <meta property="og:image:width" content={String(TARJETA.ancho)} />
      <meta property="og:image:height" content={String(TARJETA.alto)} />
      <meta property="og:image:alt" content={TEXTOS[idioma].inicio.tarjeta} />
      <meta name="twitter:card" content="summary_large_image" />
      {/* Sigue al sistema; si se elige un tema a mano, tema.js deja encendida la suya. */}
      <meta name="theme-color" content={OSCURO} media="(prefers-color-scheme: dark)" data-tema="dark" />
      <meta name="theme-color" content={CLARO} media="(prefers-color-scheme: light)" data-tema="light" />
      <link rel="icon" href="/favicon.ico" sizes="any" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <link rel="manifest" href="/manifest.webmanifest" />
      {pagina === 'inicio' && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ficha(idioma, descripcion)).replace(/</g, '\\u003c') }} />}
    </>
  );
}
