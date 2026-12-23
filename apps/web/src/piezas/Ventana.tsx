/**
 * La ventana de Orbit, fotografiada de verdad y en el idioma de la página
 * (herramientas/captura.mjs). Hay una por tema y solo se baja la que se ve: la otra no tiene caja, y
 * `loading="lazy"` no pide lo que no la tiene.
 */

import type { Idioma } from '../datos/rutas';
import { TEXTOS } from '../textos';

const ANCHO = 1440;
const ALTO = 900;
/** A qué ancho se ve, para que el navegador baje la que le toca (estilo/app.css). */
const MEDIDAS = '(max-width: 767px) 860px, min(100vw - 80px, 1320px)';

export function Ventana({ idioma }: { idioma: Idioma }) {
  const t = TEXTOS[idioma].app;
  const foto = (tema: string) => `/src/capturas/app-${idioma}-${tema}`;
  return (
    <div className="ventana-marco">
      <figure className="ventana">
        {(['oscuro', 'claro'] as const).map((tema) => (
          <picture key={tema} className={`solo-${tema}`}>
            <source type="image/avif" srcSet={`${foto(tema)}-1440.avif 1440w, ${foto(tema)}-2880.avif 2880w`} sizes={MEDIDAS} />
            <img src={`${foto(tema)}-1440.webp`} width={ANCHO} height={ALTO} alt={t.imagen} loading="lazy" decoding="async" />
          </picture>
        ))}
      </figure>
    </div>
  );
}
